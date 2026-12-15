import { describe, expect, it } from "vitest";
import { cookieHealth, lifetimeDays, pickExtraPages, suggestCookie, suggestNote, type HealthInput } from "../../src/modules/cookies/cookie-sense.js";

describe("lifetimeDays", () => {
  it("reads the durations the scanner writes", () => {
    expect(lifetimeDays("Session")).toBe(0);
    expect(lifetimeDays("2 years")).toBe(730);
    expect(lifetimeDays("13 months")).toBe(390);
    expect(lifetimeDays("90 days")).toBe(90);
    expect(lifetimeDays("3600 seconds")).toBe(0);
  });
  it("reads an HTTP date and gives up on nonsense", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(lifetimeDays("Fri, 01 May 2026 00:00:00 GMT", now)).toBe(120);
    expect(lifetimeDays("whenever", now)).toBeNull();
    expect(lifetimeDays("", now)).toBeNull();
  });
});
describe("suggestCookie", () => {
  it("guesses from the name, with how sure it is", () => {
    expect(suggestCookie("my_session_id", { thirdParty: false, lifetime: 0 })).toMatchObject({ category: "NECESSARY", confidence: "medium" });
    expect(suggestCookie("site_lang", { thirdParty: false, lifetime: 365 })?.category).toBe("FUNCTIONAL");
    expect(suggestCookie("adid_track", { thirdParty: true, lifetime: 30 })?.category).toBe("ADVERTISING");
    expect(suggestCookie("visitor_uid", { thirdParty: false, lifetime: 100 })).toMatchObject({ category: "ANALYTICS", confidence: "low" });
  });
  it("is more careful with a third-party 'session' cookie", () => {
    expect(suggestCookie("sess", { thirdParty: true, lifetime: 0 })?.confidence).toBe("low");
  });
  it("calls a long third-party cookie advertising, low confidence", () => {
    expect(suggestCookie("zq9", { thirdParty: true, lifetime: 365 })).toMatchObject({ category: "ADVERTISING", confidence: "low" });
  });
  it("makes no guess for a plain first-party mystery", () => { expect(suggestCookie("zq9", { thirdParty: false, lifetime: 365 })).toBeNull(); });
});
describe("pickExtraPages", () => {
  const hrefs = ["https://x.com/", "https://x.com/blog/a", "https://x.com/login", "https://x.com/logout", "https://other.com/cart", "https://x.com/file.pdf", "https://x.com/checkout?x=1#top", "mailto:a@b.c", "/pricing", "https://x.com/login"];
  it("keeps the same site, skips files and sign-out links, and prefers the pages that set cookies", () => {
    expect(pickExtraPages(hrefs, "https://x.com/", 3)).toEqual(["https://x.com/blog/a", "https://x.com/login", "https://x.com/checkout"]);
  });
  it("does not spend the whole budget on one section", () => {
    expect(pickExtraPages(["/blog/a", "/blog/b", "/blog/c", "/login"], "https://x.com/", 2)).toEqual(["https://x.com/blog/a", "https://x.com/login"]);
  });
  it("respects the limit, and 0 means none", () => {
    expect(pickExtraPages(hrefs, "https://x.com/", 1)).toHaveLength(1);
    expect(pickExtraPages(hrefs, "https://x.com/", 0)).toEqual([]);
    expect(pickExtraPages(hrefs, "not a url", 3)).toEqual([]);
  });
});
const base: HealthInput = { total: 10, violations: 0, review: 0, unclassified: 0, suggestions: 0, longLived: 0, insecure: 0, stale: 0, daysSinceScan: 2, scheduleOn: true,
  drift: { added: 0, removed: 0, changed: 0, published: true }, pendingReviews: 0, trackersBeforeConsent: 0, withdrawal: "WITHDRAWN_OK", withdrawalRemaining: 0 };
describe("cookieHealth", () => {
  it("scores a clean site 100", () => { expect(cookieHealth(base).score).toBe(100); });
  it("takes off more for serious problems", () => {
    const a = cookieHealth({ ...base, violations: 2 }).score, b = cookieHealth({ ...base, stale: 2 }).score;
    expect(a).toBe(70); expect(b).toBe(96);
  });
  it("flags an unpublished or out-of-date policy", () => {
    expect(cookieHealth({ ...base, drift: { added: 1, removed: 0, changed: 0, published: true } }).items.find((x) => x.key === "policy")?.severity).toBe("warning");
    expect(cookieHealth({ ...base, drift: { added: 1, removed: 0, changed: 0, published: false } }).items.find((x) => x.key === "policy")?.severity).toBe("serious");
  });
  it("says to run a scan when there is nothing yet", () => { expect(cookieHealth({ ...base, total: 0 }).items[0]!.key).toBe("no_scan"); });
  it("never goes below 0", () => { expect(cookieHealth({ ...base, violations: 5, unclassified: 5, longLived: 5, insecure: 5, stale: 5, daysSinceScan: 90, pendingReviews: 3, drift: { added: 3, removed: 0, changed: 0, published: false } }).score).toBeGreaterThanOrEqual(0); });
});
describe("suggestNote", () => {
  it("writes a short change note", () => {
    const n = suggestNote({ added: [{ name: "_ga", category: "ANALYTICS" }], removed: [{ name: "old" }], changed: [{ name: "x", category: "ADVERTISING", previousCategory: "ANALYTICS" }] });
    expect(n).toContain("Added 1 cookie (_ga)"); expect(n).toContain("Removed 1 (old)"); expect(n).toContain("x: analytics to advertising");
  });
  it("is empty when nothing changed", () => { expect(suggestNote({ added: [], removed: [], changed: [] })).toBe(""); });
});

