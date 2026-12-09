import { withTenant, type Db } from "../../database/index.js";
import { NotFoundError } from "../../common/errors.js";
import { humanDate } from "../../common/dates.js";

/**
 * Dashboard analytics: one report that pulls together banner interactions, consent decisions, cookies,
 * privacy requests, compliance and breaches for a period, with the previous period for comparison.
 * Every section is computed only when the caller holds the permission for it.
 *
 * Overview: what needs attention today, each website's status and how far setup has got.
 */
export const PERIODS = [7, 30, 90, 365] as const;
export type Period = (typeof PERIODS)[number];
export type Bucket = "day" | "week" | "month";
export const bucketFor = (days: number): Bucket => (days <= 31 ? "day" : days <= 120 ? "week" : "month");

export interface Access {
  consent: boolean; website: boolean; requests: boolean; compliance: boolean; members: boolean;
}
export interface Actor { userId: string }
export interface PostureLike {
  evaluate(orgId: string, userId: string, websiteId?: string | null): Promise<{ score: number | null; counts: Record<string, number>; checks: { code: string; area: string; title: string; status: string; summary: string; fix: string; scope?: string }[] }>;
}

const DAY = 86_400_000;
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
const num = (v: unknown) => Number(v ?? 0);

type Tx = Parameters<Parameters<typeof withTenant>[2]>[0];

export class AnalyticsService {
  constructor(private readonly db: Db, private readonly posture: PostureLike | null) {}

