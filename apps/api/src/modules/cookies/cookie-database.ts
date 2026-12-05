/**
 * Lookup in the Open Cookie Database (see cookie-database.data.ts for source and licence).
 * Used after ConsentOS's own rules (cookie-classifier.ts), which always win.
 *
 * Matching, to avoid labelling a site's own cookie as a vendor's:
 *  - an entry with a vendor domain only matches cookies on that domain (or its subdomains);
 *  - an entry without a domain matches by name, except names too generic to identify anyone;
 *  - exact names beat prefixes; the longest matching prefix wins.
 */
import { COOKIE_DB_CONTROLLERS, COOKIE_DB_PLATFORMS, COOKIE_DB_PRIVACY, COOKIE_DB_ROWS, COOKIE_DB_SNAPSHOT, type CookieDbRow } from "./cookie-database.data.js";

export type DbCategory = "NECESSARY" | "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING";
const CATS: DbCategory[] = ["NECESSARY", "FUNCTIONAL", "ANALYTICS", "ADVERTISING"];
/** Names that many unrelated sites use for their own cookies: never matched without a domain. */
const GENERIC = new Set(["a", "c", "id", "uid", "uids", "oid", "token", "lang", "language", "locale", "test", "user", "session", "sessionid", "sid",
  "chk", "consent", "cookieconsent", "cookie_consent", "currency", "country", "theme", "auth", "csrf", "csrftoken", "xsrf-token", "_csrf", "visitor"]);

export interface DbMatch { category: DbCategory; provider: string; purpose: string; retention: string; controller: string; privacyUrl: string }

const exact = new Map<string, CookieDbRow[]>();
const prefixes: CookieDbRow[] = [];
for (const row of COOKIE_DB_ROWS) {
  if (row[1]) prefixes.push(row);
  else { const k = row[0].toLowerCase(); const list = exact.get(k); if (list) list.push(row); else exact.set(k, [row]); }
}
prefixes.sort((a, b) => b[0].length - a[0].length);

const domainOk = (row: CookieDbRow, domain: string) => {
  if (!row[4]) return !GENERIC.has(row[0].toLowerCase()) && row[0].length >= 2;
  const d = domain.toLowerCase().replace(/^\./, "");
  return d === row[4] || d.endsWith(`.${row[4]}`);
};
const toMatch = (row: CookieDbRow): DbMatch => ({
  category: CATS[row[2]]!, provider: COOKIE_DB_PLATFORMS[row[3]] ?? "Unknown", purpose: row[6], retention: row[5],
  controller: COOKIE_DB_CONTROLLERS[row[3]] ?? "", privacyUrl: COOKIE_DB_PRIVACY[row[3]] ?? "",
});

export function lookupCookieDatabase(name: string, domain: string): DbMatch | null {
  const n = name.trim();
  const candidates = exact.get(n.toLowerCase()) ?? [];
  // Prefer an entry tied to this cookie's domain over a domain-less one.
  const hit = candidates.find((r) => r[4] && domainOk(r, domain)) ?? candidates.find((r) => !r[4] && domainOk(r, domain));
  if (hit) return toMatch(hit);
  for (const r of prefixes) if (n.startsWith(r[0]) && domainOk(r, domain)) return toMatch(r);
  return null;
}

export const COOKIE_DB_SIZE = COOKIE_DB_ROWS.length;
export { COOKIE_DB_SNAPSHOT };

export interface Vendor { name: string; controller: string; privacyUrl: string; cookies: number; categories: Record<DbCategory, number>; examples: string[] }
let vendorCache: Vendor[] | null = null;
/** Every company in the database with its cookie count per category. */
export function cookieDbVendors(): Vendor[] {
  if (vendorCache) return vendorCache;
  const by = new Map<number, Vendor>();
  for (const row of COOKIE_DB_ROWS) {
    let v = by.get(row[3]);
    if (!v) {
      v = { name: COOKIE_DB_PLATFORMS[row[3]] ?? "Unknown", controller: COOKIE_DB_CONTROLLERS[row[3]] ?? "", privacyUrl: COOKIE_DB_PRIVACY[row[3]] ?? "",
            cookies: 0, categories: { NECESSARY: 0, FUNCTIONAL: 0, ANALYTICS: 0, ADVERTISING: 0 }, examples: [] };
      by.set(row[3], v);
    }
    v.cookies++; v.categories[CATS[row[2]]!]++;
    if (v.examples.length < 6) v.examples.push(row[1] ? `${row[0]}*` : row[0]);
  }
  vendorCache = [...by.values()].sort((a, b) => b.cookies - a.cookies || a.name.localeCompare(b.name));
  return vendorCache;
}

/** Search by cookie name or company (for the directory's search box). */
export function searchCookieDatabase(q: string, limit = 50): (DbMatch & { name: string; wildcard: boolean; domain: string })[] {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return [];
  const out: (DbMatch & { name: string; wildcard: boolean; domain: string })[] = [];
  for (const row of COOKIE_DB_ROWS) {
    if (row[0].toLowerCase().includes(s) || (COOKIE_DB_PLATFORMS[row[3]] ?? "").toLowerCase().includes(s)) {
      out.push({ ...toMatch(row), name: row[0], wildcard: row[1] === 1, domain: row[4] });
      if (out.length >= limit) break;
    }
  }
  return out;
}