import { driftCounts } from "../../src/modules/cookies/cookie-sense.js";
import { buildPolicy } from "../../src/modules/cookies/cookie-policy-text.js";

describe("health: trackers and withdrawal", () => {
  const find = (h: ReturnType<typeof cookieHealth>, k: string) => h.items.find((x) => x.key === k)!;
  it("flags tracking pixels before consent as serious", () => {
    const h = cookieHealth({ ...base, trackersBeforeConsent: 2, withdrawal: "WITHDRAWN_OK" });
    expect(find(h, "trackers").severity).toBe("serious"); expect(h.score).toBe(70);
  });
  it("a withdrawal that doesn't stop tracking is serious; one that works is good", () => {
    expect(find(cookieHealth({ ...base, withdrawal: "FAILED", withdrawalRemaining: 3 }), "withdrawal")).toMatchObject({ severity: "serious", ok: false });
    expect(find(cookieHealth({ ...base, withdrawal: "WITHDRAWN_OK" }), "withdrawal")).toMatchObject({ severity: "good", ok: true });
  });
  it("is honest when it couldn't test, or hasn't", () => {
    expect(find(cookieHealth({ ...base, withdrawal: "NO_CONTROL" }), "withdrawal").title).toMatch(/could not be tested/);
    expect(find(cookieHealth({ ...base, withdrawal: null }), "withdrawal").title).toMatch(/hasn't been tested/);
  });
  it("a clean, fully tested site still scores 100", () => { expect(cookieHealth({ ...base, trackersBeforeConsent: 0, withdrawal: "WITHDRAWN_OK" }).score).toBe(100); });
});
describe("driftCounts", () => {
  const c = (name: string, category = "ANALYTICS") => ({ name, domain: "x.com", path: "/", category });
  it("counts what changed and gives the same fingerprint for the same drift", () => {
    const a = driftCounts([c("a"), c("b")], [c("a", "ADVERTISING"), c("c")]);
    expect(a).toMatchObject({ added: 1, removed: 1, changed: 1 });
    expect(driftCounts([c("b"), c("a")], [c("c"), c("a", "ADVERTISING")]).fingerprint).toBe(a.fingerprint);
    expect(driftCounts([c("a")], [c("a")])).toMatchObject({ added: 0, removed: 0, changed: 0 });
  });
});
describe("buildPolicy", () => {
  const input = { siteName: "Kettle & Leaf", orgName: "Acme <Ltd>", version: 3, date: "2026-12-15",
    cookies: [{ name: "sid", domain: "k.com", category: "NECESSARY", provider: null, purpose: "Keeps you signed in", duration: "Session" }, { name: "_ga", domain: ".k.com", category: "ANALYTICS", provider: "Google Analytics", purpose: "Counts visits | stats", duration: "2 years" }],
    trackers: [{ kind: "PIXEL", name: "Meta Pixel", host: "facebook.com", vendor: "Meta Pixel", category: "ADVERTISING" }] };
  it("writes every section, the cookie tables and the third parties", () => {
    const { markdown, html } = buildPolicy(input);
    expect(markdown).toContain("# Cookie policy for Kettle & Leaf");
    expect(markdown).toContain("version 3");
    expect(markdown).toContain("| sid | k.com | Keeps you signed in | Session |");
    expect(markdown).toContain("Counts visits / stats");          // a pipe in the text can't break the table
    expect(markdown).toContain("Google Analytics, Meta Pixel");
    expect(markdown).toContain("withdrawing your consent is as easy as giving it");
    expect(html).toContain("<table>");
  });
  it("escapes HTML in names", () => {
    const { html } = buildPolicy({ ...input, orgName: "<script>alert(1)</script>" });
    expect(html).not.toContain("<script>"); expect(html).toContain("&lt;script&gt;");
  });
  it("says so when there are no cookies", () => { expect(buildPolicy({ ...input, cookies: [], trackers: [] }).markdown).toContain("do not currently use any cookies"); });
});