  private tx<T>(orgId: string, a: Actor, fn: (tx: Tx) => Promise<T>) {
    return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn);
  }

  // ============================================================================================ report
  async report(orgId: string, a: Actor, access: Access, days: Period, websiteId: string | null) {
    const bucket = bucketFor(days);
    const now = new Date();
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY); // exclusive, tomorrow 00:00 UTC
    const from = new Date(end.getTime() - days * DAY);
    const prevFrom = new Date(from.getTime() - days * DAY);
    const range = { from: from.toISOString(), to: new Date(end.getTime() - 1).toISOString(), previousFrom: prevFrom.toISOString() };

    const data = await this.tx(orgId, a, async (tx) => {
      const websites = await tx.$queryRaw<{ id: string; name: string; status: string }[]>`
        SELECT id, name, status::text AS status FROM websites WHERE organization_id = ${orgId}::uuid ORDER BY name`;
      if (websiteId && !websites.some((w) => w.id === websiteId)) throw new NotFoundError("Website not found.");
      const site = websiteId; // null = all websites
      // The buckets of the period, so empty days/weeks/months still appear on the charts.
      const buckets = (await tx.$queryRawUnsafe<{ b: string }[]>(
        `SELECT to_char(g, 'YYYY-MM-DD') AS b FROM generate_series(date_trunc('${bucket}', $1::timestamptz AT TIME ZONE 'UTC'),
                 $2::timestamptz AT TIME ZONE 'UTC' - interval '1 second', interval '1 ${bucket}') g`, from.toISOString(), end.toISOString())).map((r) => r.b);
      const B = (col: string) => `to_char(date_trunc('${bucket}', ${col}), 'YYYY-MM-DD')`;

      const out: Record<string, unknown> = { websites: websites.map((w) => ({ id: w.id, name: w.name, active: w.status === "active" })), buckets, bucket };

      // ------------------------------------------------------------------------------------ one website's profile
      if (site && access.website) {
        const w = websites.find((x) => x.id === site)!;
        const origins = await tx.$queryRaw<{ origin: string }[]>`
          SELECT origin FROM website_origins WHERE organization_id = ${orgId}::uuid AND website_id = ${site}::uuid ORDER BY created_at`;
        const [inst] = await tx.$queryRaw<{ last_seen_at: Date | null; last_seen_origin: string | null; origin_allowed: boolean | null; late_trackers: number | null; first_seen_at: Date | null }[]>`
          SELECT last_seen_at, last_seen_origin, origin_allowed, late_trackers::int AS late_trackers, first_seen_at
          FROM website_install_status WHERE organization_id = ${orgId}::uuid AND website_id = ${site}::uuid`;
        const [scan] = await tx.$queryRaw<{ started_at: Date; status: string; scan_mode: string; cookie_count: number | null }[]>`
          SELECT started_at, status::text AS status, scan_mode, cookie_count FROM cookie_scans
          WHERE organization_id = ${orgId}::uuid AND website_id = ${site}::uuid ORDER BY started_at DESC LIMIT 1`;
        const [ban] = await tx.$queryRaw<{ version: number | null; published_at: Date | null; has_published: boolean }[]>`
          SELECT version, published_at, (published IS NOT NULL) AS has_published FROM website_banner_settings
          WHERE organization_id = ${orgId}::uuid AND website_id = ${site}::uuid`;
        const [pol] = await tx.$queryRaw<{ version: number; published_at: Date }[]>`
          SELECT version, published_at FROM cookie_policy_versions
          WHERE organization_id = ${orgId}::uuid AND website_id = ${site}::uuid ORDER BY version DESC LIMIT 1`;
        out.site = {
          id: w.id, name: w.name, active: w.status === "active", origins: origins.map((o) => o.origin),
          install: inst?.last_seen_at
            ? { lastSeenAt: inst.last_seen_at, lastSeenOrigin: inst.last_seen_origin, originAllowed: inst.origin_allowed !== false,
                lateTrackers: num(inst.late_trackers), firstSeenAt: inst.first_seen_at }
            : null,
          lastScan: scan ? { at: scan.started_at, status: scan.status, mode: scan.scan_mode, cookies: scan.cookie_count } : null,
          banner: ban?.has_published ? { published: true, version: ban.version, publishedAt: ban.published_at } : { published: false, version: null, publishedAt: null },
          cookiePolicy: pol ? { version: num(pol.version), publishedAt: pol.published_at } : null,
        };
      }

      // ------------------------------------------------------------------------------------ banner
      if (access.consent || access.website) {
        type R = { k: string; event: string; n: number };
        const q = (dim: string, f: string, t: string) => tx.$queryRawUnsafe<R[]>(
          `SELECT ${dim} AS k, event, sum(count)::int AS n FROM banner_event_counts
            WHERE organization_id = $1::uuid AND ($2::uuid IS NULL OR website_id = $2::uuid) AND day >= $3::date AND day < $4::date
            GROUP BY 1, 2`, orgId, site, f.slice(0, 10), t.slice(0, 10));
        // One query at a time: a transaction runs its statements one after another anyway.
        const cur = await q("'all'", from.toISOString(), end.toISOString());
        const prev = await q("'all'", prevFrom.toISOString(), from.toISOString());
        const series = await q(B("day::timestamp"), from.toISOString(), end.toISOString());
        const region = await q("region", from.toISOString(), end.toISOString());
        const perSite = await q("website_id::text", from.toISOString(), end.toISOString());
        const mode = await q("mode", from.toISOString(), end.toISOString());
        const pivot = (rows: R[]) => {
          const m = new Map<string, Record<string, number>>();
          for (const r of rows) { const o = m.get(r.k) ?? {}; o[r.event] = (o[r.event] ?? 0) + num(r.n); m.set(r.k, o); }
          return m;
        };
        const sum = (c: Record<string, number> = {}) => {
          const views = c.view ?? 0, accept = c.accept ?? 0, reject = c.reject ?? 0, custom = c.custom ?? 0, other = (c.optout ?? 0) + (c.ok ?? 0);
          const decided = accept + reject + custom + other;
          return {
            views, accept, reject, custom, other, decided, ignored: Math.max(0, views - decided), prefs: c.prefs ?? 0,
            acceptRate: pct(accept, views), rejectRate: pct(reject, views), customRate: pct(custom, views), interactionRate: pct(decided, views),
          };
        };
        const s = pivot(series);
        const names = new Map(websites.map((w) => [w.id, w.name]));
        out.banner = {
          current: sum(pivot(cur).get("all")), previous: sum(pivot(prev).get("all")),
          series: buckets.map((b) => { const x = sum(s.get(b)); return { b, views: x.views, accept: x.accept, reject: x.reject, custom: x.custom, acceptRate: x.acceptRate }; }),
          byRegion: [...pivot(region)].map(([k, c]) => ({ key: k, ...sum(c) })).sort((x, y) => y.views - x.views),
          byWebsite: [...pivot(perSite)].map(([k, c]) => ({ key: k, name: names.get(k) ?? "Removed website", ...sum(c) })).sort((x, y) => y.views - x.views),
          byMode: [...pivot(mode)].map(([k, c]) => ({ key: k, ...sum(c) })).sort((x, y) => y.views - x.views),
        };
      }

      // ------------------------------------------------------------------------------------ consent decisions
      if (access.consent) {
        type T = { total: number; grants: number; denies: number; withdrawals: number; people: number };
        const totals = (f: Date, t: Date) => tx.$queryRaw<T[]>`
          SELECT count(*)::int AS total, count(*) FILTER (WHERE action = 'grant')::int AS grants,
                 count(*) FILTER (WHERE action = 'deny')::int AS denies, count(*) FILTER (WHERE action = 'withdraw')::int AS withdrawals,
                 count(DISTINCT data_subject_id)::int AS people
          FROM consent_events WHERE organization_id = ${orgId}::uuid AND (${site}::uuid IS NULL OR website_id = ${site}::uuid)
            AND occurred_at >= ${f} AND occurred_at < ${t}`;
        const [cur] = await totals(from, end);
        const [prev] = await totals(prevFrom, from);
        const series = await tx.$queryRawUnsafe<{ b: string; grants: number; denies: number; withdrawals: number }[]>(
          `SELECT ${B("occurred_at AT TIME ZONE 'UTC'")} AS b, count(*) FILTER (WHERE action = 'grant')::int AS grants,
                  count(*) FILTER (WHERE action = 'deny')::int AS denies, count(*) FILTER (WHERE action = 'withdraw')::int AS withdrawals
           FROM consent_events WHERE organization_id = $1::uuid AND ($2::uuid IS NULL OR website_id = $2::uuid) AND occurred_at >= $3::timestamptz AND occurred_at < $4::timestamptz
           GROUP BY 1`, orgId, site, from.toISOString(), end.toISOString());
        const byPurpose = await tx.$queryRaw<{ key: string; name: string; essential: boolean; grants: number; denies: number; withdrawals: number }[]>`
          SELECT p.key, p.name, p.is_essential AS essential,
                 count(e.id) FILTER (WHERE e.action = 'grant')::int AS grants, count(e.id) FILTER (WHERE e.action = 'deny')::int AS denies,
                 count(e.id) FILTER (WHERE e.action = 'withdraw')::int AS withdrawals
          FROM consent_purposes p
          LEFT JOIN consent_events e ON e.organization_id = p.organization_id AND e.purpose_id = p.id
            AND (${site}::uuid IS NULL OR e.website_id = ${site}::uuid) AND e.occurred_at >= ${from} AND e.occurred_at < ${end}
          WHERE p.organization_id = ${orgId}::uuid AND p.status = 'active'
          GROUP BY p.id, p.key, p.name, p.is_essential ORDER BY p.is_essential, p.name`;
        const byMethod = await tx.$queryRaw<{ key: string; n: number }[]>`
          SELECT method::text AS key, count(*)::int AS n FROM consent_events
          WHERE organization_id = ${orgId}::uuid AND (${site}::uuid IS NULL OR website_id = ${site}::uuid) AND occurred_at >= ${from} AND occurred_at < ${end}
          GROUP BY 1 ORDER BY 2 DESC`;
        const sm = new Map(series.map((r) => [r.b, r]));
        out.consent = {
          current: cur, previous: prev,
          series: buckets.map((b) => ({ b, grants: num(sm.get(b)?.grants), denies: num(sm.get(b)?.denies), withdrawals: num(sm.get(b)?.withdrawals) })),
          byPurpose: byPurpose.map((p) => ({ ...p, optInRate: pct(p.grants, p.grants + p.denies + p.withdrawals) })),
          byMethod,
        };
      }

      // ------------------------------------------------------------------------------------ cookies
      if (access.website) {
        const cats = await tx.$queryRaw<{ category: string; n: number; early: number }[]>`
          SELECT category::text AS category, count(*)::int AS n,
                 count(*) FILTER (WHERE set_before_consent AND category IN ('ANALYTICS', 'ADVERTISING'))::int AS early
          FROM cookie_inventory WHERE organization_id = ${orgId}::uuid AND (${site}::uuid IS NULL OR website_id = ${site}::uuid) AND archived_at IS NULL
          GROUP BY 1`;
        const [scans] = await tx.$queryRaw<{ completed: number; failed: number }[]>`
          SELECT count(*) FILTER (WHERE status = 'COMPLETED')::int AS completed, count(*) FILTER (WHERE status = 'FAILED')::int AS failed
          FROM cookie_scans WHERE organization_id = ${orgId}::uuid AND (${site}::uuid IS NULL OR website_id = ${site}::uuid) AND started_at >= ${from} AND started_at < ${end}`;
        const [added] = await tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM cookie_inventory WHERE organization_id = ${orgId}::uuid AND (${site}::uuid IS NULL OR website_id = ${site}::uuid)
            AND archived_at IS NULL AND first_detected_at >= ${from}`;
        const order = ["NECESSARY", "FUNCTIONAL", "ANALYTICS", "ADVERTISING", "UNCLASSIFIED"];
        const m = new Map(cats.map((c) => [c.category, c]));
        out.cookies = {
          total: cats.reduce((t, c) => t + num(c.n), 0),
          byCategory: order.map((k) => ({ key: k, n: num(m.get(k)?.n) })),
          beforeConsent: cats.reduce((t, c) => t + num(c.early), 0),
          unclassified: num(m.get("UNCLASSIFIED")?.n),
          scans: { completed: num(scans?.completed), failed: num(scans?.failed) },
          newInPeriod: num(added?.n),
        };
      }

      // ------------------------------------------------------------------------------------ privacy requests
      if (access.requests) {
        const OPEN = "status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED')";
        const [r] = await tx.$queryRawUnsafe<{ received: number; prev_received: number; completed: number; on_time: number; open: number; overdue: number; due_soon: number; median_days: number | null; prev_median_days: number | null }[]>(
          `SELECT count(*) FILTER (WHERE created_at >= $2 AND created_at < $3)::int AS received,
                  count(*) FILTER (WHERE created_at >= $4 AND created_at < $2)::int AS prev_received,
                  count(*) FILTER (WHERE completed_at >= $2 AND completed_at < $3 AND status = 'COMPLETED')::int AS completed,
                  count(*) FILTER (WHERE completed_at >= $2 AND completed_at < $3 AND status = 'COMPLETED' AND (due_at IS NULL OR completed_at <= due_at))::int AS on_time,
                  count(*) FILTER (WHERE ${OPEN})::int AS open,
                  count(*) FILTER (WHERE ${OPEN} AND due_at < now())::int AS overdue,
                  count(*) FILTER (WHERE ${OPEN} AND due_at >= now() AND due_at < now() + interval '7 days')::int AS due_soon,
                  percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM completed_at - created_at) / 86400)
                    FILTER (WHERE completed_at >= $2 AND completed_at < $3 AND status = 'COMPLETED') AS median_days,
                  percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM completed_at - created_at) / 86400)
                    FILTER (WHERE completed_at >= $4 AND completed_at < $2 AND status = 'COMPLETED') AS prev_median_days
           FROM privacy_requests WHERE organization_id = $1::uuid`, orgId, from, end, prevFrom);
        const series = await tx.$queryRawUnsafe<{ b: string; received: number; completed: number }[]>(
          `SELECT b, sum(received)::int AS received, sum(completed)::int AS completed FROM (
             SELECT ${B("created_at AT TIME ZONE 'UTC'")} AS b, 1 AS received, 0 AS completed FROM privacy_requests
               WHERE organization_id = $1::uuid AND created_at >= $2 AND created_at < $3
             UNION ALL
             SELECT ${B("completed_at AT TIME ZONE 'UTC'")}, 0, 1 FROM privacy_requests
               WHERE organization_id = $1::uuid AND status = 'COMPLETED' AND completed_at >= $2 AND completed_at < $3) x GROUP BY b`, orgId, from, end);
        const byType = await tx.$queryRaw<{ key: string; n: number }[]>`
          SELECT request_type::text AS key, count(*)::int AS n FROM privacy_requests
          WHERE organization_id = ${orgId}::uuid AND created_at >= ${from} AND created_at < ${end} GROUP BY 1 ORDER BY 2 DESC`;
        const byStatus = await tx.$queryRaw<{ key: string; n: number }[]>`
          SELECT status::text AS key, count(*)::int AS n FROM privacy_requests
          WHERE organization_id = ${orgId}::uuid AND (created_at >= ${from} OR status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED')) GROUP BY 1 ORDER BY 2 DESC`;
        const sm = new Map(series.map((x) => [x.b, x]));
        const round = (v: number | null) => (v == null ? null : Math.round(Number(v) * 10) / 10);
        out.requests = {
          received: num(r?.received), previousReceived: num(r?.prev_received), completed: num(r?.completed),
          onTimeRate: pct(num(r?.on_time), num(r?.completed)), open: num(r?.open), overdue: num(r?.overdue), dueSoon: num(r?.due_soon),
          medianDays: round(r?.median_days ?? null), previousMedianDays: round(r?.prev_median_days ?? null),
          series: buckets.map((b) => ({ b, received: num(sm.get(b)?.received), completed: num(sm.get(b)?.completed) })),
          byType, byStatus,
        };
      }

      // ------------------------------------------------------------------------------------ breaches and risks
      if (access.compliance) {
        const [br] = await tx.$queryRaw<{ open: number; opened: number; prev_opened: number; overdue: number; critical: number; high: number; medium: number; low: number }[]>`
          SELECT count(*) FILTER (WHERE stage NOT IN ('CLOSED', 'NOT_REPORTABLE'))::int AS open,
                 count(*) FILTER (WHERE created_at >= ${from} AND created_at < ${end})::int AS opened,
                 count(*) FILTER (WHERE created_at >= ${prevFrom} AND created_at < ${from})::int AS prev_opened,
                 count(*) FILTER (WHERE stage NOT IN ('CLOSED', 'NOT_REPORTABLE') AND EXISTS (
                   SELECT 1 FROM breach_deadlines d WHERE d.incident_id = i.id AND d.met_at IS NULL AND NOT d.waived AND COALESCE(d.extended_to, d.due_at) < now())
                 )::int AS overdue,
                 count(*) FILTER (WHERE stage NOT IN ('CLOSED', 'NOT_REPORTABLE') AND severity = 'CRITICAL')::int AS critical,
                 count(*) FILTER (WHERE stage NOT IN ('CLOSED', 'NOT_REPORTABLE') AND severity = 'HIGH')::int AS high,
                 count(*) FILTER (WHERE stage NOT IN ('CLOSED', 'NOT_REPORTABLE') AND severity = 'MEDIUM')::int AS medium,
                 count(*) FILTER (WHERE stage NOT IN ('CLOSED', 'NOT_REPORTABLE') AND severity = 'LOW')::int AS low
          FROM breach_incidents i WHERE i.organization_id = ${orgId}::uuid`;
        const [rk] = await tx.$queryRaw<{ high: number; medium: number; low: number; overdue: number }[]>`
          SELECT count(*) FILTER (WHERE risk_score >= 15)::int AS high, count(*) FILTER (WHERE risk_score BETWEEN 8 AND 14)::int AS medium,
                 count(*) FILTER (WHERE risk_score < 8)::int AS low, count(*) FILTER (WHERE due_at < now())::int AS overdue
          FROM privacy_risks WHERE organization_id = ${orgId}::uuid AND status IN ('OPEN', 'IN_TREATMENT')`;
        out.breaches = {
          open: num(br?.open), opened: num(br?.opened), previousOpened: num(br?.prev_opened), overdue: num(br?.overdue),
          bySeverity: [{ key: "CRITICAL", n: num(br?.critical) }, { key: "HIGH", n: num(br?.high) }, { key: "MEDIUM", n: num(br?.medium) }, { key: "LOW", n: num(br?.low) }],
        };
        out.risks = { high: num(rk?.high), medium: num(rk?.medium), low: num(rk?.low), overdue: num(rk?.overdue) };
      }
      return out;
    });

    // Compliance score: evaluated now (its own transaction), stored once a day so the trend builds up.
    let compliance: unknown;
    if (access.compliance && this.posture) {
      try {
        const p = await this.posture.evaluate(orgId, a.userId, websiteId);
        if (websiteId) {
          // One website: only the checks about that website (cookies, consent records), scored on their own.
          // The daily history is the organization's, so it is neither written nor shown here.
          const own = p.checks.filter((x) => x.scope === "website");
          const n = (st: string) => own.filter((x) => x.status === st).length;
          const applicable = n("PASS") + n("WARN") + n("FAIL");
          const others = p.checks.filter((x) => x.scope !== "website" && (x.status === "FAIL" || x.status === "WARN"));
          compliance = {
            scope: "website",
            score: applicable ? Math.round(((n("PASS") + n("WARN") * 0.5) / applicable) * 100) : null,
            counts: { pass: n("PASS"), warn: n("WARN"), fail: n("FAIL") },
            previousScore: null, history: [],
            issues: own.filter((x) => x.status === "FAIL" || x.status === "WARN")
              .sort((x, y) => (x.status === y.status ? 0 : x.status === "FAIL" ? -1 : 1))
              .map((x) => ({ code: x.code, area: x.area, title: x.title, status: x.status, summary: x.summary, fix: x.fix })),
            organizationIssues: others.map((x) => ({ code: x.code, area: x.area, title: x.title, status: x.status, summary: x.summary, fix: x.fix })),
          };
          return { generatedAt: new Date().toISOString(), days, range, websiteId, access, ...data, compliance };
        }
        const c = p.counts;
        const history = await this.tx(orgId, a, async (tx) => {
          if (p.score != null) {
            await tx.$executeRaw`
              INSERT INTO analytics_daily_scores (organization_id, day, score, passing, warnings, failing)
              VALUES (${orgId}::uuid, (now() AT TIME ZONE 'UTC')::date, ${p.score}, ${c.PASS ?? 0}, ${c.WARN ?? 0}, ${c.FAIL ?? 0})
              ON CONFLICT (organization_id, day) DO UPDATE SET score = EXCLUDED.score, passing = EXCLUDED.passing,
                warnings = EXCLUDED.warnings, failing = EXCLUDED.failing, updated_at = now()`;
          }
          return tx.$queryRaw<{ day: string; score: number }[]>`
            SELECT to_char(day, 'YYYY-MM-DD') AS day, score FROM analytics_daily_scores
            WHERE organization_id = ${orgId}::uuid AND day >= ${from.toISOString().slice(0, 10)}::date ORDER BY day`;
        });
        const [before] = await this.tx(orgId, a, (tx) => tx.$queryRaw<{ score: number }[]>`
          SELECT score FROM analytics_daily_scores WHERE organization_id = ${orgId}::uuid AND day < ${from.toISOString().slice(0, 10)}::date
          ORDER BY day DESC LIMIT 1`);
        compliance = {
          score: p.score, counts: { pass: c.PASS ?? 0, warn: c.WARN ?? 0, fail: c.FAIL ?? 0 },
          previousScore: before?.score ?? history[0]?.score ?? null,
          history,
          issues: p.checks.filter((x) => x.status === "FAIL" || x.status === "WARN")
            .sort((x, y) => (x.status === y.status ? 0 : x.status === "FAIL" ? -1 : 1))
            .map((x) => ({ code: x.code, area: x.area, title: x.title, status: x.status, summary: x.summary, fix: x.fix })),
        };
      } catch {
        compliance = { unavailable: true };
      }
    }

    return { generatedAt: new Date().toISOString(), days, range, websiteId, access, ...data, ...(compliance ? { compliance } : {}) };
  }

  // ============================================================================================ overview
  async overview(orgId: string, a: Actor, access: Access) {
    return this.tx(orgId, a, async (tx) => {
      type Todo = { area: string; severity: "urgent" | "soon" | "info"; title: string; detail: string; path: string; count?: number; dueAt?: string | null };
      const todos: Todo[] = [];
      const out: Record<string, unknown> = {};

      const sites = await tx.$queryRaw<{ id: string; name: string; status: string; created_at: Date; origins: number; last_consent: Date | null; consents_7d: number;
        banner_live: boolean | null; last_scan: Date | null; last_scan_status: string | null; cookies: number; early: number; unclassified: number }[]>`
        SELECT w.id, w.name, w.status::text AS status, w.created_at,
               (SELECT count(*)::int FROM website_origins o WHERE o.organization_id = w.organization_id AND o.website_id = w.id) AS origins,
               (SELECT max(occurred_at) FROM consent_events e WHERE e.organization_id = w.organization_id AND e.website_id = w.id
                  AND e.occurred_at >= now() - interval '90 days') AS last_consent,
               (SELECT count(*)::int FROM consent_events e WHERE e.organization_id = w.organization_id AND e.website_id = w.id
                  AND e.occurred_at >= now() - interval '7 days') AS consents_7d,
               (SELECT bs.published IS NOT NULL FROM website_banner_settings bs WHERE bs.organization_id = w.organization_id AND bs.website_id = w.id) AS banner_live,
               s.started_at AS last_scan, s.status::text AS last_scan_status,
               (SELECT count(*)::int FROM cookie_inventory i WHERE i.organization_id = w.organization_id AND i.website_id = w.id AND i.archived_at IS NULL) AS cookies,
               (SELECT count(*)::int FROM cookie_inventory i WHERE i.organization_id = w.organization_id AND i.website_id = w.id AND i.archived_at IS NULL
                  AND i.set_before_consent AND i.category IN ('ANALYTICS', 'ADVERTISING')) AS early,
               (SELECT count(*)::int FROM cookie_inventory i WHERE i.organization_id = w.organization_id AND i.website_id = w.id AND i.archived_at IS NULL
                  AND i.category = 'UNCLASSIFIED') AS unclassified
        FROM websites w
        LEFT JOIN LATERAL (SELECT started_at, status FROM cookie_scans c WHERE c.organization_id = w.organization_id AND c.website_id = w.id
                           ORDER BY started_at DESC LIMIT 1) s ON true
        WHERE w.organization_id = ${orgId}::uuid ORDER BY w.status, w.name`;

      if (access.website || access.consent) {
        out.websites = sites.map((s) => {
          const issues: string[] = [];
          if (s.status === "active") {
            if (!s.origins) issues.push("No address added");
            if (!s.last_consent) issues.push("No visitor choices in 90 days");
            if (s.banner_live === false || s.banner_live === null) issues.push("Banner design not published");
            if (!s.last_scan) issues.push("Never scanned for cookies");
            else if (Date.now() - s.last_scan.getTime() > 30 * DAY) issues.push("Last scan over 30 days ago");
            if (s.last_scan_status === "FAILED") issues.push("Last cookie scan failed");
            if (s.early) issues.push(`${s.early} tracker${s.early === 1 ? "" : "s"} before consent`);
            if (s.unclassified) issues.push(`${s.unclassified} cookie${s.unclassified === 1 ? "" : "s"} not sorted`);
          }
          return {
            id: s.id, name: s.name, active: s.status === "active", installed: Boolean(s.last_consent), lastConsentAt: s.last_consent, consents7d: s.consents_7d,
            bannerPublished: Boolean(s.banner_live), lastScanAt: s.last_scan, lastScanFailed: s.last_scan_status === "FAILED", cookies: s.cookies, issues,
          };
        });
      }

      const active = sites.filter((s) => s.status === "active");
      if (access.website) {
        const early = active.filter((s) => s.early > 0);
        if (early.length) todos.push({ area: "Cookies", severity: "urgent", title: "Trackers run before visitors agree",
          detail: early.map((s) => `${s.name}: ${s.early}`).join(", "), path: "cookie-audit", count: early.reduce((t, s) => t + s.early, 0) });
        const uncl = active.reduce((t, s) => t + s.unclassified, 0);
        if (uncl) todos.push({ area: "Cookies", severity: "soon", title: "Sort new cookies into categories", detail: `${uncl} cookie${uncl === 1 ? "" : "s"} have no category yet.`, path: "cookies", count: uncl });
        const stale = active.filter((s) => !s.last_scan || Date.now() - s.last_scan.getTime() > 30 * DAY);
        if (stale.length) todos.push({ area: "Cookies", severity: "soon", title: "Scan your websites again",
          detail: `${stale.map((s) => s.name).slice(0, 4).join(", ")}${stale.length > 4 ? ` and ${stale.length - 4} more` : ""}: no scan in the last 30 days.`, path: "cookies", count: stale.length });
        const silent = active.filter((s) => !s.last_consent);
        if (silent.length) todos.push({ area: "Websites", severity: "soon", title: "Check the banner is installed",
          detail: `No visitor choices recorded in 90 days on ${silent.map((s) => s.name).slice(0, 4).join(", ")}.`, path: "websites", count: silent.length });
        const [cr] = await tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM cookie_change_requests WHERE organization_id = ${orgId}::uuid AND status = 'PENDING'`;
        if (num(cr?.n)) todos.push({ area: "Cookies", severity: "soon", title: "Approve cookie changes", detail: `${cr!.n} change${cr!.n === 1 ? "" : "s"} waiting for review.`, path: "cookie-policy", count: num(cr?.n) });
      }

      if (access.requests) {
        const reqs = await tx.$queryRaw<{ id: string; type: string; subject: string; due_at: Date | null }[]>`
          SELECT id, request_type::text AS type, subject_name AS subject, due_at FROM privacy_requests
          WHERE organization_id = ${orgId}::uuid AND status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED') AND due_at < now() + interval '7 days'
          ORDER BY due_at LIMIT 50`;
        const late = reqs.filter((r) => r.due_at && r.due_at.getTime() < Date.now());
        const soon = reqs.filter((r) => r.due_at && r.due_at.getTime() >= Date.now());
        if (late.length) todos.push({ area: "Privacy requests", severity: "urgent", title: "Requests past their deadline",
          detail: `${late.length} request${late.length === 1 ? " is" : "s are"} late. Oldest due ${humanDate(late[0]!.due_at!)}.`, path: "privacy", count: late.length, dueAt: late[0]!.due_at!.toISOString() });
        if (soon.length) todos.push({ area: "Privacy requests", severity: "soon", title: "Requests due this week",
          detail: `${soon.length} request${soon.length === 1 ? "" : "s"} due in the next 7 days.`, path: "privacy", count: soon.length, dueAt: soon[0]!.due_at!.toISOString() });
        const [o] = await tx.$queryRaw<{ open: number }[]>`
          SELECT count(*)::int AS open FROM privacy_requests WHERE organization_id = ${orgId}::uuid AND status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED')`;
        out.requests = { open: num(o?.open), late: late.length, dueThisWeek: soon.length };
      }

      if (access.compliance) {
        const br = await tx.$queryRaw<{ id: string; reference: string; title: string; due: Date | null; overdue: boolean; unassessed: boolean }[]>`
          SELECT i.id, i.reference, i.title,
                 (SELECT min(COALESCE(d.extended_to, d.due_at)) FROM breach_deadlines d WHERE d.incident_id = i.id AND d.met_at IS NULL AND NOT d.waived) AS due,
                 EXISTS (SELECT 1 FROM breach_deadlines d WHERE d.incident_id = i.id AND d.met_at IS NULL AND NOT d.waived AND COALESCE(d.extended_to, d.due_at) < now()) AS overdue,
                 (i.reportable IS NULL AND i.aware_at < now() - interval '24 hours') AS unassessed
          FROM breach_incidents i WHERE i.organization_id = ${orgId}::uuid AND i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE') ORDER BY 4 NULLS LAST`;
        for (const b of br) {
          if (b.overdue) todos.push({ area: "Data breaches", severity: "urgent", title: `${b.reference}: reporting deadline missed`, detail: b.title, path: `breaches/${b.id}`, dueAt: b.due?.toISOString() ?? null });
          else if (b.due && b.due.getTime() - Date.now() < 3 * DAY) todos.push({ area: "Data breaches", severity: "urgent", title: `${b.reference}: report due soon`, detail: b.title, path: `breaches/${b.id}`, dueAt: b.due.toISOString() });
          else if (b.unassessed) todos.push({ area: "Data breaches", severity: "soon", title: `${b.reference}: assess whether to report`, detail: b.title, path: `breaches/${b.id}` });
        }
        const due = await tx.$queryRaw<{ kind: string; title: string; due: Date | null; what: string }[]>`
          SELECT 'Records and risks' AS kind, name AS title, review_at AS due, 'Review this data list entry' AS what FROM processing_activities
            WHERE organization_id = ${orgId}::uuid AND status <> 'ARCHIVED' AND review_at < now() + interval '14 days'
          UNION ALL SELECT 'Records and risks', title, COALESCE(due_at, review_at), CASE WHEN due_at IS NOT NULL THEN 'Risk treatment due' ELSE 'Review this risk' END FROM privacy_risks
            WHERE organization_id = ${orgId}::uuid AND status IN ('OPEN', 'IN_TREATMENT') AND COALESCE(due_at, review_at) < now() + interval '14 days'
          UNION ALL SELECT 'Approval', title, NULL::timestamptz, 'Deep review (DPIA) waiting for approval' FROM dpia_assessments
            WHERE organization_id = ${orgId}::uuid AND status = 'IN_REVIEW'
          UNION ALL SELECT 'Records and risks', title, review_due_at, 'Yearly deep review (DPIA) due' FROM dpia_assessments
            WHERE organization_id = ${orgId}::uuid AND status = 'APPROVED' AND review_due_at < now() + interval '30 days'
          UNION ALL SELECT 'Records and risks', title, due_at, 'Checklist task due' FROM compliance_findings
            WHERE organization_id = ${orgId}::uuid AND status IN ('OPEN', 'IN_PROGRESS') AND due_at < now() + interval '14 days'
          ORDER BY 3 NULLS FIRST LIMIT 20`;
        for (const d of due) {
          const late = d.due != null && d.due.getTime() < Date.now();
          const approval = d.kind === "Approval";
          todos.push({ area: "Records and risks", severity: late ? "urgent" : "soon", title: d.what, detail: d.title,
            path: approval ? "compliance?tab=dpia" : "compliance", dueAt: d.due?.toISOString() ?? null });
        }
        const [hr] = await tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM privacy_risks WHERE organization_id = ${orgId}::uuid AND status = 'OPEN' AND risk_score >= 15`;
        if (num(hr?.n)) todos.push({ area: "Records and risks", severity: "soon", title: "High risks without a plan", detail: `${hr!.n} high risk${hr!.n === 1 ? "" : "s"} still open with no treatment started.`, path: "compliance?tab=risks", count: num(hr?.n) });

        // Setup progress, in the order the Start here page uses.
        const [st] = await tx.$queryRaw<{ purposes: number; notices: number; activities: number; risks: number; retention: number }[]>`
          SELECT (SELECT count(*)::int FROM consent_purposes WHERE organization_id = ${orgId}::uuid AND status = 'active') AS purposes,
                 (SELECT count(*)::int FROM dpdp_notices WHERE organization_id = ${orgId}::uuid AND live_version IS NOT NULL) AS notices,
                 (SELECT count(*)::int FROM processing_activities WHERE organization_id = ${orgId}::uuid AND status <> 'ARCHIVED') AS activities,
                 (SELECT count(*)::int FROM privacy_risks WHERE organization_id = ${orgId}::uuid) AS risks,
                 (SELECT count(*)::int FROM dpdp_retention_rules WHERE organization_id = ${orgId}::uuid) AS retention`;
        const anyScan = active.some((s) => s.last_scan), anyBanner = active.some((s) => s.banner_live), anyConsent = active.some((s) => s.last_consent);
        out.setup = [
          { key: "website", label: "Add your website", done: active.length > 0, path: "websites" },
          { key: "scan", label: "Scan it for cookies", done: anyScan, path: "cookies" },
          { key: "banner", label: "Publish the consent banner", done: anyBanner, path: "banner" },
          { key: "installed", label: "Install the snippet and see the first choices", done: anyConsent, path: "websites" },
          { key: "purposes", label: "List what you ask consent for", done: num(st?.purposes) > 0, path: "consent" },
          { key: "notice", label: "Publish your privacy notice", done: num(st?.notices) > 0, path: "dpdp/notice" },
          { key: "retention", label: "Set how long data is kept", done: num(st?.retention) > 0, path: "dpdp/retention" },
          { key: "records", label: "Write down what data you use", done: num(st?.activities) > 0, path: "compliance?tab=data" },
          { key: "risks", label: "Note the risks", done: num(st?.risks) > 0, path: "compliance?tab=risks" },
        ];
      }

      if (access.members) {
        const [m] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM memberships WHERE organization_id = ${orgId}::uuid AND status = 'active'`;
        const roles = await tx.$queryRaw<{ role: string; n: number }[]>`
          SELECT r.name AS role, count(*)::int AS n FROM memberships m JOIN roles r ON r.id = m.role_id
          WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' GROUP BY 1 ORDER BY 2 DESC`;
        out.team = { members: num(m?.n), byRole: roles };
      }

      const rank = { urgent: 0, soon: 1, info: 2 } as const;
      todos.sort((x, y) => rank[x.severity] - rank[y.severity] || (x.dueAt ?? "9").localeCompare(y.dueAt ?? "9"));
      return { generatedAt: new Date().toISOString(), access, todos, ...out };
    });
  }
}
