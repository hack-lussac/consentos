/**
 * The thinking behind the cookie upgrade, kept free of the database so it can be tested on its own:
 * guessing what an unknown cookie is for, reading its lifetime, choosing extra pages to scan, and scoring how healthy a site's cookies are.
 */
import { createHash } from "node:crypto";
import type { CookieCategory } from "./cookie-classifier.js";

export interface Suggestion { category: Exclude<CookieCategory, "UNCLASSIFIED">; provider: string | null; reason: string; confidence: "medium" | "low" }

/** "13 months", "2 years", "Session", "5 seconds", or an HTTP date → days (null when unknown, 0 for a session cookie). */
export function lifetimeDays(duration: string | null | undefined, now = Date.now()): number | null {
  const d = (duration ?? "").trim();
  if (!d) return null;
  if (/^session$/i.test(d)) return 0;
  const m = /^(\d+(?:\.\d+)?)\s*(second|minute|hour|day|week|month|year)s?$/i.exec(d);
  if (m) {
    const n = Number(m[1]);
    const per = { second: 1 / 86_400, minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 }[m[2]!.toLowerCase() as "day"];
    return Math.round(n * per);
  }
  const t = Date.parse(d);
  if (Number.isFinite(t)) return Math.max(0, Math.round((t - now) / 86_400_000));
  return null;
}

/** Cookie name patterns that give a reasoned guess for cookies not in any list. These are suggestions for a person to accept, never applied silently. */
const GUESSES: { re: RegExp; category: Suggestion["category"]; reason: string; confidence: Suggestion["confidence"] }[] = [
  { re: /(^|[_\-.])(sess(ion)?|sid|ssid|auth|jwt|csrf|xsrf|token|login|logged[_-]?in|remember[_-]?me|nonce|antiforgery)([_\-.]|$)/i, category: "NECESSARY", confidence: "medium", reason: "The name looks like a login, session or security cookie." },
  { re: /(^|[_\-.])(cart|basket|checkout|bag)([_\-.]|$)/i, category: "NECESSARY", confidence: "medium", reason: "The name looks like a shopping cart or checkout cookie." },
  { re: /(^|[_\-.])(consent|cookie[_-]?(notice|banner|accept|pref)|gdpr|ccpa|dpdp)([_\-.]|$)/i, category: "NECESSARY", confidence: "medium", reason: "The name looks like it stores a cookie or consent choice." },
  { re: /(^|[_\-.])(lang|locale|language|theme|dark[_-]?mode|currency|timezone|tz|region|country|font|view|layout)([_\-.]|$)/i, category: "FUNCTIONAL", confidence: "medium", reason: "The name looks like a language, theme or display preference." },
  { re: /(^|[_\-.])(chat|widget|support|livechat|popup|dismiss(ed)?|seen|tour|onboard(ing)?)([_\-.]|$)/i, category: "FUNCTIONAL", confidence: "low", reason: "The name looks like a feature or pop-up state." },
  { re: /(^|[_\-.])(ads?|advert(ising)?|adid|retarget(ing)?|remarket(ing)?|pixel|conversion|click[_-]?id|gclid|fbclid|msclkid|affiliate|aff|partner|campaign)([_\-.]|$)/i, category: "ADVERTISING", confidence: "medium", reason: "The name looks like ad, conversion or campaign tracking." },
  { re: /(^|[_\-.])(utm|ref(errer|erral)?|source|medium)([_\-.]|$)/i, category: "ANALYTICS", confidence: "low", reason: "The name looks like it records where a visitor came from." },
  { re: /(^|[_\-.])(track(ing|er)?|analytics?|stat(s|istics)?|metrics?|visit(or)?|uid|uuid|vid|fp|fingerprint|heatmap|replay|ab[_-]?test|experiment|variant|bucket)([_\-.]|$)/i, category: "ANALYTICS", confidence: "low", reason: "The name looks like visitor tracking, testing or statistics." },
];

export function suggestCookie(name: string, opts: { thirdParty: boolean; lifetime: number | null }): Suggestion | null {
  const n = name.trim();
  for (const g of GUESSES) {
    if (!g.re.test(n)) continue;
    // A third-party cookie that looks like a "session" is not necessarily one for this site: lower the confidence.
    const confidence = opts.thirdParty && g.category === "NECESSARY" ? "low" : g.confidence;
    return { category: g.category, provider: null, reason: g.reason + (opts.thirdParty ? " It comes from another domain, so check who set it." : ""), confidence };
  }
  if (opts.thirdParty && (opts.lifetime ?? 0) >= 90) return { category: "ADVERTISING", provider: null, reason: "A third-party cookie that lasts months is most often used to track people across sites.", confidence: "low" };
  return null;
}

// ---------------------------------------------------------------------- extra pages to scan

