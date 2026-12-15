import { withTenant, type Db, type TenantTx } from "../../database/index.js";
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

export interface Actor { userId: string | null; requestId?: string | null; ip?: string | null }
const SYSTEM: Actor = { userId: null };
const MIN = 60_000;
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export interface Settings { weeklySummary: boolean; summaryDay: number; autopilot: boolean; lastSummaryAt: string | null; lastSummaryScore: number | null; lastAutopilotAt: string | null }
export interface HealthCheck { key: string; label: string; level: "OK" | "WARN" | "PROBLEM"; text: string }

/** Turns the raw facts about the system into plain-language checks. Pure, so it is easy to test. */
export function healthOf(i: {
  now: Date; dbOk: boolean; workerAt: Date | null; emailTransport: string; publicWebUrl: string; publicApiUrl: string; scan: { stuck: number; failing: number };
}): HealthCheck[] {
  const out: HealthCheck[] = [];
  const add = (key: string, label: string, level: HealthCheck["level"], text: string) => out.push({ key, label, level, text });
  add("database", "Database", i.dbOk ? "OK" : "PROBLEM", i.dbOk ? "Connected." : "The database did not answer.");
  if (!i.workerAt) add("worker", "Background worker", "WARN", "It has not reported in yet. Start the worker (on Render it is the breach worker) so scans, reminders and summaries run on their own.");
  else {
    const mins = Math.round((i.now.getTime() - i.workerAt.getTime()) / MIN);
    add("worker", "Background worker", mins <= 15 ? "OK" : "PROBLEM", mins <= 15 ? `Last ran ${mins <= 1 ? "just now" : `${mins} minutes ago`}.` : `Last ran ${mins >= 120 ? `${Math.round(mins / 60)} hours` : `${mins} minutes`} ago. Scans, reminders and summaries are not running.`);
  }
  add("email", "Email", i.emailTransport === "resend" ? "OK" : "WARN", i.emailTransport === "resend" ? "Real emails are switched on." : "Email is not set up, so reminders, alerts and summaries are only written to the log. Add the email service key to send real ones.");
  const local = (u: string) => /localhost|127\.0\.0\.1|\[::1\]/.test(u);
  add("address", "Website address", local(i.publicApiUrl) ? "WARN" : "OK", local(i.publicApiUrl)
    ? "The one-line website code points to this computer (localhost). Set PUBLIC_API_URL to your live API address before customers install it."
    : "The one-line website code points to your live API.");
  add("links", "Links in emails", local(i.publicWebUrl) ? "WARN" : "OK", local(i.publicWebUrl) ? "Links in emails point to localhost. Set PUBLIC_WEB_URL to your live web address." : "Links in emails open your live web app.");
  add("scans", "Cookie scans", i.scan.stuck ? "PROBLEM" : i.scan.failing ? "WARN" : "OK",
    i.scan.stuck ? `${i.scan.stuck} scheduled scan${i.scan.stuck === 1 ? " has" : "s have"} not run for over 2 days.` : i.scan.failing ? `${i.scan.failing} scheduled scan${i.scan.failing === 1 ? " failed" : "s failed"} on the last run (often a site that blocks scanners).` : "Scheduled scans are running.");
  return out;
}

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

