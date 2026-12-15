import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import type { AuditService } from "../audit/audit.service.js";
import type { ConsentService } from "../consent/index.js";
import { categoryPurposeMap } from "../consent/loader.routes.js";
import { buildPolicy } from "./cookie-policy-text.js";
import { cookieHealth, MAX_LIFETIME_DAYS, suggestNote } from "./cookie-sense.js";
import { cookieDbVendors, lookupCookieDatabase, searchCookieDatabase, COOKIE_DB_SIZE, COOKIE_DB_SNAPSHOT } from "./cookie-database.js";

export interface GovActor { userId: string; requestId?: string | null }
type Cookie = { name: string; domain: string; path: string; category: string; provider: string | null; purpose: string; duration: string | null };
const OPTIONAL = ["FUNCTIONAL", "ANALYTICS", "ADVERTISING"] as const;
const keyOf = (c: Cookie) => `${c.name}\u0000${c.domain}\u0000${c.path}`;

/**
 * Cookie governance:
 *  - policy versions: the website's cookie list published as numbered, dated versions; publishing can ask
 *    visitors again (re-consent) for categories that gained cookies, through a new version of the mapped purpose;
 *  - review before changes: with review on, manual classification changes wait for a second person;
 *  - vendor directory: the Open Cookie Database, with the companies already seen on your websites.
 */
