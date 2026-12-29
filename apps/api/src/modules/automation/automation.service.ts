import { backupHealth } from "../backups/index.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { setupChecksOf } from "./setup-checks.js";
import { cleanAlertEmails, withAlertEmails } from "./alert-emails.js";
import { BadRequestError, RateLimitedError } from "../../common/errors.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import type { EmailSender } from "../notifications/index.js";
import type { OrgContext } from "../permissions/index.js";
// eslint-disable-next-line consentos/module-boundaries
import { AuditPackService, type Pack } from "../auditpack/auditpack.service.js";
// eslint-disable-next-line consentos/module-boundaries
import { classifyCookie } from "../cookies/cookie-classifier.js";
// eslint-disable-next-line consentos/module-boundaries
import type { DpdpService } from "../dpdp/dpdp.service.js";
// eslint-disable-next-line consentos/module-boundaries
import type { VendorService } from "../vendors/vendor.service.js";

export interface Actor { userId: string | null; requestId?: string | null; ip?: string | null }
const SYSTEM: Actor = { userId: null };
const MIN = 60_000;
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** The first website address a server can reach: not localhost, a private address or a test name. */
export function firstPublicOrigin(origins: string[]): string | null {
  return origins.find((o) => {
    try {
      const h = new URL(o).hostname;
      return !/^(localhost|127\.|10\.|192\.168\.|0\.0\.0\.0|\[::1\])/.test(h) && !h.endsWith(".local") && !h.endsWith(".test") && !h.endsWith(".localhost");
    } catch { return false; }
  }) ?? null;
}

export interface Settings {
  weeklySummary: boolean; summaryDay: number; autopilot: boolean; lastSummaryAt: string | null; lastSummaryScore: number | null; lastAutopilotAt: string | null;
  autoRequests: boolean; autoVendors: boolean; autoTasks: boolean; monthlyReport: boolean; lastReportAt: string | null;
  alertEmails: string[];
}
export interface HealthCheck { key: string; label: string; level: "OK" | "WARN" | "PROBLEM"; text: string }

/** Turns the raw facts about the system into plain-language checks. Pure, so it is easy to test. */
export function healthOf(i: {
  now: Date; dbOk: boolean; workerAt: Date | null; emailTransport: string; publicWebUrl: string; publicApiUrl: string; scan: { stuck: number; failing: number };
  backup?: { enabled: boolean; lastOkAt: Date | null; lastAt: Date | null; lastOk: boolean | null; detail: string };
  errors?: { lastAt: Date; ok: boolean; detail: string } | null;
}): HealthCheck[] {
  const out: HealthCheck[] = [];
  const add = (key: string, label: string, level: HealthCheck["level"], text: string) => out.push({ key, label, level, text });
  add("database", "Database", i.dbOk ? "OK" : "PROBLEM", i.dbOk ? "Connected." : "The database did not answer.");
  if (!i.workerAt) add("worker", "Background worker", "WARN", "It has not reported in yet. Start the worker (on Render it is the breach worker) so scans, reminders and summaries run on their own.");
  else {
    const mins = Math.round((i.now.getTime() - i.workerAt.getTime()) / MIN);
    add("worker", "Background worker", mins <= 30 ? "OK" : "PROBLEM", mins <= 30 ? `Last ran ${mins <= 1 ? "just now" : `${mins} minutes ago`}.` : `Last ran ${mins >= 120 ? `${Math.round(mins / 60)} hours` : `${mins} minutes`} ago. Scans, reminders and summaries are not running. On the free Render plan the service sleeps when nobody visits; an uptime monitor on /health/background keeps it awake.`);
  }
  add("email", "Email", i.emailTransport === "resend" ? "OK" : "WARN", i.emailTransport === "resend" ? "Real emails are switched on." : "Email is not set up, so reminders, alerts and summaries are only written to the log. Add the email service key to send real ones.");
  const local = (u: string) => /localhost|127\.0\.0\.1|\[::1\]/.test(u);
  add("address", "Website address", local(i.publicApiUrl) ? "WARN" : "OK", local(i.publicApiUrl)
    ? "The one-line website code points to this computer (localhost). Set PUBLIC_API_URL to your live API address before customers install it."
    : "The one-line website code points to your live API.");
  add("links", "Links in emails", local(i.publicWebUrl) ? "WARN" : "OK", local(i.publicWebUrl) ? "Links in emails point to localhost. Set PUBLIC_WEB_URL to your live web address." : "Links in emails open your live web app.");
  add("scans", "Cookie scans", i.scan.stuck ? "PROBLEM" : i.scan.failing ? "WARN" : "OK",
    i.scan.stuck ? `${i.scan.stuck} scheduled scan${i.scan.stuck === 1 ? " has" : "s have"} not run for over 2 days.` : i.scan.failing ? `${i.scan.failing} scheduled scan${i.scan.failing === 1 ? " failed" : "s failed"} on the last run (often a site that blocks scanners).` : "Scheduled scans are running.");
  if (i.errors) {
    const recent = i.now.getTime() - i.errors.lastAt.getTime() <= 30 * MIN;
    add("errors", "Server errors", recent ? (i.errors.ok ? "WARN" : "PROBLEM") : "OK", recent ? i.errors.detail : "No server errors in the last half hour.");
  }
  if (i.backup) { const b = backupHealth({ ...i.backup, now: i.now }); add("backup", "Backups", b.level, b.text); }
  return out;
}