export class AutomationService {
  private readonly pack: AuditPackService;
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly o: {
      email?: EmailSender; publicWebUrl?: string; emailTransport: string; publicApiUrl: string; alertEmail?: string | null;
      dpdp?: DpdpService; warn?: (msg: string, err?: unknown) => void;
    },
  ) { this.pack = new AuditPackService(db, audit); }
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }

  async settings(orgId: string, a: Actor): Promise<Settings> {
    const [r] = await this.tx(orgId, a, (tx) => tx.$queryRaw<{ ws: boolean; d: number; ap: boolean; ls: Date | null; sc: number | null; la: Date | null }[]>`
      SELECT weekly_summary AS ws, summary_day AS d, autopilot AS ap, last_summary_at AS ls, last_summary_score AS sc, last_autopilot_at AS la FROM automation_settings WHERE organization_id = ${orgId}::uuid`);
    return { weeklySummary: r?.ws ?? true, summaryDay: r?.d ?? 1, autopilot: r?.ap ?? true, lastSummaryAt: r?.ls?.toISOString() ?? null, lastSummaryScore: r?.sc ?? null, lastAutopilotAt: r?.la?.toISOString() ?? null };
  }

  async saveSettings(orgId: string, a: Actor, input: { weeklySummary?: boolean; summaryDay?: number; autopilot?: boolean }): Promise<Settings> {
    await this.tx(orgId, a, async (tx) => {
      await tx.$executeRaw`INSERT INTO automation_settings (organization_id) VALUES (${orgId}::uuid) ON CONFLICT (organization_id) DO NOTHING`;
      await tx.$executeRaw`
        UPDATE automation_settings SET weekly_summary = COALESCE(${input.weeklySummary ?? null}::boolean, weekly_summary), summary_day = COALESCE(${input.summaryDay ?? null}::smallint, summary_day),
               autopilot = COALESCE(${input.autopilot ?? null}::boolean, autopilot), updated_at = now() WHERE organization_id = ${orgId}::uuid`;
    });
    return this.settings(orgId, a);
  }

  async log(orgId: string, a: Actor, limit = 30) {
    return this.tx(orgId, a, (tx) => tx.$queryRaw<{ id: string; kind: string; detail: string; at: Date }[]>`
      SELECT id, kind, detail, created_at AS at FROM automation_log WHERE organization_id = ${orgId}::uuid ORDER BY created_at DESC LIMIT ${limit}`);
  }
  private note(tx: TenantTx, orgId: string, kind: "COOKIES_SORTED" | "NOTICE_DRAFTED" | "SUMMARY_SENT", detail: string) {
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
    await this.tx(orgId, SYSTEM, async (tx) => {
      await tx.$executeRaw`INSERT INTO automation_settings (organization_id, last_autopilot_at) VALUES (${orgId}::uuid, ${now}) ON CONFLICT (organization_id) DO UPDATE SET last_autopilot_at = ${now}`;
    });
    return { sorted, drafts };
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
    const to = only ? [only] : await this.managers(orgId);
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

  /** Called by the background worker on every cycle. */
  async run(now = new Date()): Promise<{ organizations: number; sorted: number; drafts: number; summaries: number }> {
    const due = await this.db.$queryRaw<{ organization_id: string; want_autopilot: boolean; want_summary: boolean }[]>`SELECT * FROM automation_due_organization_ids(${now})`;
    let sorted = 0, drafts = 0, summaries = 0;
    for (const d of due) {
      try {
        if (d.want_autopilot) { const r = await this.autopilot(d.organization_id, now); sorted += r.sorted; drafts += r.drafts; }
        if (d.want_summary) summaries += (await this.sendSummary(d.organization_id, now)).sent;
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
    try {
      const [w] = await this.db.$queryRaw<{ last_at: Date }[]>`SELECT last_at FROM system_heartbeats WHERE name = 'worker'`;
      workerAt = w?.last_at ?? null;
      const [s] = await this.db.$queryRaw<{ stuck: number; failing: number }[]>`SELECT * FROM automation_scan_health(${now})`;
      if (s) scan = { stuck: s.stuck, failing: s.failing };
    } catch { dbOk = false; }
    const checks = healthOf({ now, dbOk, workerAt, emailTransport: this.o.emailTransport, publicWebUrl: this.o.publicWebUrl ?? "", publicApiUrl: this.o.publicApiUrl, scan });
    const status = checks.some((c) => c.level === "PROBLEM") ? "PROBLEM" : checks.some((c) => c.level === "WARN") ? "WARN" : "OK";
    return { checks, workerAt: workerAt?.toISOString() ?? null, status };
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