const PRIORITY = /(login|log-in|signin|sign-in|account|register|signup|sign-up|cart|basket|checkout|shop|store|product|pricing|plans|contact|support|blog|news|about|privacy|cookie|terms)/i;
const SKIP_EXT = /\.(pdf|zip|png|jpe?g|gif|svg|webp|ico|css|js|mp4|mp3|xml|json|docx?|xlsx?|pptx?)$/i;
const SKIP_PATH = /(logout|log-out|signout|sign-out|delete|unsubscribe|wp-admin|admin|download)/i;

/** Chooses up to `max` same-site pages, one per kind of page, so the scan sees the cookies that different parts of the site set. */
export function pickExtraPages(hrefs: string[], base: string, max: number): string[] {
  let origin: URL;
  try { origin = new URL(base); } catch { return []; }
  const seen = new Set<string>([origin.pathname.replace(/\/+$/, "") || "/"]);
  const scored: { url: string; score: number; i: number }[] = [];
  hrefs.forEach((h, i) => {
    let u: URL;
    try { u = new URL(h, origin); } catch { return; }
    if (u.origin !== origin.origin || !/^https?:$/.test(u.protocol)) return;
    const path = u.pathname.replace(/\/+$/, "") || "/";
    if (seen.has(path) || SKIP_EXT.test(path) || SKIP_PATH.test(path)) return;
    seen.add(path);
    u.hash = ""; u.search = "";
    scored.push({ url: u.toString(), score: PRIORITY.test(path) ? 2 : path.split("/").length <= 2 ? 1 : 0, i });
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  // Spread across the site: one page per top-level section first (/blog, /shop, /login), then fill with the rest.
  const sections = new Set<string>(), first: typeof scored = [], rest: typeof scored = [];
  for (const x of scored) { const sec = new URL(x.url).pathname.split("/")[1] ?? ""; if (sections.has(sec)) rest.push(x); else { sections.add(sec); first.push(x); } }
  return [...first, ...rest].slice(0, Math.max(0, max)).map((x) => x.url);
}

// ---------------------------------------------------------------------- cookie health

export interface HealthInput {
  total: number;
  violations: number;          // analytics/advertising cookies set before consent
  review: number;              // functional/unclassified set before consent
  unclassified: number;
  suggestions: number;
  longLived: number;           // longer than 13 months
  insecure: number;            // first-party cookies on https without Secure, or SameSite=None without Secure
  stale: number;               // not seen in the last 3 browser scans
  daysSinceScan: number | null;
  scheduleOn: boolean;
  drift: { added: number; removed: number; changed: number; published: boolean };
  pendingReviews: number;
  /** Tracking pixels/scripts/storage seen before consent (they set no cookie). */
  trackersBeforeConsent?: number;
  /** Result of the last consent-withdrawal test, and how many tracking cookies/trackers were still there afterwards. */
  withdrawal?: "WITHDRAWN_OK" | "FAILED" | "NO_CONTROL" | null;
  withdrawalRemaining?: number;
}
export interface HealthItem { key: string; ok: boolean; severity: "good" | "info" | "warning" | "serious"; title: string; detail: string; fix?: string }

export const MAX_LIFETIME_DAYS = 397;

export function cookieHealth(i: HealthInput): { score: number; items: HealthItem[] } {
  const items: HealthItem[] = [];
  const add = (key: string, ok: boolean, severity: HealthItem["severity"], good: string, bad: string, fix?: string) =>
    items.push({ key, ok, severity: ok ? "good" : severity, title: ok ? good : bad, detail: "", ...(fix && !ok ? { fix } : {}) });
  if (i.total === 0) {
    return { score: 0, items: [{ key: "no_scan", ok: false, severity: "info", title: "No cookies found yet", detail: "", fix: "Run a scan to see what your website sets." }] };
  }
  add("before_consent", i.violations === 0, "serious", "No tracking cookies are set before consent", `${i.violations} tracking cookie${i.violations === 1 ? " is" : "s are"} set before visitors agree`, "Hold these scripts back until consent is given.");
  const tb = i.trackersBeforeConsent ?? 0;
  add("trackers", tb === 0, "serious", "No tracking pixels or scripts load before consent", `${tb} tracking pixel${tb === 1 ? "" : "s"} or script${tb === 1 ? "" : "s"} load${tb === 1 ? "s" : ""} before consent`, "Hold these tags back until consent is given. They are listed under Trackers without cookies.");
  const wd = i.withdrawal ?? null;
  if (wd === "FAILED") add("withdrawal", false, "serious", "", `Tracking continues after consent is withdrawn (${i.withdrawalRemaining ?? 0} still active)`, "Withdrawing must stop and clear them. Check how your tags react to the consent change.");
  else if (wd === "WITHDRAWN_OK") add("withdrawal", true, "good", "Withdrawing consent stops tracking", "");
  else if (wd === "NO_CONTROL") add("withdrawal", false, "info", "", "Consent withdrawal could not be tested: no way to reopen your cookie settings was found", "Add a visible \"Cookie settings\" link; visitors need one to withdraw consent as easily as they gave it.");
  else add("withdrawal", false, "info", "", "Consent withdrawal hasn't been tested yet", "Run a browser scan.");
  add("unclassified", i.unclassified === 0, "warning", "Every cookie is sorted", `${i.unclassified} cookie${i.unclassified === 1 ? " is" : "s are"} not sorted yet`, i.suggestions ? "Accept the suggestions or choose a group for each." : "Choose a group for each one.");
  add("lifetime", i.longLived === 0, "warning", "No cookie lasts longer than 13 months", `${i.longLived} cookie${i.longLived === 1 ? " lasts" : "s last"} longer than 13 months`, "Shorten the lifetime in the tool that sets them, or explain why in the purpose.");
  add("secure", i.insecure === 0, "warning", "Cookie security flags look right", `${i.insecure} cookie${i.insecure === 1 ? " is" : "s are"} missing the Secure flag`, "Set the Secure flag, and keep SameSite=None only with Secure.");
  add("stale", i.stale === 0, "info", "No cookies have gone quiet", `${i.stale} cookie${i.stale === 1 ? " has" : "s have"} not appeared in the last 3 scans`, "Archive them so your policy doesn't list cookies you no longer use.");
  add("fresh", i.daysSinceScan !== null && i.daysSinceScan <= 14, "warning", "Scanned in the last two weeks", i.daysSinceScan === null ? "Never scanned" : `Last scan was ${i.daysSinceScan} days ago`, i.scheduleOn ? "A scan will run on schedule." : "Turn on a weekly scan.");
  const driftN = i.drift.added + i.drift.removed + i.drift.changed;
  add("policy", i.drift.published && driftN === 0, i.drift.published ? "warning" : "serious", "Your published cookie policy matches your cookies",
    i.drift.published ? `Your published policy is out of date (${i.drift.added} new, ${i.drift.removed} gone, ${i.drift.changed} changed)` : "No cookie policy is published yet", "Review the changes and publish a new version.");
  add("reviews", i.pendingReviews === 0, "info", "No changes waiting for review", `${i.pendingReviews} change${i.pendingReviews === 1 ? " is" : "s are"} waiting for a second person`, "Approve or reject them under Cookie policy > Reviews.");
  // Score: start at 100, take off by how serious each open item is.
  const cost = { serious: 30, warning: 12, info: 4, good: 0 } as const;
  const score = Math.max(0, 100 - items.reduce((s, x) => s + cost[x.severity], 0));
  return { score, items };
}

/** A change note for the next policy version, written from what changed, so publishing needs no typing. */
export function suggestNote(d: { added: { name: string; category: string }[]; removed: { name: string }[]; changed: { name: string; category: string; previousCategory: string }[] }): string {
  const bits: string[] = [];
  const names = (a: { name: string }[]) => a.slice(0, 4).map((c) => c.name).join(", ") + (a.length > 4 ? ` and ${a.length - 4} more` : "");
  if (d.added.length) bits.push(`Added ${d.added.length} cookie${d.added.length === 1 ? "" : "s"} (${names(d.added)})`);
  if (d.removed.length) bits.push(`Removed ${d.removed.length} (${names(d.removed)})`);
  if (d.changed.length) bits.push(`Regrouped ${d.changed.length} (${d.changed.slice(0, 3).map((c) => `${c.name}: ${c.previousCategory.toLowerCase()} to ${c.category.toLowerCase()}`).join("; ")})`);
  return bits.join(". ").slice(0, 1900);
}

/** Counts of how a cookie list differs from the published one, and a fingerprint so the same drift is only reported once. */
export function driftCounts(before: { name: string; domain: string; path: string; category: string }[], now: { name: string; domain: string; path: string; category: string }[]) {
  const k = (c: { name: string; domain: string; path: string }) => `${c.name}\u0000${c.domain}\u0000${c.path}`;
  const old = new Map(before.map((c) => [k(c), c])), cur = new Map(now.map((c) => [k(c), c]));
  const added = now.filter((c) => !old.has(k(c))), removed = before.filter((c) => !cur.has(k(c)));
  const changed = now.filter((c) => { const o = old.get(k(c)); return o && o.category !== c.category; });
  const fingerprint = createHash("sha256").update([...added.map((c) => `+${k(c)}`), ...removed.map((c) => `-${k(c)}`), ...changed.map((c) => `~${k(c)}>${c.category}`)].sort().join("\n")).digest("hex").slice(0, 32);
  return { added: added.length, removed: removed.length, changed: changed.length, fingerprint };
}