export class CookieGovernanceService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly consent: ConsentService) {}

  private tx<T>(orgId: string, userId: string | null, fn: (tx: TenantTx) => Promise<T>) {
    return withTenant(this.db, { organizationId: orgId, userId }, fn);
  }
  private log(tx: TenantTx, orgId: string, a: GovActor, action: string, resourceId: string, metadata: Record<string, unknown>) {
    return this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: "user", action, resourceType: "cookie_policy",
      resourceId, requestId: a.requestId ?? null, sourceIp: null, metadata });
  }

  // ------------------------------------------------------------------ policy versions
  private async current(tx: TenantTx, orgId: string, websiteId: string): Promise<Cookie[]> {
    const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM websites WHERE organization_id = ${orgId}::uuid AND id = ${websiteId}::uuid`;
    if (!w) throw new NotFoundError("Website not found.");
    return tx.$queryRaw<Cookie[]>`
      SELECT cookie_name AS name, domain, cookie_path AS path, category::text AS category, provider, purpose, duration
      FROM cookie_inventory WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL
      ORDER BY category, cookie_name LIMIT 2000`;
  }
  private async latest(tx: TenantTx, orgId: string, websiteId: string) {
    const [v] = await tx.$queryRaw<{ version: number; cookies: Cookie[]; published_at: Date }[]>`
      SELECT version, cookies, published_at FROM cookie_policy_versions
      WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid ORDER BY version DESC LIMIT 1`;
    return v ?? null;
  }
  private diff(before: Cookie[], now: Cookie[]) {
    const old = new Map(before.map((c) => [keyOf(c), c]));
    const cur = new Map(now.map((c) => [keyOf(c), c]));
    const added = now.filter((c) => !old.has(keyOf(c)));
    const removed = before.filter((c) => !cur.has(keyOf(c)));
    const changed = now.filter((c) => { const o = old.get(keyOf(c)); return o && (o.category !== c.category || (o.provider ?? "") !== (c.provider ?? "") || o.purpose !== c.purpose); })
      .map((c) => ({ ...c, previousCategory: old.get(keyOf(c))!.category }));
    const had = new Set(before.map((c) => c.category));
    const newCategories = OPTIONAL.filter((cat) => !had.has(cat) && now.some((c) => c.category === cat));
    // Visitors should be asked again where a category gained cookies (new or moved in), since they agreed to less.
    const grown = OPTIONAL.filter((cat) => added.some((c) => c.category === cat) || changed.some((c) => c.category === cat && c.previousCategory !== cat));
    return { added, removed, changed, newCategories, suggestReconsent: grown, unclassified: now.filter((c) => c.category === "UNCLASSIFIED").length };
  }

  policy(orgId: string, a: GovActor, websiteId: string) {
    return this.tx(orgId, a.userId, async (tx) => {
      const now = await this.current(tx, orgId, websiteId);
      const last = await this.latest(tx, orgId, websiteId);
      const versions = await tx.$queryRaw<{ version: number; publishedAt: Date; publishedBy: string | null; note: string; count: number; changes: Record<string, unknown>; reconsent: string[] }[]>`
        SELECT v.version, v.published_at AS "publishedAt", u.display_name AS "publishedBy", v.note, jsonb_array_length(v.cookies) AS count,
               jsonb_build_object('added', jsonb_array_length(v.changes->'added'), 'removed', jsonb_array_length(v.changes->'removed'),
                                  'changed', jsonb_array_length(v.changes->'changed')) AS changes, v.reconsent
        FROM cookie_policy_versions v LEFT JOIN users u ON u.id = v.published_by
        WHERE v.organization_id = ${orgId}::uuid AND v.website_id = ${websiteId}::uuid ORDER BY v.version DESC LIMIT 100`;
      const pending = this.diff(last?.cookies ?? [], now);
      return {
        suggestedNote: suggestNote(pending),
        current: { version: last?.version ?? 0, publishedAt: last?.published_at ?? null, count: last?.cookies.length ?? 0 },
        pending: { ...pending, hasChanges: !last || pending.added.length + pending.removed.length + pending.changed.length > 0 },
        versions,
      };
    });
  }

  /** The readable cookie policy for a website: from the published version if there is one, otherwise from the current list (a draft). */
  policyText(orgId: string, a: GovActor, websiteId: string) {
    return this.tx(orgId, a.userId, async (tx) => {
      const last = await this.latest(tx, orgId, websiteId);
      const cookies = last?.cookies ?? await this.current(tx, orgId, websiteId);
      const [names] = await tx.$queryRaw<{ site: string; org: string }[]>`SELECT w.name AS site, o.name AS org FROM websites w JOIN organizations o ON o.id = w.organization_id WHERE w.id = ${websiteId}::uuid AND w.organization_id = ${orgId}::uuid`;
      if (!names) throw new NotFoundError("Website not found.");
      const trackers = await tx.$queryRaw<{ kind: string; name: string; host: string; vendor: string | null; category: string }[]>`
        SELECT kind, name, host, vendor, category::text AS category FROM tracker_inventory
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL ORDER BY category, vendor, name LIMIT 200`;
      const date = (last?.published_at ?? new Date()).toISOString().slice(0, 10);
      const text = buildPolicy({ siteName: names.site, orgName: names.org, version: last?.version ?? null, date, cookies, trackers });
      return { ...text, version: last?.version ?? null, draft: !last, cookieCount: cookies.length };
    });
  }

  /** One score and a short checklist for a website's cookies: what is wrong, how serious, and what to do about it. */
  health(orgId: string, a: GovActor, websiteId: string) {
    return this.tx(orgId, a.userId, async (tx) => {
      const now = await this.current(tx, orgId, websiteId);
      const last = await this.latest(tx, orgId, websiteId);
      const [c] = await tx.$queryRaw<{ total: number; violations: number; review: number; unclassified: number; suggestions: number; long: number; insecure: number; stale: number; pending: number }[]>`
        SELECT count(*)::int AS total,
          count(*) FILTER (WHERE set_before_consent AND category IN ('ANALYTICS','ADVERTISING'))::int AS violations,
          count(*) FILTER (WHERE set_before_consent AND category IN ('FUNCTIONAL','UNCLASSIFIED'))::int AS review,
          count(*) FILTER (WHERE category = 'UNCLASSIFIED')::int AS unclassified,
          count(*) FILTER (WHERE category = 'UNCLASSIFIED' AND suggested_category IS NOT NULL)::int AS suggestions,
          count(*) FILTER (WHERE lifetime_days > ${MAX_LIFETIME_DAYS})::int AS long,
          count(*) FILTER (WHERE (is_first_party AND NOT secure) OR (lower(coalesce(same_site, '')) = 'none' AND NOT secure))::int AS insecure,
          count(*) FILTER (WHERE missed_scans >= 3)::int AS stale,
          (SELECT count(*)::int FROM cookie_change_requests r JOIN cookie_inventory i ON i.id = r.cookie_id
            WHERE r.organization_id = ${orgId}::uuid AND i.website_id = ${websiteId}::uuid AND r.status = 'PENDING') AS pending
        FROM cookie_inventory WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL`;
      const [scan] = await tx.$queryRaw<{ days: number | null }[]>`
        SELECT floor(extract(epoch FROM now() - max(completed_at)) / 86400)::int AS days FROM cookie_scans
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND status = 'COMPLETED'`;
      const [sched] = await tx.$queryRaw<{ enabled: boolean }[]>`SELECT enabled FROM cookie_scan_schedules WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`;
      const [tr] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM tracker_inventory WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL AND set_before_consent AND category IN ('ANALYTICS','ADVERTISING')`;
      const [wd] = await tx.$queryRaw<{ result: "WITHDRAWN_OK" | "FAILED" | "NO_CONTROL" | null; detail: { cookies?: unknown[]; trackers?: unknown[] } }[]>`
        SELECT withdrawal_result AS result, withdrawal_detail AS detail FROM cookie_scans
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND status = 'COMPLETED' AND withdrawal_result IS NOT NULL ORDER BY started_at DESC LIMIT 1`;
      const d = this.diff(last?.cookies ?? [], now);
      const h = cookieHealth({
        trackersBeforeConsent: tr?.n ?? 0, withdrawal: wd?.result ?? null, withdrawalRemaining: (wd?.detail?.cookies?.length ?? 0) + (wd?.detail?.trackers?.length ?? 0),
        total: c!.total, violations: c!.violations, review: c!.review, unclassified: c!.unclassified, suggestions: c!.suggestions,
        longLived: c!.long, insecure: c!.insecure, stale: c!.stale, daysSinceScan: scan?.days ?? null, scheduleOn: !!sched?.enabled,
        drift: { added: d.added.length, removed: d.removed.length, changed: d.changed.length, published: !!last }, pendingReviews: c!.pending,
      });
      const ready = c!.total > 0 && c!.unclassified === 0 && c!.pending === 0 && (!last || d.added.length + d.removed.length + d.changed.length > 0);
      return { ...h, counts: { total: c!.total, unclassified: c!.unclassified, suggestions: c!.suggestions, stale: c!.stale }, readyToPublish: ready };
    });
  }

  version(orgId: string, a: GovActor, websiteId: string, version: number) {
    return this.tx(orgId, a.userId, async (tx) => {
      const [v] = await tx.$queryRaw<{ version: number; publishedAt: Date; note: string; cookies: Cookie[]; changes: unknown; reconsent: string[] }[]>`
        SELECT version, published_at AS "publishedAt", note, cookies, changes, reconsent FROM cookie_policy_versions
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND version = ${version}`;
      if (!v) throw new NotFoundError("Policy version not found.");
      return v;
    });
  }

  /** Publishes the current cookie list as the next version; asks visitors again for the categories given. */
  async publish(orgId: string, a: GovActor, websiteId: string, input: { note?: string; reconsent: string[] }) {
    const result = await this.tx(orgId, a.userId, async (tx) => {
      const now = await this.current(tx, orgId, websiteId);
      if (!now.length) throw new BadRequestError("No cookies yet: run a cookie scan first.");
      if (now.some((c) => c.category === "UNCLASSIFIED")) throw new ConflictError("Classify every cookie before publishing the policy (some are still unclassified).");
      const [pending] = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM cookie_change_requests r JOIN cookie_inventory c ON c.id = r.cookie_id
        WHERE r.organization_id = ${orgId}::uuid AND c.website_id = ${websiteId}::uuid AND r.status = 'PENDING'`;
      if (pending!.n) throw new ConflictError(`${pending!.n} classification change(s) are waiting for review. Approve or reject them first.`);
      const last = await this.latest(tx, orgId, websiteId);
      const changes = this.diff(last?.cookies ?? [], now);
      if (last && !changes.added.length && !changes.removed.length && !changes.changed.length) throw new ConflictError("Nothing changed since the last published version.");
      const version = (last?.version ?? 0) + 1;
      const reconsent = [...new Set(input.reconsent)].filter((c) => (OPTIONAL as readonly string[]).includes(c));
      await tx.$executeRaw`
        INSERT INTO cookie_policy_versions (organization_id, website_id, version, published_by, note, cookies, changes, reconsent)
        VALUES (${orgId}::uuid, ${websiteId}::uuid, ${version}, ${a.userId}::uuid, ${(input.note ?? "").slice(0, 2000)}, ${JSON.stringify(now)}::jsonb,
                ${JSON.stringify({ added: changes.added, removed: changes.removed, changed: changes.changed })}::jsonb, ${reconsent})`;
      await this.log(tx, orgId, a, "cookie_policy.published", websiteId, { version, added: changes.added.length, removed: changes.removed.length, changed: changes.changed.length, reconsent });
      const [site] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM websites WHERE id = ${websiteId}::uuid`;
      return { version, reconsent, siteName: site?.name ?? "website" };
    });
    // Re-consent: a new version of each mapped purpose makes the SDK ask visitors who chose before.
    const asked: { category: string; purpose: string; version: number }[] = [];
    const failed: { category: string; purpose: string; reason: string }[] = [];
    if (result.reconsent.length) {
      const cfg = await this.consent.publicConfig(orgId, websiteId);
      const map = categoryPurposeMap(cfg.purposes) as Record<string, string | undefined>;
      const date = new Date().toISOString().slice(0, 10);
      for (const cat of result.reconsent) {
        const key = map[cat];
        const p = key ? cfg.purposes.find((x) => x.key === key) : undefined;
        if (!p) continue;
        const base = String(p.text ?? "").replace(/\n\n\[Cookie list updated [^\]]*\]$/, "");
        const text = `${base}\n\n[Cookie list updated ${date}: ${result.siteName}, cookie policy version ${result.version}]`;
        try {
          const r = await this.consent.publishVersion(orgId, { userId: a.userId, requestId: a.requestId ?? null, ip: null }, key!, { text, noticeUrl: p.noticeUrl ?? null });
          asked.push({ category: cat, purpose: key!, version: r.version });
        } catch (err) {
          failed.push({ category: cat, purpose: key!, reason: err instanceof Error ? err.message : "failed" });
        }
      }
    }
    return { version: result.version, reconsent: asked, reconsentFailed: failed };
  }

  async exportCsv(orgId: string, a: GovActor, websiteId: string, version: number) {
    const v = await this.version(orgId, a, websiteId, version);
    const cell = (x: unknown) => { let s = x == null ? "" : String(x); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
    const lines = [["name", "domain", "path", "category", "provider", "purpose", "duration"].map(cell).join(",")];
    for (const c of v.cookies) lines.push([c.name, c.domain, c.path, c.category, c.provider, c.purpose, c.duration].map(cell).join(","));
    return lines.join("\r\n") + "\r\n";
  }

  // ------------------------------------------------------------------ review before changes
  async reviewSetting(orgId: string, a: GovActor) {
    return this.tx(orgId, a.userId, async (tx) => {
      const [s] = await tx.$queryRaw<{ require_review: boolean }[]>`SELECT require_review FROM cookie_review_settings WHERE organization_id = ${orgId}::uuid`;
      return { requireReview: s?.require_review ?? false };
    });
  }
  async setReviewSetting(orgId: string, a: GovActor, requireReview: boolean) {
    return this.tx(orgId, a.userId, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO cookie_review_settings (organization_id, require_review, updated_by) VALUES (${orgId}::uuid, ${requireReview}, ${a.userId}::uuid)
        ON CONFLICT (organization_id) DO UPDATE SET require_review = EXCLUDED.require_review, updated_at = now(), updated_by = EXCLUDED.updated_by`;
      await this.log(tx, orgId, a, "cookie_review.setting_changed", orgId, { requireReview });
      return { requireReview };
    });
  }

  listRequests(orgId: string, a: GovActor, status: string) {
    return this.tx(orgId, a.userId, (tx) => tx.$queryRaw`
      SELECT r.id, r.status, r.change, r.previous, r.requested_at AS "requestedAt", r.decided_at AS "decidedAt", r.decision_note AS "note",
             c.cookie_name AS "cookieName", c.domain, w.name AS "websiteName", ru.display_name AS "requestedBy", du.display_name AS "decidedBy",
             (r.requested_by = ${a.userId}::uuid) AS "mine"
      FROM cookie_change_requests r JOIN cookie_inventory c ON c.id = r.cookie_id JOIN websites w ON w.id = c.website_id
      LEFT JOIN users ru ON ru.id = r.requested_by LEFT JOIN users du ON du.id = r.decided_by
      WHERE r.organization_id = ${orgId}::uuid AND (${status} = 'ALL' OR r.status = ${status})
      ORDER BY r.requested_at DESC LIMIT 200`);
  }

  /** Approves (applies) or rejects a pending change. The person who asked can't approve their own change. */
  decide(orgId: string, a: GovActor, requestId: string, approve: boolean, note: string) {
    return this.tx(orgId, a.userId, async (tx) => {
      const [r] = await tx.$queryRaw<{ id: string; cookie_id: string; requested_by: string; status: string; change: { category?: string; purpose?: string; provider?: string | null } }[]>`
        SELECT id, cookie_id, requested_by, status, change FROM cookie_change_requests WHERE organization_id = ${orgId}::uuid AND id = ${requestId}::uuid FOR UPDATE`;
      if (!r) throw new NotFoundError("Change request not found.");
      if (r.status !== "PENDING") throw new ConflictError("This change was already decided.");
      if (approve && r.requested_by === a.userId) throw new ForbiddenError("Someone else must approve a change you asked for.");
      if (approve) {
        const c = r.change;
        await tx.$executeRaw`
          UPDATE cookie_inventory SET category = COALESCE(${c.category ?? null}::cookie_category, category), purpose = COALESCE(${c.purpose ?? null}, purpose),
                 provider = CASE WHEN ${c.provider === undefined} THEN provider ELSE ${c.provider ?? null} END, classification_source = 'manual'
          WHERE organization_id = ${orgId}::uuid AND id = ${r.cookie_id}::uuid`;
      }
      await tx.$executeRaw`UPDATE cookie_change_requests SET status = ${approve ? "APPROVED" : "REJECTED"}, decided_by = ${a.userId}::uuid, decided_at = now(),
        decision_note = ${note.slice(0, 1000)} WHERE id = ${r.id}::uuid`;
      await this.log(tx, orgId, a, approve ? "cookie_review.approved" : "cookie_review.rejected", r.cookie_id, { requestId: r.id, change: r.change });
      return { status: approve ? "APPROVED" : "REJECTED" };
    });
  }

  // ------------------------------------------------------------------ vendor directory
  vendors(orgId: string, a: GovActor, q: { search?: string | undefined; category?: string | undefined; seenOnly?: boolean | undefined }) {
    return this.tx(orgId, a.userId, async (tx) => {
      const mine = await tx.$queryRaw<{ name: string; domain: string; website: string }[]>`
        SELECT c.cookie_name AS name, c.domain, w.name AS website FROM cookie_inventory c JOIN websites w ON w.id = c.website_id
        WHERE c.organization_id = ${orgId}::uuid AND c.archived_at IS NULL LIMIT 5000`;
      const seen = new Map<string, { cookies: Set<string>; websites: Set<string> }>();
      for (const c of mine) {
        const m = lookupCookieDatabase(c.name, c.domain);
        if (!m) continue;
        const s = seen.get(m.provider) ?? { cookies: new Set(), websites: new Set() };
        s.cookies.add(c.name); s.websites.add(c.website); seen.set(m.provider, s);
      }
      const term = (q.search ?? "").trim().toLowerCase();
      const list = cookieDbVendors()
        .filter((v) => !term || v.name.toLowerCase().includes(term) || v.controller.toLowerCase().includes(term))
        .filter((v) => !q.category || (v.categories as Record<string, number>)[q.category]! > 0)
        .map((v) => ({ ...v, seenOn: seen.has(v.name) ? { cookies: [...seen.get(v.name)!.cookies].slice(0, 20), websites: [...seen.get(v.name)!.websites] } : null }))
        .filter((v) => !q.seenOnly || v.seenOn)
        .sort((x, y) => Number(!!y.seenOn) - Number(!!x.seenOn) || y.cookies - x.cookies);
      return { snapshot: COOKIE_DB_SNAPSHOT, knownCookies: COOKIE_DB_SIZE, total: list.length, vendors: list.slice(0, 200),
               cookies: term.length >= 2 ? searchCookieDatabase(term, 50) : [] };
    });
  }
}
