import { withTenant, type Db } from "../../database/index.js";
import { NotFoundError } from "../../common/errors.js";

export const BANNER_EVENTS = ["view", "accept", "reject", "custom", "optout", "ok", "prefs"] as const;
export type BannerEventName = (typeof BANNER_EVENTS)[number];
export interface BannerEvent { event: BannerEventName; variant: "A" | "B"; test: string; region: string; language: string; mode: string; page: string }

const REGIONS = new Set(["IN", "EU", "UK", "US-CA", "US", "OTHER"]);
const MODES = new Set(["OPT_IN", "OPT_OUT", "NOTICE", "RECONSENT"]);

/** Validates the snippet's query string; anything unexpected is dropped (returns null) or normalised. */
export function parseBannerEvent(q: Record<string, unknown>): BannerEvent | null {
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const event = str(q.ev, 10);
  if (!(BANNER_EVENTS as readonly string[]).includes(event)) return null;
  const region = str(q.r, 6);
  const mode = str(q.m, 10);
  const language = str(q.l, 5).toLowerCase();
  let page = str(q.p, 120) || "/";
  if (!page.startsWith("/")) page = "/";
  // Numbers and long tokens in paths (order ids, emails, hashes) are collapsed so no personal data is kept.
  page = page.split("/").map((seg) => (/\d{3,}|@|[A-Za-z0-9_-]{24,}/.test(seg) ? ":id" : seg)).join("/").toLowerCase();
  const test = str(q.t, 40).replace(/[^A-Za-z0-9_-]/g, "");
  return {
    event: event as BannerEventName, variant: str(q.v, 1) === "B" ? "B" : "A", test,
    region: REGIONS.has(region) ? region : "OTHER", language: /^[a-z]{2}$/.test(language) ? language : "en",
    mode: MODES.has(mode) ? mode : "OPT_IN", page,
  };
}

export async function recordBannerEvent(db: Db, orgId: string, websiteId: string, e: BannerEvent) {
  await withTenant(db, { organizationId: orgId, userId: null }, (tx) => tx.$executeRaw`
    INSERT INTO banner_event_counts (organization_id, website_id, day, test_id, variant, region, language, mode, page, event, count)
    VALUES (${orgId}::uuid, ${websiteId}::uuid, (now() AT TIME ZONE 'UTC')::date, ${e.test}, ${e.variant}, ${e.region}, ${e.language}, ${e.mode}, ${e.page}, ${e.event}, 1)
    ON CONFLICT (organization_id, website_id, day, test_id, variant, region, language, mode, page, event)
    DO UPDATE SET count = banner_event_counts.count + 1`);
}

type Row = { key: string; event: string; n: number };
function pivot(rows: Row[]) {
  const by = new Map<string, Record<string, number>>();
  for (const r of rows) { const o = by.get(r.key) ?? {}; o[r.event] = (o[r.event] ?? 0) + Number(r.n); by.set(r.key, o); }
  return [...by.entries()].map(([key, c]) => summarize(key, c));
}
function summarize(key: string, c: Record<string, number>) {
  const views = c.view ?? 0;
  const decided = (c.accept ?? 0) + (c.reject ?? 0) + (c.custom ?? 0) + (c.optout ?? 0) + (c.ok ?? 0);
  const rate = (n: number) => (views ? Math.round((n / views) * 1000) / 10 : null);
  return {
    key, views, accept: c.accept ?? 0, reject: c.reject ?? 0, custom: c.custom ?? 0, optout: c.optout ?? 0, ok: c.ok ?? 0, prefs: c.prefs ?? 0,
    acceptRate: rate(c.accept ?? 0), rejectRate: rate(c.reject ?? 0), customRate: rate(c.custom ?? 0), decidedRate: rate(decided),
  };
}

/** Two-proportion z-test (two-sided). Returns the p-value. */
export function pValue(x1: number, n1: number, x2: number, n2: number): number {
  if (!n1 || !n2) return 1;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (!se) return 1;
  const z = Math.abs(x1 / n1 - x2 / n2) / se;
  // Normal CDF via the Abramowitz-Stegun approximation (error < 7.5e-8).
  const t = 1 / (1 + 0.2316419 * z);
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const tail = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return Math.min(1, 2 * tail);
}

export const MIN_VIEWS_PER_VERSION = 100;

export async function bannerAnalytics(db: Db, orgId: string, userId: string, websiteId: string, days: number, testId?: string) {
  return withTenant(db, { organizationId: orgId, userId }, async (tx) => {
    const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM websites WHERE organization_id = ${orgId}::uuid AND id = ${websiteId}::uuid`;
    if (!w) throw new NotFoundError("Website not found.");
    const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const q = (dim: string) => tx.$queryRawUnsafe<Row[]>(
      `SELECT ${dim} AS key, event, sum(count)::int AS n FROM banner_event_counts
       WHERE organization_id = $1::uuid AND website_id = $2::uuid AND day >= $3::date GROUP BY 1, 2`, orgId, websiteId, since);
    const [total, daily, region, language, page, mode] = await Promise.all([
      q("'all'"), q("to_char(day, 'YYYY-MM-DD')"), q("region"), q("language"), q("page"), q("mode"),
    ]);
    const byViews = <T extends { views: number }>(a: T[]) => a.sort((x, y) => y.views - x.views);
    // A/B: the test given, otherwise the most recent one with data
    const [latest] = testId ? [{ test_id: testId }] : await tx.$queryRaw<{ test_id: string }[]>`
      SELECT test_id FROM banner_event_counts WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND test_id <> ''
      GROUP BY test_id ORDER BY max(day) DESC LIMIT 1`;
    let ab = null;
    if (latest) {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT variant AS key, event, sum(count)::int AS n FROM banner_event_counts
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND test_id = ${latest.test_id} GROUP BY 1, 2`;
      const v = pivot(rows);
      const A = v.find((x) => x.key === "A") ?? summarize("A", {}), B = v.find((x) => x.key === "B") ?? summarize("B", {});
      const p = pValue(A.accept, A.views, B.accept, B.views);
      const enough = A.views >= MIN_VIEWS_PER_VERSION && B.views >= MIN_VIEWS_PER_VERSION;
      const verdict = !enough ? "NOT_ENOUGH_DATA" : p >= 0.05 ? "NO_DIFFERENCE" : (B.acceptRate ?? 0) > (A.acceptRate ?? 0) ? "B_BETTER" : "A_BETTER";
      ab = { test: latest.test_id, A, B, pValue: Math.round(p * 10000) / 10000, verdict, minViews: MIN_VIEWS_PER_VERSION };
    }
    return {
      days, since,
      total: pivot(total)[0] ?? summarize("all", {}),
      daily: pivot(daily).sort((a, b) => a.key.localeCompare(b.key)),
      byRegion: byViews(pivot(region)), byLanguage: byViews(pivot(language)), byPage: byViews(pivot(page)).slice(0, 25), byMode: byViews(pivot(mode)),
      ab,
    };
  });
}
