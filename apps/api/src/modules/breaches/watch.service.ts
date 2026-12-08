import { createHash, randomBytes } from "node:crypto";
import { AppError, BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { EmailSender } from "../notifications/index.js";
import type { ContactProtector } from "./breach.crypto.js";
import type { Actor, BreachService } from "./breach.service.js";
import { fetchWatchedPage, hibpRequest, type WatchedPage } from "./watch.fetch.js";
import {
  CHANGE_WORD, DELETE_ACTIONS, EXPORT_ACTIONS, SEVERITY_RANK, accountAlerts, domainLeakAlert, emailLeakAlert, maskAddress, pageAlerts, pageValues,
  readPage, readToolAlerts, registrableDomain, shortHash, siteLeakAlert, toolAlert,
  type ActorBurst, type AlertSeverity, type AlertSource, type HibpBreach, type MemberEvent, type NewAlert,
} from "./watch.rules.js";

export interface WatchSettingsInput {
  websiteWatch?: boolean; websiteIntervalHours?: 1 | 3 | 6 | 12 | 24; accountWatch?: boolean;
  exportThreshold?: number; deleteThreshold?: number; leakWatch?: boolean; leakDomains?: string[]; emailAlerts?: "ALL" | "HIGH" | "NONE";
}
type SettingsRow = {
  website_watch: boolean; website_interval_hours: number; account_watch: boolean; export_threshold: number; delete_threshold: number;
  leak_watch: boolean; leak_domains: string[]; leak_emails: string | null; hibp_key: string | null; leak_status: LeakStatus; email_alerts: "ALL" | "HIGH" | "NONE";
  account_cursor: Date | null; next_website_at: Date | null; next_leak_at: Date | null; last_manual_run_at: Date | null; updated_at: Date;
};
export interface LeakStatus {
  checkedAt?: string; sites?: Record<string, string>; domainSearch?: Record<string, string>; emails?: string; emailOffset?: number;
}
type AlertRow = {
  id: string; source: AlertSource; kind: string; severity: AlertSeverity; title: string; summary: string; details: Record<string, unknown>;
  status: "OPEN" | "DISMISSED" | "ESCALATED"; incident_id: string | null; incident_reference: string | null; occurrences: number;
  first_seen: Date; last_seen: Date; reviewed_at: Date | null; reviewer_name: string | null; review_note: string | null;
};

const SYSTEM: Actor = { userId: null };
const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const EMAIL = /^[^\s@]{1,64}@[a-z0-9.-]+\.[a-z]{2,63}$/i;
const SOURCE_WORD: Record<AlertSource, string> = { WEBSITE: "Website watch", ACCOUNT: "Account activity", SECURITY_TOOL: "Security tool", LEAK: "Leak check" };

export interface WatchOptions {
  publicWebUrl?: string;
  fetchPage?: (url: string) => Promise<WatchedPage>;
  hibp?: (path: string, key: string | null) => Promise<{ status: number; body: unknown }>;
  /** Pause between Have I Been Pwned email lookups (their lowest plan allows 10 a minute). */
  hibpPauseMs?: number;
}

/**
 * Breach alerts: watches for warning signs of a personal data breach and raises alerts for a person to review.
 * Alerts never start a breach (or its deadlines) by themselves; "Open as breach" does that, with one click.
 */
export class BreachWatchService {
  private readonly fetchPage: (url: string) => Promise<WatchedPage>;
  private readonly hibp: (path: string, key: string | null) => Promise<{ status: number; body: unknown }>;

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly email: EmailSender,
    private readonly protector: ContactProtector,
    private readonly breaches: BreachService,
    private readonly opts: WatchOptions = {},
  ) {
    this.fetchPage = opts.fetchPage ?? fetchWatchedPage;
    this.hibp = opts.hibp ?? hibpRequest;
  }

  private tx<T>(orgId: string, actor: Actor, fn: (tx: TenantTx) => Promise<T>) {
    return withTenant(this.db, { organizationId: orgId, userId: actor.userId }, fn);
  }

  private async log(tx: TenantTx, orgId: string, actor: Actor, action: string, resourceId: string | null, metadata: Record<string, unknown> = {}) {
    await this.audit.record(tx, {
      organizationId: orgId, actorUserId: actor.userId, actorType: actor.userId ? "user" : "system",
      action: `breach_watch.${action}`, resourceType: "breach_alert", resourceId, requestId: actor.requestId ?? null, sourceIp: actor.ip ?? null, metadata,
    });
  }

  private async row(tx: TenantTx, orgId: string): Promise<SettingsRow> {
    await tx.$executeRaw`INSERT INTO breach_watch_settings (organization_id) VALUES (${orgId}::uuid) ON CONFLICT (organization_id) DO NOTHING`;
    const [s] = await tx.$queryRaw<SettingsRow[]>`SELECT * FROM breach_watch_settings WHERE organization_id = ${orgId}::uuid`;
    return s!;
  }

  private emails(s: SettingsRow): string[] {
    const raw = this.protector.open(s.leak_emails);
    if (!raw) return [];
    try { const v = JSON.parse(raw) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
  }

  /** The organization's own site domains (from its websites), used for leak checks. */
  private async siteDomains(tx: TenantTx, orgId: string): Promise<string[]> {
    const rows = await tx.$queryRaw<{ origin: string }[]>`
      SELECT DISTINCT o.origin FROM website_origins o JOIN websites w ON w.id = o.website_id
      WHERE o.organization_id = ${orgId}::uuid AND w.status::text = 'active' LIMIT 50`;
    const out = new Set<string>();
    for (const r of rows) {
      try {
        const h = new URL(r.origin).hostname.toLowerCase();
        if (DOMAIN.test(h) && h !== "localhost") out.add(registrableDomain(h));
      } catch { /* not a URL */ }
    }
    return [...out];
  }

  // ------------------------------------------------------------------------------------ settings

  async settings(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, async (tx) => {
      await this.syncAutoPages(tx, orgId);
      const s = await this.row(tx, orgId);
      const pages = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT p.id, p.url, p.label, p.sensitive, p.automatic, p.paused, p.last_checked_at AS "lastCheckedAt", p.last_status AS "lastStatus",
               p.last_error AS "lastError", p.baseline_at AS "baselineAt",
               (SELECT count(*)::int FROM breach_watch_baseline b WHERE b.page_id = p.id) AS "known"
        FROM breach_watch_pages p WHERE p.organization_id = ${orgId}::uuid ORDER BY p.automatic DESC, p.created_at`;
      const sources = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT id, name, token_prefix AS "tokenPrefix", received_count AS "receivedCount", last_received_at AS "lastReceivedAt", created_at AS "createdAt"
        FROM breach_alert_sources WHERE organization_id = ${orgId}::uuid AND revoked_at IS NULL ORDER BY created_at`;
      const emails = this.emails(s);
      return {
        websiteWatch: s.website_watch, websiteIntervalHours: s.website_interval_hours, accountWatch: s.account_watch,
        exportThreshold: s.export_threshold, deleteThreshold: s.delete_threshold, leakWatch: s.leak_watch,
        leakDomains: s.leak_domains, siteDomains: await this.siteDomains(tx, orgId), leakEmails: emails.map(maskAddress), hibpKeySet: !!s.hibp_key,
        leakStatus: s.leak_status, emailAlerts: s.email_alerts, nextWebsiteAt: s.next_website_at, nextLeakAt: s.next_leak_at, accountCheckedAt: s.account_cursor,
        pages, sources, alertUrl: this.alertUrl(),
      };
    });
  }

  private alertUrl() {
    return this.opts.publicWebUrl ? `${this.opts.publicWebUrl.replace(/\/+$/, "")}/public/v1/security-alerts` : "/public/v1/security-alerts";
  }

  async updateSettings(orgId: string, actor: Actor, input: WatchSettingsInput) {
    const domains = input.leakDomains?.map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean);
    for (const d of domains ?? []) if (!DOMAIN.test(d)) throw new BadRequestError(`"${d}" isn't a domain name. Use a form like example.in.`);
    await this.tx(orgId, actor, async (tx) => {
      const s = await this.row(tx, orgId);
      const n = { ...s,
        website_watch: input.websiteWatch ?? s.website_watch, website_interval_hours: input.websiteIntervalHours ?? s.website_interval_hours,
        account_watch: input.accountWatch ?? s.account_watch, export_threshold: input.exportThreshold ?? s.export_threshold,
        delete_threshold: input.deleteThreshold ?? s.delete_threshold, leak_watch: input.leakWatch ?? s.leak_watch,
        leak_domains: domains ? [...new Set(domains)].slice(0, 20) : s.leak_domains, email_alerts: input.emailAlerts ?? s.email_alerts };
      await tx.$executeRaw`UPDATE breach_watch_settings SET website_watch = ${n.website_watch}, website_interval_hours = ${n.website_interval_hours},
        account_watch = ${n.account_watch}, export_threshold = ${n.export_threshold}, delete_threshold = ${n.delete_threshold}, leak_watch = ${n.leak_watch},
        leak_domains = ${JSON.stringify(n.leak_domains)}::jsonb, email_alerts = ${n.email_alerts},
        next_leak_at = CASE WHEN ${!!domains} THEN NULL ELSE next_leak_at END,
        updated_by = ${actor.userId}::uuid, updated_at = now() WHERE organization_id = ${orgId}::uuid`;
      await this.log(tx, orgId, actor, "settings_changed", null, { ...input });
    });
    return this.settings(orgId, actor);
  }

  async setHibpKey(orgId: string, actor: Actor, key: string | null) {
    const k = key?.trim() ?? null;
    if (k && !/^[0-9a-f]{32}$/i.test(k)) throw new BadRequestError("A Have I Been Pwned API key is 32 letters and numbers (0-9, a-f).");
    await this.tx(orgId, actor, async (tx) => {
      await this.row(tx, orgId);
      await tx.$executeRaw`UPDATE breach_watch_settings SET hibp_key = ${k ? this.protector.seal(k) : null}, next_leak_at = NULL,
        updated_by = ${actor.userId}::uuid, updated_at = now() WHERE organization_id = ${orgId}::uuid`;
      await this.log(tx, orgId, actor, k ? "hibp_key_set" : "hibp_key_removed", null);
    });
    return this.settings(orgId, actor);
  }

  async setLeakEmails(orgId: string, actor: Actor, emails: string[]) {
    const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
    if (list.length > 25) throw new BadRequestError("Watch at most 25 email addresses.");
    for (const e of list) if (!EMAIL.test(e)) throw new BadRequestError(`"${e}" isn't an email address.`);
    await this.tx(orgId, actor, async (tx) => {
      await this.row(tx, orgId);
      await tx.$executeRaw`UPDATE breach_watch_settings SET leak_emails = ${list.length ? this.protector.seal(JSON.stringify(list)) : null}, next_leak_at = NULL,
        updated_by = ${actor.userId}::uuid, updated_at = now() WHERE organization_id = ${orgId}::uuid`;
      await this.log(tx, orgId, actor, "leak_emails_changed", null, { count: list.length });
    });
    return this.settings(orgId, actor);
  }

  // ------------------------------------------------------------------------------------ pages

  /** Every active website's home page is watched automatically (up to 20). */
  private async syncAutoPages(tx: TenantTx, orgId: string) {
    const origins = await tx.$queryRaw<{ origin: string; name: string }[]>`
      SELECT DISTINCT ON (o.origin) o.origin, w.name FROM website_origins o JOIN websites w ON w.id = o.website_id
      WHERE o.organization_id = ${orgId}::uuid AND w.status::text = 'active' ORDER BY o.origin LIMIT 20`;
    const hosts = new Set(origins.map((o) => { try { return new URL(o.origin).host; } catch { return ""; } }));
    for (const o of origins) {
      let url: URL;
      try { url = new URL(o.origin); } catch { continue; }
      if (url.host.startsWith("www.") && hosts.has(url.host.slice(4))) continue; // www.example.com and example.com are one site
      if (!/^https?:$/.test(url.protocol) || url.hostname === "localhost" || url.hostname.endsWith(".localhost") || url.hostname === "127.0.0.1") continue;
      await tx.$executeRaw`INSERT INTO breach_watch_pages (organization_id, url, label, automatic)
        VALUES (${orgId}::uuid, ${`${url.origin}/`}, ${o.name.slice(0, 120)}, true) ON CONFLICT (organization_id, url) DO NOTHING`;
    }
  }

  async addPage(orgId: string, actor: Actor, input: { url: string; label?: string; sensitive?: boolean }) {
    let url: URL;
    try { url = new URL(/^https?:\/\//i.test(input.url.trim()) ? input.url.trim() : `https://${input.url.trim()}`); } catch { throw new BadRequestError("Enter a page address such as https://example.in/checkout."); }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new BadRequestError("Use an http or https page address without a user name or password.");
    url.hash = "";
    return this.tx(orgId, actor, async (tx) => {
      const [cnt] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_watch_pages WHERE organization_id = ${orgId}::uuid`;
      if ((cnt?.n ?? 0) >= 50) throw new BadRequestError("You can watch up to 50 pages.");
      const rows = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO breach_watch_pages (organization_id, url, label, sensitive, created_by)
        VALUES (${orgId}::uuid, ${url.toString()}, ${(input.label ?? "").trim().slice(0, 120)}, ${input.sensitive ?? false}, ${actor.userId}::uuid)
        ON CONFLICT (organization_id, url) DO NOTHING RETURNING id`;
      if (!rows[0]) throw new AppError(409, "page_exists", "This page is already watched.");
      await this.log(tx, orgId, actor, "page_added", rows[0].id, { url: url.toString() });
      return { id: rows[0].id };
    });
  }

  async updatePage(orgId: string, actor: Actor, id: string, input: { label?: string; sensitive?: boolean; paused?: boolean }) {
    return this.tx(orgId, actor, async (tx) => {
      const n = await tx.$executeRaw`UPDATE breach_watch_pages SET
          label = COALESCE(${input.label?.trim().slice(0, 120) ?? null}, label), sensitive = COALESCE(${input.sensitive ?? null}, sensitive),
          paused = COALESCE(${input.paused ?? null}, paused)
        WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      if (!n) throw new NotFoundError();
      await this.log(tx, orgId, actor, "page_changed", id, { ...input });
      return { ok: true };
    });
  }

  async removePage(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      const [p] = await tx.$queryRaw<{ automatic: boolean; url: string }[]>`SELECT automatic, url FROM breach_watch_pages WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      if (!p) throw new NotFoundError();
      // A website's home page comes back by itself, so it is paused instead of removed.
      if (p.automatic) await tx.$executeRaw`UPDATE breach_watch_pages SET paused = true WHERE id = ${id}::uuid`;
      else await tx.$executeRaw`DELETE FROM breach_watch_pages WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      await this.log(tx, orgId, actor, p.automatic ? "page_paused" : "page_removed", id, { url: p.url });
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------------------------ security tool addresses

  async addSource(orgId: string, actor: Actor, name: string) {
    const token = `amsa_${randomBytes(24).toString("base64url")}`;
    const hash = createHash("sha256").update(token).digest("hex");
    return this.tx(orgId, actor, async (tx) => {
      const [cnt] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_alert_sources WHERE organization_id = ${orgId}::uuid AND revoked_at IS NULL`;
      if ((cnt?.n ?? 0) >= 20) throw new BadRequestError("You can connect up to 20 security tools.");
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO breach_alert_sources (organization_id, name, token_prefix, token_hash, created_by)
        VALUES (${orgId}::uuid, ${name.trim()}, ${token.slice(0, 10)}, ${hash}, ${actor.userId}::uuid) RETURNING id`;
      await this.log(tx, orgId, actor, "source_added", row!.id, { name: name.trim() });
      return { id: row!.id, name: name.trim(), token, url: this.alertUrl() };
    });
  }

  async revokeSource(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      const n = await tx.$executeRaw`UPDATE breach_alert_sources SET revoked_at = now() WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid AND revoked_at IS NULL`;
      if (!n) throw new NotFoundError();
      await this.log(tx, orgId, actor, "source_revoked", id);
      return { ok: true };
    });
  }

  /** POST /public/v1/security-alerts from a client's own tool, with its token. */
  async receive(token: string | null, rawBody: string, meta: { requestId?: string | null; ip?: string | null }) {
    if (!token || !/^amsa_[A-Za-z0-9_-]{20,60}$/.test(token)) throw new AppError(401, "alert_token_missing", "Send the token as \"Authorization: Bearer amsa_…\".");
    const hash = createHash("sha256").update(token).digest("hex");
    const [hit] = await this.db.$queryRaw<{ organization_id: string; id: string }[]>`SELECT organization_id, id FROM breach_alert_source_lookup(${hash})`;
    if (!hit) throw new AppError(401, "alert_token_invalid", "This token isn't valid. Make a new address in ANTIMORA (Breach alerts, Settings).");
    let body: unknown;
    try { body = JSON.parse(rawBody); } catch { throw new BadRequestError("Send JSON."); }
    const items = readToolAlerts(body);
    if (!items.length) throw new BadRequestError("No alert found. Send JSON with at least a \"title\" (and ideally \"severity\" and \"description\").");
    const orgId = hit.organization_id;
    const created = await this.tx(orgId, SYSTEM, async (tx) => {
      const [src] = await tx.$queryRaw<{ id: string; name: string }[]>`SELECT id, name FROM breach_alert_sources WHERE id = ${hit.id}::uuid`;
      const alerts = items.map((a) => toolAlert(a, src!, rawBody));
      const fresh = await this.store(tx, orgId, alerts, hit.id);
      await tx.$executeRaw`UPDATE breach_alert_sources SET received_count = received_count + ${items.length}, last_received_at = now() WHERE id = ${hit.id}::uuid`;
      await this.audit.record(tx, { organizationId: orgId, actorUserId: null, actorType: "system", action: "breach_watch.tool_alert_received",
        resourceType: "breach_alert_source", resourceId: hit.id, requestId: meta.requestId ?? null, sourceIp: meta.ip ?? null, metadata: { alerts: items.length, new: fresh.length } });
      return fresh;
    });
    await this.notify(orgId, created);
    return { received: items.length, new: created.length };
  }

  // ------------------------------------------------------------------------------------ alerts

  /** Saves alerts; a repeat of an existing alert only counts it again. Returns the new ones. */
  private async store(tx: TenantTx, orgId: string, alerts: NewAlert[], sourceId: string | null = null) {
    const fresh: (NewAlert & { id: string })[] = [];
    for (const a of alerts) {
      const [r] = await tx.$queryRaw<{ id: string; inserted: boolean }[]>`
        INSERT INTO breach_alerts (organization_id, source, kind, severity, title, summary, details, fingerprint, source_id)
        VALUES (${orgId}::uuid, ${a.source}, ${a.kind}, ${a.severity}, ${a.title}, ${a.summary}, ${JSON.stringify(a.details)}::jsonb, ${a.fingerprint.slice(0, 300)}, ${sourceId}::uuid)
        ON CONFLICT (organization_id, fingerprint) DO UPDATE SET occurrences = breach_alerts.occurrences + 1, last_seen = now()
        RETURNING id, (xmax = 0) AS inserted`;
      if (r?.inserted) fresh.push({ ...a, id: r.id });
    }
    return fresh;
  }

  async list(orgId: string, actor: Actor, q: { status?: "open" | "closed" | "all"; source?: AlertSource }) {
    const status = q.status ?? "open";
    return this.tx(orgId, actor, (tx) => tx.$queryRaw<AlertRow[]>`
      SELECT a.id, a.source, a.kind, a.severity, a.title, a.summary, a.details, a.status, a.incident_id, i.reference AS incident_reference,
             a.occurrences, a.first_seen, a.last_seen, a.reviewed_at, u.display_name AS reviewer_name, a.review_note
      FROM breach_alerts a LEFT JOIN breach_incidents i ON i.id = a.incident_id LEFT JOIN users u ON u.id = a.reviewed_by
      WHERE a.organization_id = ${orgId}::uuid
        AND (${status} = 'all' OR (${status} = 'open') = (a.status = 'OPEN'))
        AND (${q.source ?? null}::text IS NULL OR a.source = ${q.source ?? null})
      ORDER BY (a.status = 'OPEN') DESC,
               CASE a.severity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END DESC, a.last_seen DESC
      LIMIT 300`).then((rows) => rows.map((r) => ({
      id: r.id, source: r.source, kind: r.kind, severity: r.severity, title: r.title, summary: r.summary, details: r.details, status: r.status,
      incidentId: r.incident_id, incidentReference: r.incident_reference, occurrences: r.occurrences, firstSeen: r.first_seen, lastSeen: r.last_seen,
      reviewedAt: r.reviewed_at, reviewerName: r.reviewer_name, reviewNote: r.review_note,
    })));
  }

  async summary(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, async (tx) => {
      const rows = await tx.$queryRaw<{ severity: AlertSeverity; n: number }[]>`
        SELECT severity, count(*)::int AS n FROM breach_alerts WHERE organization_id = ${orgId}::uuid AND status = 'OPEN' GROUP BY severity`;
      const by = Object.fromEntries(rows.map((r) => [r.severity, r.n])) as Partial<Record<AlertSeverity, number>>;
      return { open: rows.reduce((t, r) => t + r.n, 0), urgent: (by.CRITICAL ?? 0) + (by.HIGH ?? 0), bySeverity: by };
    });
  }

  private async openAlert(tx: TenantTx, orgId: string, id: string) {
    const [a] = await tx.$queryRaw<AlertRow[]>`SELECT * FROM breach_alerts WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    if (!a) throw new NotFoundError();
    if (a.status !== "OPEN") throw new AppError(409, "alert_reviewed", "Someone already reviewed this alert.");
    return a;
  }

  async dismiss(orgId: string, actor: Actor, id: string, note: string) {
    return this.tx(orgId, actor, async (tx) => {
      await this.openAlert(tx, orgId, id);
      await tx.$executeRaw`UPDATE breach_alerts SET status = 'DISMISSED', reviewed_by = ${actor.userId}::uuid, reviewed_at = now(), review_note = ${note.trim().slice(0, 2000)}
        WHERE id = ${id}::uuid`;
      await this.log(tx, orgId, actor, "alert_dismissed", id, { note: note.trim().slice(0, 300) });
      return { ok: true };
    });
  }

  /** Turns an alert into a breach (new, or added to an open one). Opening a breach starts its legal deadlines. */
  async escalate(orgId: string, actor: Actor, id: string, input: { breachId?: string | null; note?: string }) {
    const a = await this.tx(orgId, actor, (tx) => this.openAlert(tx, orgId, id));
    let incidentId = input.breachId ?? null;
    let reference: string | null = null;
    if (incidentId) {
      const rows = await this.tx(orgId, actor, (tx) => tx.$queryRaw<{ reference: string; stage: string }[]>`
        SELECT reference, stage FROM breach_incidents WHERE organization_id = ${orgId}::uuid AND id = ${incidentId}::uuid`);
      if (!rows[0]) throw new BadRequestError("That breach wasn't found.");
      if (["CLOSED", "NOT_REPORTABLE"].includes(rows[0].stage)) throw new BadRequestError("That breach is closed. Open a new one instead.");
      reference = rows[0].reference;
    } else {
      const host = typeof a.details.host === "string" ? a.details.host : typeof a.details.page === "string" ? (() => { try { return new URL(a.details.page as string).hostname; } catch { return null; } })() : null;
      const systems = [host ?? (a.source === "ACCOUNT" ? "ANTIMORA account" : a.source === "SECURITY_TOOL" ? String(a.details.sourceName ?? "Security tool") : a.source === "LEAK" ? String(a.details.domain ?? a.details.breach ?? "Leaked data") : "Website")];
      const created = await this.breaches.create(orgId, actor, {
        title: a.title.length >= 3 ? a.title : `${SOURCE_WORD[a.source]} alert`,
        description: `${a.summary}\n\nRaised automatically by ANTIMORA (Breach alerts, ${SOURCE_WORD[a.source]}) on ${a.first_seen.toISOString().slice(0, 16).replace("T", " ")} UTC and confirmed by a reviewer.${input.note?.trim() ? `\n\nReviewer's note: ${input.note.trim()}` : ""}`.slice(0, 10000),
        awareAt: new Date().toISOString(), systems,
        dataCategories: a.source === "WEBSITE" && (a.details.sensitive === true) && /SKIMMER|LOOKALIKE|FORM/.test(a.kind) ? ["Financial or payment data"] : [],
      });
      incidentId = created.id;
      reference = created.reference;
    }
    await this.tx(orgId, actor, async (tx) => {
      await this.openAlert(tx, orgId, id);
      await tx.$executeRaw`UPDATE breach_alerts SET status = 'ESCALATED', incident_id = ${incidentId}::uuid, reviewed_by = ${actor.userId}::uuid, reviewed_at = now(),
        review_note = ${input.note?.trim().slice(0, 2000) ?? null} WHERE id = ${id}::uuid`;
      if (!input.breachId) await tx.$executeRaw`UPDATE breach_incidents SET severity = ${a.severity} WHERE organization_id = ${orgId}::uuid AND id = ${incidentId}::uuid`;
      await tx.$executeRaw`INSERT INTO breach_events (organization_id, incident_id, action, detail, actor_user_id)
        VALUES (${orgId}::uuid, ${incidentId}::uuid, 'alert_linked', ${JSON.stringify({ alertId: id, title: a.title, source: a.source, severity: a.severity })}::jsonb, ${actor.userId}::uuid)`;
      await this.log(tx, orgId, actor, "alert_escalated", id, { incidentId, reference });
    });
    return { incidentId, reference };
  }

  // ------------------------------------------------------------------------------------ checks

  /** "Check now" from the app: at most once every two minutes per organization. */
  async runNow(orgId: string, actor: Actor, what: "website" | "account" | "leak" | "all") {
    await this.tx(orgId, actor, async (tx) => {
      const s = await this.row(tx, orgId);
      if (s.last_manual_run_at && Date.now() - s.last_manual_run_at.getTime() < 120_000) throw new AppError(429, "watch_too_soon", "A check ran less than two minutes ago. Try again shortly.");
      await tx.$executeRaw`UPDATE breach_watch_settings SET last_manual_run_at = now() WHERE organization_id = ${orgId}::uuid`;
    });
    const r = await this.runOrg(orgId, { force: what, pageLimit: 10 });
    await this.tx(orgId, actor, (tx) => this.log(tx, orgId, actor, "checked_now", null, { what, ...r }));
    return r;
  }

  /** One pass for one organization (the worker calls this every few minutes; each part runs only when due). */
  async runOrg(orgId: string, o: { force?: "website" | "account" | "leak" | "all"; pageLimit?: number; now?: Date } = {}) {
    const now = o.now ?? new Date();
    const s = await this.tx(orgId, SYSTEM, (tx) => this.row(tx, orgId));
    const due = (part: "website" | "account" | "leak", next: Date | null) => o.force === part || o.force === "all" || (!o.force && (!next || next <= now));
    const fresh: (NewAlert & { id: string })[] = [];
    const result = { pages: 0, pageErrors: 0, account: false, leaks: false, alerts: 0 };
    if (s.website_watch && due("website", s.next_website_at)) {
      const r = await this.checkWebsites(orgId, o.pageLimit ?? 15, now, s.website_interval_hours);
      fresh.push(...r.fresh); result.pages = r.pages; result.pageErrors = r.errors;
    }
    if (s.account_watch && (o.force === "account" || o.force === "all" || !o.force)) {
      fresh.push(...await this.checkAccount(orgId, s, now)); result.account = true;
    }
    if (s.leak_watch && due("leak", s.next_leak_at)) {
      fresh.push(...await this.checkLeaks(orgId, s, now)); result.leaks = true;
    }
    result.alerts = fresh.length;
    await this.notify(orgId, fresh);
    return result;
  }

  private async checkWebsites(orgId: string, limit: number, now: Date, hours: number) {
    const pages = await this.tx(orgId, SYSTEM, async (tx) => {
      await this.syncAutoPages(tx, orgId);
      await tx.$executeRaw`UPDATE breach_watch_settings SET next_website_at = ${new Date(now.getTime() + hours * 3_600_000)} WHERE organization_id = ${orgId}::uuid`;
      return tx.$queryRaw<{ id: string; url: string; label: string; sensitive: boolean; baseline_at: Date | null }[]>`
        SELECT id, url, label, sensitive, baseline_at FROM breach_watch_pages
        WHERE organization_id = ${orgId}::uuid AND NOT paused ORDER BY last_checked_at NULLS FIRST LIMIT ${limit}`;
    });
    const fresh: (NewAlert & { id: string })[] = [];
    let errors = 0;
    for (const p of pages) {
      let got: WatchedPage | null = null, error: string | null = null;
      try { got = await this.fetchPage(p.url); } catch (e) { error = (e instanceof Error ? e.message : "no answer").slice(0, 500); errors++; }
      await this.tx(orgId, SYSTEM, async (tx) => {
        if (!got) {
          await tx.$executeRaw`UPDATE breach_watch_pages SET last_checked_at = now(), last_status = 'error', last_error = ${error} WHERE id = ${p.id}::uuid`;
          return;
        }
        const facts = readPage(got.html, got.url);
        const known = p.baseline_at
          ? new Set((await tx.$queryRaw<{ k: string }[]>`SELECT kind || ':' || value AS k FROM breach_watch_baseline WHERE page_id = ${p.id}::uuid`).map((r) => r.k))
          : null;
        const alerts = pageAlerts(facts, known, { pageId: p.id, label: p.label, sensitive: p.sensitive });
        fresh.push(...await this.store(tx, orgId, alerts));
        for (const v of pageValues(facts)) {
          await tx.$executeRaw`INSERT INTO breach_watch_baseline (organization_id, page_id, kind, value) VALUES (${orgId}::uuid, ${p.id}::uuid, ${v.kind}, ${v.value})
            ON CONFLICT (page_id, kind, value) DO UPDATE SET last_seen = now()`;
        }
        await tx.$executeRaw`UPDATE breach_watch_pages SET last_checked_at = now(), last_status = ${p.baseline_at ? "ok" : "baseline"}, last_error = NULL,
          baseline_at = COALESCE(baseline_at, now()) WHERE id = ${p.id}::uuid`;
      });
    }
    return { fresh, pages: pages.length, errors };
  }

  private async checkAccount(orgId: string, s: SettingsRow, now: Date) {
    const since = new Date(Math.max(s.account_cursor?.getTime() ?? now.getTime() - 24 * 3_600_000, now.getTime() - 7 * 86_400_000));
    const windowStart = new Date(since.getTime() - 3_600_000);
    return this.tx(orgId, SYSTEM, async (tx) => {
      const raw = await tx.$queryRaw<{ user_id: string; type: string; created_at: Date }[]>`SELECT user_id, type, created_at FROM breach_watch_member_events(${orgId}::uuid, ${since})`;
      const names = new Map((await tx.$queryRaw<{ id: string; name: string }[]>`
        SELECT u.id, COALESCE(NULLIF(u.display_name, ''), u.email::text) AS name FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = ${orgId}::uuid`).map((r) => [r.id, r.name]));
      const events: MemberEvent[] = raw.map((e) => ({ userId: e.user_id, name: names.get(e.user_id) ?? "A team member", type: e.type, createdAt: e.created_at }));
      const burst = (pattern: string, threshold: number) => tx.$queryRaw<{ actor: string; hour: Date; count: number; actions: string[] }[]>`
        SELECT actor_user_id::text AS actor, date_trunc('hour', created_at) AS hour, count(*)::int AS count, array_agg(action) AS actions
        FROM audit_logs WHERE organization_id = ${orgId}::uuid AND actor_user_id IS NOT NULL AND created_at > ${windowStart}
          AND action ~* ${pattern} AND action NOT LIKE 'breach_watch.%'
        GROUP BY 1, 2 HAVING count(*) >= ${threshold}`;
      const toBurst = (r: { actor: string; hour: Date; count: number; actions: string[] }): ActorBurst =>
        ({ actorId: r.actor, name: names.get(r.actor) ?? "A team member", hour: r.hour, count: r.count, actions: r.actions });
      const exports = (await burst(EXPORT_ACTIONS, s.export_threshold)).map(toBurst);
      const deletions = (await burst(DELETE_ACTIONS, s.delete_threshold)).map(toBurst);
      const changes = (await tx.$queryRaw<{ id: string; action: string; actor: string | null; created_at: Date }[]>`
        SELECT id::text, action, actor_user_id::text AS actor, created_at FROM audit_logs
        WHERE organization_id = ${orgId}::uuid AND created_at > ${since} AND action = ANY(${Object.keys(CHANGE_WORD)}::text[]) ORDER BY created_at LIMIT 50`)
        .map((c) => ({ id: c.id, action: c.action, actorName: (c.actor && names.get(c.actor)) || "Someone", createdAt: c.created_at }));
      const alerts = accountAlerts({ events, exports, deletions, changes });
      const fresh = await this.store(tx, orgId, alerts);
      await tx.$executeRaw`UPDATE breach_watch_settings SET account_cursor = ${now} WHERE organization_id = ${orgId}::uuid`;
      return fresh;
    });
  }

  private async checkLeaks(orgId: string, s: SettingsRow, now: Date) {
    const domains = await this.tx(orgId, SYSTEM, async (tx) => [...new Set([...(await this.siteDomains(tx, orgId)), ...s.leak_domains])].slice(0, 20));
    const key = this.protector.open(s.hibp_key);
    const status: LeakStatus = { checkedAt: now.toISOString(), sites: {}, domainSearch: {}, emailOffset: s.leak_status.emailOffset ?? 0 };
    const alerts: NewAlert[] = [];
    for (const d of domains) {
      try {
        const r = await this.hibp(`/breaches?Domain=${encodeURIComponent(d)}`, null);
        if (r.status === 200 && Array.isArray(r.body)) { (r.body as HibpBreach[]).slice(0, 20).forEach((b) => alerts.push(siteLeakAlert(d, b))); status.sites![d] = "ok"; }
        else status.sites![d] = `HTTP ${r.status}`;
      } catch { status.sites![d] = "couldn't reach Have I Been Pwned"; }
      if (key) {
        try {
          const r = await this.hibp(`/breacheddomain/${encodeURIComponent(d)}`, key);
          if (r.status === 200 && r.body && typeof r.body === "object") {
            const counts = new Map<string, number>();
            for (const list of Object.values(r.body as Record<string, unknown>)) if (Array.isArray(list)) for (const b of list) if (typeof b === "string") counts.set(b, (counts.get(b) ?? 0) + 1);
            for (const [b, n] of counts) alerts.push(domainLeakAlert(d, b, n));
            status.domainSearch![d] = "ok";
          } else if (r.status === 404) status.domainSearch![d] = "ok";
          else status.domainSearch![d] = r.status === 401 ? "the API key was refused" : r.status === 403 ? "domain not verified with Have I Been Pwned" : `HTTP ${r.status}`;
        } catch { status.domainSearch![d] = "couldn't reach Have I Been Pwned"; }
      }
    }
    const emails = this.emails(s);
    if (emails.length && !key) status.emails = "add an API key to check email addresses";
    if (emails.length && key) {
      const start = (status.emailOffset ?? 0) % emails.length;
      const batch = [...emails.slice(start), ...emails.slice(0, start)].slice(0, 10);
      status.emails = "ok";
      let done = 0;
      for (const e of batch) {
        if (done) await new Promise((r) => setTimeout(r, this.opts.hibpPauseMs ?? 6_500));
        try {
          const r = await this.hibp(`/breachedaccount/${encodeURIComponent(e)}?truncateResponse=false`, key);
          if (r.status === 429) { status.emails = "Have I Been Pwned asked us to slow down; the rest are checked next time"; break; }
          if (r.status === 401) { status.emails = "the API key was refused"; break; }
          if (r.status === 200 && Array.isArray(r.body)) for (const b of (r.body as HibpBreach[]).slice(0, 30)) alerts.push(emailLeakAlert(maskAddress(e), shortHash(`${orgId}:${e}`), b));
          done++;
        } catch { status.emails = "couldn't reach Have I Been Pwned"; break; }
      }
      status.emailOffset = (start + done) % emails.length;
    }
    return this.tx(orgId, SYSTEM, async (tx) => {
      const fresh = await this.store(tx, orgId, alerts);
      await tx.$executeRaw`UPDATE breach_watch_settings SET leak_status = ${JSON.stringify(status)}::jsonb, next_leak_at = ${new Date(now.getTime() + 24 * 3_600_000)}
        WHERE organization_id = ${orgId}::uuid`;
      return fresh;
    });
  }

  // ------------------------------------------------------------------------------------ email

  /** One email per check to everyone who can manage breaches, listing the new alerts (as the settings say). */
  private async notify(orgId: string, fresh: (NewAlert & { id: string })[]) {
    if (!fresh.length) return;
    const ctx = await this.tx(orgId, SYSTEM, async (tx) => {
      const s = await this.row(tx, orgId);
      const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
      const managers = await tx.$queryRaw<{ email: string; name: string }[]>`
        SELECT DISTINCT u.email::text AS email, u.display_name AS name
        FROM memberships m JOIN users u ON u.id = m.user_id
        JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
        WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage' LIMIT 25`;
      return { mode: s.email_alerts, org: org?.name ?? "your organization", managers };
    });
    const send = fresh.filter((a) => ctx.mode === "ALL" || (ctx.mode === "HIGH" && SEVERITY_RANK[a.severity] >= 3));
    if (!send.length || !ctx.managers.length) return;
    const link = this.opts.publicWebUrl ? `${this.opts.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/breach-alerts` : "";
    const top = [...send].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    const subject = `${top.length === 1 ? "Breach alert" : `${top.length} breach alerts`}: ${top[0]!.title}`.slice(0, 300);
    const body = [
      `ANTIMORA found ${top.length === 1 ? "a warning sign" : `${top.length} warning signs`} of a possible personal data breach at ${ctx.org}.`, "",
      ...top.slice(0, 10).flatMap((a) => [`${a.severity}: ${a.title}`, a.summary, ""]),
      top.length > 10 ? `And ${top.length - 10} more.` : "",
      "Review each alert and either open it as a breach (this starts the 72-hour Data Protection Board deadline) or dismiss it.",
      link ? `Review the alerts: ${link}` : "",
    ].filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
    let sent = 0;
    for (const m of ctx.managers) {
      try { await this.email.send({ template: "breach_notice", to: m.email, data: { name: m.name, orgName: ctx.org, subject, body } }); sent++; } catch { /* the others still get it */ }
    }
    if (sent) await this.tx(orgId, SYSTEM, (tx) => tx.$executeRaw`UPDATE breach_alerts SET emailed_at = now() WHERE organization_id = ${orgId}::uuid AND id = ANY(${send.map((a) => a.id)}::uuid[])`);
  }
}