const REQUEST_TYPE: Record<string, string> = { ACCESS: "access", ERASURE: "erasure", CORRECTION: "correction", RECTIFICATION: "correction", PORTABILITY: "data copy", DATA_PORTABILITY: "data copy", RESTRICTION: "restriction", NOMINATION: "nomination", OBJECTION: "objection", WITHDRAW_CONSENT: "consent withdrawal", GRIEVANCE: "complaint" };
const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The weekly email: the score and how it moved, the most urgent gaps, and the week's activity. */
export function summaryText(p: Pack, week: { choices: number; newRequests: number }, prevScore: number | null, link: string, to: string): { subject: string; body: string } {
  const score = p.readiness?.score ?? null;
  const move = score !== null && prevScore !== null && score !== prevScore ? ` (${score > prevScore ? "up" : "down"} ${Math.abs(score - prevScore)} since last week)` : "";
  const subject = `${cap(p.organization, 40)}: weekly privacy summary${score !== null ? `, readiness ${score}/100` : ""}`;
  const lines: string[] = [];
  lines.push(score !== null ? `Readiness score: ${score} out of 100${move}.` : "Readiness score: not worked out yet. Open DPDP readiness once to start it.");
  lines.push("");
  if (p.gaps.length) {
    lines.push(`Needs your attention (${p.gaps.length}):`);
    for (const g of p.gaps.slice(0, 6)) lines.push(`- ${g.level === "HIGH" ? "Urgent: " : ""}${g.text}`);
    if (p.gaps.length > 6) lines.push(`- and ${p.gaps.length - 6} more.`);
  } else lines.push("Nothing urgent this week. Everything ANTIMORA checks is in good shape.");
  lines.push("", "This week:");
  lines.push(`- ${week.choices} visitor consent choice${week.choices === 1 ? "" : "s"} recorded`);
  lines.push(`- ${week.newRequests} new privacy request${week.newRequests === 1 ? "" : "s"}${p.requests?.open ? `, ${p.requests.open} open in total${p.requests.overdue ? ` (${p.requests.overdue} overdue)` : ""}` : ""}`);
  if (p.discovery?.sources) lines.push(`- ${p.discovery.openFindings} open data finding${p.discovery.openFindings === 1 ? "" : "s"}, ${p.discovery.tasksOpen} fix task${p.discovery.tasksOpen === 1 ? "" : "s"} open`);
  if (p.training?.percent !== null && p.training) lines.push(`- Training sign-offs ${p.training.percent}% done`);
  lines.push("", link ? `Open ANTIMORA: ${link}` : "", `You get this because you can manage compliance for ${p.organization}. An administrator can switch it off under Organization > Automation.`);
  void to;
  return { subject, body: lines.filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n") };
}

/** The monthly report email. */
export function reportText(p: Pack, link: string): { subject: string; body: string } {
  const L: string[] = [];
  L.push(`Here is the monthly privacy report for ${p.organization}, covering the last ${p.period.months} months.`, "");
  if (p.readiness) L.push(`Readiness score: ${p.readiness.score} out of 100 (${p.readiness.passing} checks passing, ${p.readiness.warnings} warnings, ${p.readiness.failing} failing).`);
  if (p.consent) L.push(`Consent: ${p.consent.granted + p.consent.denied + p.consent.withdrawn} choices from ${p.consent.people} people (${p.consent.granted} accepted, ${p.consent.denied} declined, ${p.consent.withdrawn} withdrawn).`);
  if (p.requests) L.push(`Privacy requests: ${p.requests.total} received, ${p.requests.completed} completed${p.requests.onTimePercent !== null ? ` (${p.requests.onTimePercent}% on time)` : ""}, ${p.requests.open} open, ${p.requests.overdue} overdue.`);
  if (p.breaches) L.push(`Breaches: ${p.breaches.total} recorded, ${p.breaches.open} still open.`);
  if (p.vendors) L.push(`Vendors: ${p.vendors.total} listed, ${p.vendors.noAgreement} without a signed agreement, ${p.vendors.notReviewed} not security checked.`);
  if (p.discovery?.sources) L.push(`Data discovery: ${p.discovery.openFindings} open findings (${p.discovery.serious} serious), ${p.discovery.tasksOpen} fix tasks open, ${p.discovery.tasksDone} done.`);
  if (p.training?.percent !== null && p.training) L.push(`Training: ${p.training.percent}% of sign-offs done.`);
  L.push(`Activity log: ${p.auditTrail.entries} entries, ${p.auditTrail.intact === false ? "FAILED the tamper check" : "no tampering found"}.`);
  L.push("", p.gaps.length ? `What an auditor would raise first (${p.gaps.length}):` : "An auditor would find no major gaps today.");
  for (const g of p.gaps.slice(0, 8)) L.push(`- ${g.level === "HIGH" ? "Urgent: " : ""}${g.text}`);
  L.push("", link ? `Open the full report (print it to PDF from there): ${link}` : "");
  return { subject: `${cap(p.organization, 40)}: monthly privacy report`, body: L.filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n") };
}

export class AutomationService {
  private readonly pack: AuditPackService;
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly o: {
      email?: EmailSender; publicWebUrl?: string; emailTransport: string; publicApiUrl: string; alertEmail?: string | null; setupEnv?: Readonly<Record<string, string | undefined>>;
      dpdp?: DpdpService; vendors?: VendorService; warn?: (msg: string, err?: unknown) => void;
    },
  ) { this.pack = new AuditPackService(db, audit); }
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }

  async settings(orgId: string, a: Actor): Promise<Settings> {
    const [r] = await this.tx(orgId, a, (tx) => tx.$queryRaw<{ ws: boolean; d: number; ap: boolean; ls: Date | null; sc: number | null; la: Date | null; rq: boolean; vn: boolean; tk: boolean; mr: boolean; lr: Date | null; ae: string[] | null }[]>`
      SELECT weekly_summary AS ws, summary_day AS d, autopilot AS ap, last_summary_at AS ls, last_summary_score AS sc, last_autopilot_at AS la,
             auto_requests AS rq, auto_vendors AS vn, auto_tasks AS tk, monthly_report AS mr, last_report_at AS lr, alert_emails AS ae FROM automation_settings WHERE organization_id = ${orgId}::uuid`);
    return {
      weeklySummary: r?.ws ?? true, summaryDay: r?.d ?? 1, autopilot: r?.ap ?? true, lastSummaryAt: r?.ls?.toISOString() ?? null, lastSummaryScore: r?.sc ?? null, lastAutopilotAt: r?.la?.toISOString() ?? null,
      autoRequests: r?.rq ?? true, autoVendors: r?.vn ?? true, autoTasks: r?.tk ?? true, monthlyReport: r?.mr ?? true, lastReportAt: r?.lr?.toISOString() ?? null, alertEmails: r?.ae ?? [],
    };
  }

  async saveSettings(orgId: string, a: Actor, input: Partial<Pick<Settings, "weeklySummary" | "summaryDay" | "autopilot" | "autoRequests" | "autoVendors" | "autoTasks" | "monthlyReport">>): Promise<Settings> {
    await this.tx(orgId, a, async (tx) => {
      await tx.$executeRaw`INSERT INTO automation_settings (organization_id) VALUES (${orgId}::uuid) ON CONFLICT (organization_id) DO NOTHING`;
      await tx.$executeRaw`
        UPDATE automation_settings SET weekly_summary = COALESCE(${input.weeklySummary ?? null}::boolean, weekly_summary), summary_day = COALESCE(${input.summaryDay ?? null}::smallint, summary_day),
               autopilot = COALESCE(${input.autopilot ?? null}::boolean, autopilot), auto_requests = COALESCE(${input.autoRequests ?? null}::boolean, auto_requests),
               auto_vendors = COALESCE(${input.autoVendors ?? null}::boolean, auto_vendors), auto_tasks = COALESCE(${input.autoTasks ?? null}::boolean, auto_tasks),
               monthly_report = COALESCE(${input.monthlyReport ?? null}::boolean, monthly_report), updated_at = now() WHERE organization_id = ${orgId}::uuid`;
    });
    return this.settings(orgId, a);
  }

  /** Replaces the extra alert addresses. Only the list is changed; the change is written to the audit trail. */
  async saveAlertEmails(orgId: string, a: Actor, list: readonly string[]): Promise<string[]> {
    const clean = cleanAlertEmails(list);
    await this.tx(orgId, a, async (tx) => {
      await tx.$executeRaw`INSERT INTO automation_settings (organization_id) VALUES (${orgId}::uuid) ON CONFLICT (organization_id) DO NOTHING`;
      await tx.$executeRaw`UPDATE automation_settings SET alert_emails = ${clean}::text[], updated_at = now() WHERE organization_id = ${orgId}::uuid`;
      await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action: "automation.alert_emails_changed", resourceType: "automation_settings", resourceId: orgId, metadata: { count: clean.length } });
    });
    return clean;
  }

  private readonly lastAlertTest = new Map<string, number>();
  /** Sends one short test message to one of the saved alert addresses (at most one every 30 seconds per company). */
  async testAlertEmail(orgId: string, a: Actor, to: string): Promise<{ sent: boolean }> {
    const [addr] = cleanAlertEmails([to]);
    const saved = (await this.settings(orgId, a)).alertEmails;
    if (!addr || !saved.includes(addr)) throw new BadRequestError("Save the address first, then send a test to it.");
    const now = Date.now();
    const last = this.lastAlertTest.get(orgId) ?? 0;
    if (now - last < 30_000) throw new RateLimitedError(Math.ceil((30_000 - (now - last)) / 1000));
    this.lastAlertTest.set(orgId, now);
    if (!this.o.email) return { sent: false };
    const [org] = await this.tx(orgId, a, (tx) => tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`);
    try { await this.mail({ email: addr, name: "" }, org?.name ?? "ANTIMORA", "ANTIMORA: test alert email", "This is a test. Your company chose this address to receive ANTIMORA alert emails: the weekly summary, the monthly report and support-access notices.\n\nNothing needs doing."); return { sent: true }; }
    catch (e) { this.o.warn?.("alert email test failed", e); return { sent: false }; }
  }
  private async extras(orgId: string): Promise<string[]> { return (await this.settings(orgId, SYSTEM)).alertEmails; }

  async log(orgId: string, a: Actor, limit = 30) {
    return this.tx(orgId, a, (tx) => tx.$queryRaw<{ id: string; kind: string; detail: string; at: Date }[]>`
      SELECT id, kind, detail, created_at AS at FROM automation_log WHERE organization_id = ${orgId}::uuid ORDER BY created_at DESC LIMIT ${limit}`);
  }
  private note(tx: TenantTx, orgId: string, kind: "COOKIES_SORTED" | "NOTICE_DRAFTED" | "SUMMARY_SENT" | "REQUEST_HANDLED" | "VENDORS_ADDED" | "TASKS_OPENED" | "TASKS_CLOSED" | "REPORT_SENT" | "SCANS_ON", detail: string) {
    return tx.$executeRaw`INSERT INTO automation_log (id, organization_id, kind, detail) VALUES (${uuidv7()}::uuid, ${orgId}::uuid, ${kind}, ${cap(detail, 480)})`;
  }

  /**
   * Autopilot: does the safe, undoable setup work on its own. It sorts cookies the built-in list knows (never touching a manual choice)
   * and saves a draft privacy notice for websites that have none. It never publishes anything: a person approves that.
   */
  async autopilot(orgId: string, now = new Date()): Promise<{ sorted: number; drafts: number }> {
    let sorted = 0, drafts = 0;
    const sites = await this.tx(orgId, SYSTEM, (tx) => tx.$queryRaw<{ id: string; name: string }[]>`SELECT id, name FROM websites WHERE organization_id = ${orgId}::uuid AND status = 'active' ORDER BY created_at LIMIT 50`);
    for (const site of sites) {
      try {
        const n = await this.tx(orgId, SYSTEM, async (tx) => {
          const rows = await tx.$queryRaw<{ id: string; name: string; domain: string }[]>`
            SELECT id, cookie_name AS name, domain FROM cookie_inventory
            WHERE organization_id = ${orgId}::uuid AND website_id = ${site.id}::uuid AND archived_at IS NULL AND category = 'UNCLASSIFIED' AND classification_source <> 'manual' LIMIT 500`;
          let done = 0;
          for (const row of rows) {
            const known = classifyCookie(row.name, row.domain);
            if (!known) continue;
            await tx.$executeRaw`
              UPDATE cookie_inventory SET category = ${known.category}::cookie_category, provider = ${known.provider}, purpose = ${known.purpose}, classification_source = 'auto'
              WHERE id = ${row.id}::uuid AND organization_id = ${orgId}::uuid AND category = 'UNCLASSIFIED' AND classification_source <> 'manual'`;
            done++;
          }
          if (done) await this.note(tx, orgId, "COOKIES_SORTED", `Sorted ${done} cookie${done === 1 ? "" : "s"} on ${site.name} into groups.`);
          return done;
        });
        sorted += n;
      } catch (e) { this.o.warn?.("autopilot: cookie sorting failed", e); }
      try { await this.autoScan(orgId, site); } catch (e) { this.o.warn?.("autopilot: scan schedule failed", e); }
      try {
        if (this.o.dpdp) {
          const notice = await this.o.dpdp.getNotice(orgId, SYSTEM, site.id);
          if (notice.suggested && notice.liveVersion === null) {
            await this.o.dpdp.saveNotice(orgId, SYSTEM, site.id, { draft: notice.draft, bannerLink: true });
            await this.tx(orgId, SYSTEM, (tx) => this.note(tx, orgId, "NOTICE_DRAFTED", `Drafted a privacy notice for ${site.name}. Read it and publish it under Privacy notice.`));
            drafts++;
          }
        }
      } catch (e) { this.o.warn?.("autopilot: notice draft failed", e); }
    }
    const set = await this.settings(orgId, SYSTEM);
    if (set.autoRequests) { try { await this.intake(orgId, now); } catch (e) { this.o.warn?.("autopilot: request intake failed", e); } }
    if (set.autoVendors) { try { await this.addVendors(orgId); } catch (e) { this.o.warn?.("autopilot: vendors failed", e); } }
    if (set.autoTasks) { try { await this.fixTasks(orgId, now); } catch (e) { this.o.warn?.("autopilot: fix tasks failed", e); } }
    await this.tx(orgId, SYSTEM, async (tx) => {
      await tx.$executeRaw`INSERT INTO automation_settings (organization_id, last_autopilot_at) VALUES (${orgId}::uuid, ${now}) ON CONFLICT (organization_id) DO UPDATE SET last_autopilot_at = ${now}`;
    });
    return { sorted, drafts };
  }

  /**
   * Turns on weekly cookie scans for a website that has never had a schedule, so the first scan runs by itself soon after the
   * website is added. A schedule that already exists (even one a person switched off) is never touched. Addresses that only work
   * on the owner's own computer are skipped, because the server cannot reach them.
   */
  async autoScan(orgId: string, site: { id: string; name: string }): Promise<boolean> {
    return this.tx(orgId, SYSTEM, async (tx) => {
      const origins = await tx.$queryRaw<{ origin: string }[]>`
        SELECT origin FROM website_origins WHERE organization_id = ${orgId}::uuid AND website_id = ${site.id}::uuid ORDER BY created_at, id`;
      const origin = firstPublicOrigin(origins.map((o) => o.origin));
      if (!origin) return false;
      const made = await tx.$executeRaw`
        INSERT INTO cookie_scan_schedules (organization_id, website_id, origin, frequency, enabled, notify_emails, next_run_at)
        VALUES (${orgId}::uuid, ${site.id}::uuid, ${origin}, 'WEEKLY', true, true, now() + interval '1 minute')
        ON CONFLICT (organization_id, website_id) DO NOTHING`;
      if (made) await this.note(tx, orgId, "SCANS_ON", `Switched on weekly cookie scans for ${site.name}. The first scan starts within minutes; change it under Cookies.`);
      return made > 0;
    });
  }

  /** Members who can run privacy requests (or manage compliance), with how many requests each already has open. */
  private async handlers(orgId: string) {
    return this.tx(orgId, SYSTEM, (tx) => tx.$queryRaw<{ id: string; email: string; name: string; load: number }[]>`
      SELECT u.id, u.email::text AS email, coalesce(u.display_name, u.email::text) AS name,
             (SELECT count(*)::int FROM privacy_requests p WHERE p.organization_id = m.organization_id AND p.assigned_to = u.id AND p.completed_at IS NULL) AS load
      FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active'
        AND EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.organization_id = m.organization_id AND rp.role_id = m.role_id AND rp.permission_key IN ('privacy_ops:manage', 'compliance:manage'))
      ORDER BY load, u.created_at LIMIT 25`);
  }

  /** Claims an item so it is handled once. True when this call got it. */
  private async claim(tx: TenantTx, orgId: string, kind: string, ref: string): Promise<boolean> {
    const rows = await tx.$queryRaw<{ ref_id: string }[]>`INSERT INTO automation_actions (kind, ref_id, organization_id) VALUES (${kind}, ${ref}::uuid, ${orgId}::uuid) ON CONFLICT DO NOTHING RETURNING ref_id`;
    return rows.length > 0;
  }

  /**
   * New privacy requests (from the last 3 days): gives each one an owner (the handler with the fewest open requests),
   * emails the person who asked to confirm it arrived and when to expect an answer, and tells the owner.
   */
  async intake(orgId: string, now = new Date()): Promise<{ handled: number }> {
    const rows = await this.tx(orgId, SYSTEM, (tx) => tx.$queryRaw<{ id: string; name: string; email: string; type: string; due: Date | null; to: string | null }[]>`
      SELECT r.id, r.subject_name AS name, r.subject_email::text AS email, r.request_type::text AS type, r.due_at AS due, r.assigned_to::text AS "to"
      FROM privacy_requests r
      WHERE r.organization_id = ${orgId}::uuid AND r.completed_at IS NULL AND r.status::text NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED')
        AND r.created_at > ${new Date(now.getTime() - 3 * 86_400_000)}
        AND NOT EXISTS (SELECT 1 FROM automation_actions a WHERE a.kind = 'REQUEST_INTAKE' AND a.ref_id = r.id)
      ORDER BY r.created_at LIMIT 50`);
    if (!rows.length) return { handled: 0 };
    const [org] = await this.tx(orgId, SYSTEM, (tx) => tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`);
    const orgName = org?.name ?? "the organization";
    const people = await this.handlers(orgId);
    const load = new Map(people.map((p) => [p.id, p.load]));
    let handled = 0;
    for (const r of rows) {
      const claimed = await this.tx(orgId, SYSTEM, (tx) => this.claim(tx, orgId, "REQUEST_INTAKE", r.id));
      if (!claimed) continue;
      let owner = r.to ? people.find((p) => p.id === r.to) ?? null : null;
      if (!r.to && people.length) {
        owner = [...people].sort((x, y) => (load.get(x.id) ?? 0) - (load.get(y.id) ?? 0))[0]!;
        await this.tx(orgId, SYSTEM, (tx) => tx.$executeRaw`UPDATE privacy_requests SET assigned_to = ${owner!.id}::uuid, updated_at = now() WHERE id = ${r.id}::uuid AND organization_id = ${orgId}::uuid AND assigned_to IS NULL`);
        load.set(owner.id, (load.get(owner.id) ?? 0) + 1);
      }
      const ref = r.id.slice(0, 8).toUpperCase();
      if (this.o.email) {
        const kind = REQUEST_TYPE[r.type] ?? "privacy";
        const when = r.due ? ` We will reply by ${r.due.toISOString().slice(0, 10)}.` : "";
        try { await this.mail({ email: r.email, name: r.name }, orgName, `We received your ${kind} request (reference ${ref})`,
          `We have received your ${kind} request. Your reference is ${ref}.${when}\n\nIf we need to confirm who you are, we will email you from this address. You do not need to send the request again.`); } catch (e) { this.o.warn?.("request acknowledgement failed", e); }
        if (owner) {
          const link = this.o.publicWebUrl ? `\n\nOpen it: ${this.o.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/privacy-requests` : "";
          try { await this.mail(owner, orgName, `New ${kind} request assigned to you (${ref})`, `${r.name} sent a ${kind} request.${r.due ? ` It is due ${r.due.toISOString().slice(0, 10)}.` : ""}${link}`); } catch (e) { this.o.warn?.("request owner email failed", e); }
        }
      }
      await this.tx(orgId, SYSTEM, (tx) => this.note(tx, orgId, "REQUEST_HANDLED", `Request ${ref} (${REQUEST_TYPE[r.type] ?? r.type}): ${owner ? `assigned to ${owner.name}` : "no handler found to assign"}, requester notified.`));
      handled++;
    }
    return { handled };
  }

  /** Adds the vendors found in the data list and cookie scans to the vendor register. They start as "no agreement, not reviewed", so the gaps show up. */
  async addVendors(orgId: string): Promise<{ added: number }> {
    if (!this.o.vendors) return { added: 0 };
    const ctx = { orgId } as OrgContext;
    const names = (await this.o.vendors.suggestions(ctx, SYSTEM)).data.map((x) => x.name);
    if (!names.length) return { added: 0 };
    const { added } = await this.o.vendors.importSuggested(ctx, SYSTEM, names);
    if (added) await this.tx(orgId, SYSTEM, (tx) => this.note(tx, orgId, "VENDORS_ADDED", `Added ${added} vendor${added === 1 ? "" : "s"} found in your cookies and data list. Check their agreements under Vendors.`));
    return { added };
  }

  /** Opens a fix task (owner, due in 14 days) for each serious data finding, and closes the task when a re-scan no longer finds it. */
  async fixTasks(orgId: string, now = new Date()): Promise<{ opened: number; closed: number }> {
    const owner = (await this.managers(orgId))[0];
    return this.tx(orgId, SYSTEM, async (tx) => {
      let opened = 0;
      if (owner) {
        const [u] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE email = ${owner.email}::citext`;
        const due = new Date(now.getTime() + 14 * 86_400_000);
        const rows = await tx.$queryRaw<{ id: string }[]>`
          UPDATE discovery_findings SET fix_status = 'OPEN', fix_owner = ${u?.id ?? null}::uuid, fix_due_at = ${due}, fix_action = 'Move this data somewhere safe, protect it, or confirm it is meant to be there.'
          WHERE id IN (SELECT id FROM discovery_findings WHERE organization_id = ${orgId}::uuid AND status IN ('NEW', 'CONFIRMED') AND sensitivity IN ('HIGH', 'CRITICAL') AND confidence >= 60 AND fix_status = 'NONE' LIMIT 100)
          RETURNING id`;
        opened = rows.length;
      }
      const done = await tx.$queryRaw<{ id: string }[]>`
        UPDATE discovery_findings SET fix_status = 'DONE', fix_done_at = now() WHERE organization_id = ${orgId}::uuid AND status = 'RESOLVED' AND fix_status = 'OPEN' RETURNING id`;
      if (opened) await this.note(tx, orgId, "TASKS_OPENED", `Opened ${opened} fix task${opened === 1 ? "" : "s"} for serious data findings, due in 14 days${owner ? `, owner ${owner.name}` : ""}.`);
      if (done.length) await this.note(tx, orgId, "TASKS_CLOSED", `Closed ${done.length} fix task${done.length === 1 ? "" : "s"}: the data is no longer found.`);
      return { opened, closed: done.length };
    });
  }

  private async managers(orgId: string) {
    return this.tx(orgId, SYSTEM, (tx) => tx.$queryRaw<{ email: string; name: string }[]>`
      SELECT DISTINCT u.email::text AS email, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id
      JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
      WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage' LIMIT 25`);
  }

  /** Builds this week's summary. */
  async composeSummary(orgId: string, now = new Date()) {
    const pack = await this.pack.build({ orgId } as OrgContext, SYSTEM, "3m", now);
    const week = await this.tx(orgId, SYSTEM, async (tx) => {
      const since = new Date(now.getTime() - 7 * 86_400_000);
      const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM consent_events WHERE organization_id = ${orgId}::uuid AND occurred_at >= ${since}`.catch(() => [{ n: 0 }]);
      const [r] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM privacy_requests WHERE organization_id = ${orgId}::uuid AND created_at >= ${since}`.catch(() => [{ n: 0 }]);
      return { choices: c?.n ?? 0, newRequests: r?.n ?? 0 };
    });
    const s = await this.settings(orgId, SYSTEM);
    const link = this.o.publicWebUrl ? `${this.o.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}` : "";
    return { pack, week, prev: s.lastSummaryScore, link };
  }

  private async mail(to: { email: string; name: string }, org: string, subject: string, body: string) {
    await this.o.email!.send({ template: "breach_notice", to: to.email, data: { name: to.name, orgName: org, subject, body } });
  }

  /** Sends the weekly summary to everyone who manages compliance (or only `only`, for the "send me one now" button). */
  async sendSummary(orgId: string, now = new Date(), only?: { email: string; name: string }): Promise<{ sent: number }> {
    if (!this.o.email) return { sent: 0 };
    const { pack, week, prev, link } = await this.composeSummary(orgId, now);
    const to = only ? [only] : withAlertEmails(await this.managers(orgId), await this.extras(orgId));
    let sent = 0;
    for (const t of to) {
      const m = summaryText(pack, week, prev, link, t.email);
      try { await this.mail(t, pack.organization, m.subject, m.body); sent++; } catch (e) { this.o.warn?.("weekly summary email failed", e); }
    }
    if (!only) {
      await this.tx(orgId, SYSTEM, async (tx) => {
        await tx.$executeRaw`
          INSERT INTO automation_settings (organization_id, last_summary_at, last_summary_score) VALUES (${orgId}::uuid, ${now}, ${pack.readiness?.score ?? null})
          ON CONFLICT (organization_id) DO UPDATE SET last_summary_at = ${now}, last_summary_score = COALESCE(${pack.readiness?.score ?? null}, automation_settings.last_summary_score)`;
        if (sent) await this.note(tx, orgId, "SUMMARY_SENT", `Weekly summary emailed to ${sent} ${sent === 1 ? "person" : "people"}.`);
      });
    }
    return { sent };
  }

  /** The monthly report: every area in a few lines, with a link to the full audit report (which prints to PDF). */
  async sendReport(orgId: string, now = new Date(), only?: { email: string; name: string }): Promise<{ sent: number }> {
    if (!this.o.email) return { sent: 0 };
    const pack = await this.pack.build({ orgId } as OrgContext, SYSTEM, "3m", now);
    const link = this.o.publicWebUrl ? `${this.o.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/audit-pack` : "";
    const m = reportText(pack, link);
    const to = only ? [only] : withAlertEmails(await this.managers(orgId), await this.extras(orgId));
    let sent = 0;
    for (const t of to) { try { await this.mail(t, pack.organization, m.subject, m.body); sent++; } catch (e) { this.o.warn?.("monthly report email failed", e); } }
    if (!only) {
      await this.tx(orgId, SYSTEM, async (tx) => {
        await tx.$executeRaw`INSERT INTO automation_settings (organization_id, last_report_at) VALUES (${orgId}::uuid, ${now}) ON CONFLICT (organization_id) DO UPDATE SET last_report_at = ${now}`;
        if (sent) await this.note(tx, orgId, "REPORT_SENT", `Monthly report emailed to ${sent} ${sent === 1 ? "person" : "people"}.`);
      });
    }
    return { sent };
  }

  /** Called by the background worker on every cycle. */
  async run(now = new Date()): Promise<{ organizations: number; sorted: number; drafts: number; summaries: number }> {
    const due = await this.db.$queryRaw<{ organization_id: string; want_autopilot: boolean; want_summary: boolean; want_report: boolean }[]>`SELECT * FROM automation_due_organization_ids(${now})`;
    let sorted = 0, drafts = 0, summaries = 0;
    for (const d of due) {
      try {
        if (d.want_autopilot) { const r = await this.autopilot(d.organization_id, now); sorted += r.sorted; drafts += r.drafts; }
        if (d.want_summary) summaries += (await this.sendSummary(d.organization_id, now)).sent;
        if (d.want_report) summaries += (await this.sendReport(d.organization_id, now)).sent;
      } catch (e) { this.o.warn?.("automation failed for an organization", e); }
    }
    return { organizations: due.length, sorted, drafts, summaries };
  }

  // ---- Health ----
  async beat(name: string, ok: boolean, detail: string) {
    await this.db.$executeRaw`
      INSERT INTO system_heartbeats (name, last_at, ok, detail) VALUES (${name}, now(), ${ok}, ${cap(detail, 480)})
      ON CONFLICT (name) DO UPDATE SET last_at = now(), ok = ${ok}, detail = ${cap(detail, 480)}`;
  }

  async health(now = new Date()): Promise<{ checks: HealthCheck[]; workerAt: string | null; status: "OK" | "WARN" | "PROBLEM" }> {
    let dbOk = true; let workerAt: Date | null = null; let scan = { stuck: 0, failing: 0 };
    let backup: { enabled: boolean; lastOkAt: Date | null; lastAt: Date | null; lastOk: boolean | null; detail: string } | undefined;
    let errors: { lastAt: Date; ok: boolean; detail: string } | null = null;
    try {
      const [w] = await this.db.$queryRaw<{ last_at: Date }[]>`SELECT last_at FROM system_heartbeats WHERE name = 'worker'`;
      workerAt = w?.last_at ?? null;
      const [s] = await this.db.$queryRaw<{ stuck: number; failing: number }[]>`SELECT * FROM automation_scan_health(${now})`;
      if (s) scan = { stuck: s.stuck, failing: s.failing };
      const rows = await this.db.$queryRaw<{ name: string; last_at: Date; ok: boolean; detail: string | null }[]>`SELECT name, last_at, ok, detail FROM system_heartbeats WHERE name IN ('backup', 'backup-ok')`;
      const [er] = await this.db.$queryRaw<{ last_at: Date; ok: boolean; detail: string }[]>`SELECT last_at, ok, detail FROM system_heartbeats WHERE name = 'api-errors'`;
      errors = er ? { lastAt: er.last_at, ok: er.ok, detail: er.detail } : null;
      const last = rows.find((r) => r.name === "backup"); const good = rows.find((r) => r.name === "backup-ok");
      backup = { enabled: !!last || process.env.BACKUP_ENABLED === "1", lastOkAt: good?.last_at ?? null, lastAt: last?.last_at ?? null, lastOk: last?.ok ?? null, detail: good && last?.ok !== false ? (good.detail ?? "") : (last?.detail ?? "") };
    } catch { dbOk = false; }
    const checks = healthOf({ now, dbOk, workerAt, emailTransport: this.o.emailTransport, publicWebUrl: this.o.publicWebUrl ?? "", publicApiUrl: this.o.publicApiUrl, scan, backup, errors });
    if (this.o.setupEnv) checks.push(...setupChecksOf(this.o.setupEnv));
    const status = checks.some((c) => c.level === "PROBLEM") ? "PROBLEM" : checks.some((c) => c.level === "WARN") ? "WARN" : "OK";
    return { checks, workerAt: workerAt?.toISOString() ?? null, status };
  }

  /** True when the daily self-check has not run for about a day (the worker may restart every round, so this is kept in the database). */
  async selfCheckDue(now = new Date()): Promise<boolean> {
    const [r] = await this.db.$queryRaw<{ last_at: Date }[]>`SELECT last_at FROM system_heartbeats WHERE name = 'self-check'`.catch(() => []);
    return !r || r.last_at.getTime() < now.getTime() - 20 * 3_600_000;
  }

  /** Worker, once a day: runs the checks and emails ALERT_EMAIL (if set) about real problems, at most once a day. */
  async selfCheck(now = new Date()): Promise<{ status: string; alerted: boolean }> {
    const h = await this.health(now);
    const problems = h.checks.filter((c) => c.level === "PROBLEM");
    let alerted = false;
    if (problems.length && this.o.alertEmail && this.o.email) {
      const [row] = await this.db.$queryRaw<{ alerted_at: Date | null }[]>`SELECT alerted_at FROM system_heartbeats WHERE name = 'self-check'`.catch(() => []);
      if (!row?.alerted_at || row.alerted_at.getTime() < now.getTime() - 20 * 3_600_000) {
        try {
          await this.mail({ email: this.o.alertEmail, name: "Admin" }, "ANTIMORA", `ANTIMORA: ${problems.length} problem${problems.length === 1 ? "" : "s"} found`,
            ["The daily self-check found:", "", ...problems.map((p) => `- ${p.label}: ${p.text}`), "", this.o.publicWebUrl ? `Details: ${this.o.publicWebUrl.replace(/\/+$/, "")}` : ""].join("\n"));
          alerted = true;
        } catch (e) { this.o.warn?.("self-check alert email failed", e); }
      }
    }
    await this.db.$executeRaw`
      INSERT INTO system_heartbeats (name, last_at, ok, detail, alerted_at) VALUES ('self-check', now(), ${h.status !== "PROBLEM"}, ${cap(problems.map((p) => p.label).join(", "), 480)}, ${alerted ? now : null})
      ON CONFLICT (name) DO UPDATE SET last_at = now(), ok = ${h.status !== "PROBLEM"}, detail = ${cap(problems.map((p) => p.label).join(", "), 480)}, alerted_at = CASE WHEN ${alerted} THEN ${now}::timestamptz ELSE system_heartbeats.alerted_at END`;
    return { status: h.status, alerted };
  }
}
