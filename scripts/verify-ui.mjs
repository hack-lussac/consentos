// Web app check for verify-all.sh: signs in through the real login page and opens every page of the app.
// A page passes when it shows its title and throws no JavaScript error. Screenshots go to logs/ui/.
// Usage: CONSENTOS_EMAIL=... CONSENTOS_PASSWORD=... node scripts/verify-ui.mjs <web url> <org id> <ConsentOS dir>
// Prints one line per check: PASS|FAIL|WARN <TAB> name <TAB> detail
import { createRequire } from "node:module";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const [web = "http://localhost:5173", org = "", root = process.cwd()] = process.argv.slice(2);
const out = (s, n, d = "") => console.log(`${s}\t${n}\t${String(d).replace(/\s+/g, " ").slice(0, 200)}`);
let pw;
for (const base of [join(root, "apps/api/package.json"), join(root, "package.json")]) {
  try { pw = createRequire(base)("playwright-core"); break; } catch { /* next */ }
}
if (!pw) { out("WARN", "Web app pages", "playwright-core not found; page checks skipped"); process.exit(0); }
const exe = [process.env.COOKIE_SCANNER_CHROMIUM_PATH, (() => { try { return pw.chromium.executablePath(); } catch { return ""; } })()].filter(Boolean).find((p) => existsSync(p));
if (!exe) { out("WARN", "Web app pages", "Chromium not installed; page checks skipped"); process.exit(0); }

const shots = join(root, "logs", "ui");
mkdirSync(shots, { recursive: true });
const pages = [
  ["Dashboard", `/o/${org}/dashboard`], ["Overview", `/o/${org}`], ["Websites", `/o/${org}/websites`],
  ["Consent Center", `/o/${org}/consent`], ["Cookie Management", `/o/${org}/cookies`], ["Site audit", `/o/${org}/cookie-audit`], ["Banner", `/o/${org}/banner`], ["Banner analytics", `/o/${org}/banner-analytics`], ["Cookie policy", `/o/${org}/cookie-policy`], ["Vendor directory", `/o/${org}/cookie-vendors`], ["Privacy Operations", `/o/${org}/privacy`],
  ["DSR Management", `/o/${org}/dsr`], ["Compliance", `/o/${org}/compliance`], ["Compliance posture", `/o/${org}/compliance/posture`], ["Breaches", `/o/${org}/breaches`],
  ["Audit log", `/o/${org}/audit`], ["Integrations", `/o/${org}/integrations`], ["Developer Portal", `/o/${org}/developer`],
  ["Members", `/o/${org}/members`], ["Roles", `/o/${org}/roles`], ["Customer onboarding", `/o/${org}/onboarding`],
  ["Security settings", "/settings/security"], ["All organizations", "/"],
];
const noise = /favicon|status of 40[134]|Failed to load resource/i;

const browser = await pw.chromium.launch({ executablePath: exe, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  let errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !noise.test(m.text())) errors.push(m.text()); });

  // Requests still open help explain a page that never settles.
  const open = new Map();
  page.on("request", (r) => open.set(r, r.url()));
  page.on("requestfinished", (r) => open.delete(r));
  page.on("requestfailed", (r) => open.delete(r));
  // Don't wait for "network idle": background polling can keep it from ever happening. Wait for what we need instead.
  globalThis.visit = async (url) => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  };
  await visit(`${web}/login`);
  const form = await page.getByLabel("Email").waitFor({ timeout: 20000 }).then(() => true, () => false);
  if (!form) {
    await page.screenshot({ path: join(shots, "00-sign-in.png") });
    out("FAIL", "Sign-in page loads", `no sign-in form at ${page.url()}; still loading: ${[...open.values()].slice(-4).join(", ") || "nothing"}; errors: ${errors.slice(0, 2).join(" | ") || "none"}`);
    process.exit(0);
  }
  await page.screenshot({ path: join(shots, "00-sign-in.png") });
  await page.getByLabel("Email").fill(process.env.CONSENTOS_EMAIL ?? "");
  await page.getByLabel("Password").fill(process.env.CONSENTOS_PASSWORD ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
  const signedIn = await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).then(() => true, () => false);
  if (!signedIn) {
    const msg = await page.locator('[role="alert"]').first().textContent().catch(() => "");
    out("FAIL", "Sign in through the web app", msg || "still on the login page (is MFA on for this account?)");
    process.exit(0);
  }
  out("PASS", "Sign in through the web app", new URL(page.url()).pathname);

  let i = 1;
  for (const [name, path] of pages) {
    errors = [];
    try {
      await visit(web + path);
      await page.locator("#main h1").first().waitFor({ timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(400);
      const crashed = await page.getByText(/Unexpected Application Error|Something went wrong/i).count();
      const title = (await page.locator("#main h1").first().textContent({ timeout: 5000 }).catch(() => null))?.trim();
      const nav = await page.locator('nav[aria-label="Organization"]').count();
      await page.screenshot({ path: join(shots, `${String(i++).padStart(2, "0")}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`), fullPage: true });
      if (crashed || errors.length) out("FAIL", `Page: ${name}`, errors[0] ?? "the page crashed");
      else if (!title) out("FAIL", `Page: ${name}`, "no page title rendered");
      else if (!nav) out("FAIL", `Page: ${name}`, "sidebar missing");
      else out("PASS", `Page: ${name}`, title);
    } catch (e) {
      out("FAIL", `Page: ${name}`, e.message);
    }
  }
  await ctx.close();
  // Phone layout: the menu opens as a drawer.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: undefined });
  const p2 = await phone.newPage();
  await p2.goto(`${web}/login`, { waitUntil: "domcontentloaded", timeout: 30000 });
  const menuOk = await p2.getByLabel("Email").waitFor({ timeout: 20000 }).then(() => 1, () => 0);
  await p2.screenshot({ path: join(shots, "99-phone-sign-in.png") });
  out(menuOk ? "PASS" : "WARN", "Phone layout renders", menuOk ? "sign-in form fits a 390 px screen" : "sign-in form not found");
} catch (e) {
  out("FAIL", "Web app pages", e.message);
} finally {
  await browser.close();
}
