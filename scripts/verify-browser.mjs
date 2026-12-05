// Browser part of verify-all.sh: opens the demo shop in headless Chromium like a first-time visitor
// and checks the banner, blocking before consent, Accept all, withdraw and the cookie policy page.
// Usage: node scripts/verify-browser.mjs <shop url> <ConsentOS dir>
// Prints one line per check: PASS|FAIL|WARN <TAB> name <TAB> detail
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";

const [shop = "http://localhost:8080", root = process.cwd()] = process.argv.slice(2);
const out = (status, name, detail = "") => console.log(`${status}\t${name}\t${String(detail).replace(/\s+/g, " ").slice(0, 200)}`);
const TRACKERS = ["_ga", "_ga_DEMO123", "_fbp"];

let pw;
for (const base of [join(root, "apps/api/package.json"), join(root, "package.json")]) {
  try { pw = createRequire(base)("playwright-core"); break; } catch { /* try next */ }
}
if (!pw) { out("WARN", "Browser test", "playwright-core not found in apps/api; browser checks skipped"); process.exit(0); }

const candidates = [process.env.COOKIE_SCANNER_CHROMIUM_PATH, (() => { try { return pw.chromium.executablePath(); } catch { return ""; } })()].filter(Boolean);
const executablePath = candidates.find((p) => existsSync(p));
if (!executablePath) { out("WARN", "Browser test", "Chromium not installed (npx playwright-core install chromium); browser checks skipped"); process.exit(0); }

const browser = await pw.chromium.launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  // Headless Chromium has no GPU: WebGL warnings from the embedded map are noise, not shop errors.
  page.on("pageerror", (e) => { if (!/WebGL|requestedAttributes/i.test(e.message)) errors.push(e.message); });
  const names = async () => (await ctx.cookies(shop)).map((c) => c.name);
  const text = async (sel) => (await page.locator(sel).first().textContent({ timeout: 3000 }).catch(() => "")) ?? "";

  await page.goto(shop, { waitUntil: "domcontentloaded", timeout: 20000 });
  const accept = page.getByRole("button", { name: "Accept all" });
  const shown = await accept.waitFor({ state: "visible", timeout: 15000 }).then(() => true, () => false);
  const demoError = await page.evaluate(() => window.demoError ?? "").catch(() => "");
  out(shown ? "PASS" : "FAIL", "Banner shows on first visit", shown ? "Accept all button visible" : demoError || errors[0] || "no banner within 15 s");
  if (!shown) process.exit(0);

  await page.waitForTimeout(1500);
  const before = await names();
  const early = before.filter((n) => TRACKERS.includes(n));
  out(early.length ? "FAIL" : "PASS", "No trackers before consent", early.length ? `set early: ${early.join(", ")}` : `cookies: ${before.join(", ") || "none"}`);
  const mapBefore = await page.locator("iframe[data-consentos-src]").first().getAttribute("src").catch(() => null);
  const mapBlocked = !mapBefore || mapBefore === "about:blank";
  out(mapBlocked ? "PASS" : "FAIL", "Map blocked before consent", mapBlocked ? "placeholder shown" : `iframe loaded early: ${mapBefore}`);

  await accept.click();
  await page.waitForTimeout(3000);
  const after = await names();
  const missing = TRACKERS.filter((n) => !after.includes(n));
  out(missing.length ? "FAIL" : "PASS", "Accept all loads trackers", missing.length ? `missing: ${missing.join(", ")}` : TRACKERS.join(", "));
  const gcm = await text("#gcm");
  out(/granted/.test(gcm) ? "PASS" : "FAIL", "Google Consent Mode updated", gcm || "no consent update in dataLayer");
  const mapAfter = await page.locator("iframe[data-consentos-src], iframe[src*='openstreetmap']").first().getAttribute("src").catch(() => null);
  out(mapAfter ? "PASS" : "WARN", "Map loads after consent", mapAfter ? "iframe src set" : "iframe still blocked");

  // Next page view: the choice is remembered, the trackers run straight away and no banner shows.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  const bannerAgain = await page.locator("[data-consentos-banner]").count();
  const ranAgain = await page.evaluate(() => Boolean(window.demoFeatures && window.demoFeatures.analytics && window.demoFeatures.advertising)).catch(() => false);
  out(!bannerAgain && ranAgain ? "PASS" : "FAIL", "Choice remembered on the next page", !bannerAgain && ranAgain ? "no banner, tags ran" : `banner shown: ${bannerAgain > 0}, tags ran: ${ranAgain}`);

  await page.evaluate(() => window.ConsentOS.withdrawConsent());
  await page.waitForTimeout(3000);
  const left = (await names()).filter((n) => TRACKERS.includes(n));
  out(left.length ? "FAIL" : "PASS", "Withdraw removes trackers", left.length ? `still set: ${left.join(", ")} (the SDK removes cookies the last scan found; run a scan)` :"tracker cookies removed");

  const policy = await ctx.newPage();
  await policy.goto(new URL("/cookie-policy.html", shop).href, { waitUntil: "domcontentloaded", timeout: 20000 });
  await policy.waitForTimeout(4000);
  const rows = await policy.locator("#cookie-table tr").count();
  out(rows > 1 ? "PASS" : "FAIL", "Cookie policy table", rows > 1 ? `${rows - 1} rows` : (await policy.locator("#cookie-table").textContent()) || "empty");

  out(errors.length ? "WARN" : "PASS", "No JavaScript errors on the shop", errors.slice(0, 2).join(" | "));
} catch (e) {
  out("FAIL", "Browser test", e.message);
} finally {
  await browser.close();
}
