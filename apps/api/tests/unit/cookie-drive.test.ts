import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { driveScan, scannerInternals } from "../../src/modules/cookies/browser-scanner.js";

/** Set COOKIE_BROWSER_TESTS=1 to run (about a minute). A small local website with a consent banner, three pages and tracking, in a "good" and a "bad" version. Needs Chromium: skipped when it isn't installed. */
type Variant = "good" | "bad" | "nobanner";
const page = (v: Variant, body: string, extraHead = "") => `<!doctype html><html><head><title>t</title>${extraHead}</head><body>${body}
<nav><a href="/login">Log in</a> <a href="/blog/a">Blog</a> <a href="/blog/b">More blog</a> <a href="/logout">Log out</a> <a href="/shop/cart">Cart</a></nav>
${v === "nobanner" ? "" : `<div class="cos-banner"><button class="cos-primary" onclick="accept()">Accept all</button></div>`}
<script>
function accept(){ document.cookie="_ga=GA1; path=/; max-age=63072000"; document.cookie="_fbp=fb; path=/; max-age=7776000"; localStorage.setItem("_ga_x","1"); fetch("https://www.google-analytics.com/g/collect?v=2",{mode:"no-cors"}).catch(()=>{}); document.querySelector(".cos-banner").remove(); }
window.ConsentOS = { withdrawConsent: async function(){ ${"${WITHDRAW}"} } };
${v === "nobanner" ? `document.cookie="_ga=GA1; path=/";` : ""}
</script></body></html>`;

let server: Server, base = "";
const state: { variant: Variant } = { variant: "good" };
const available = await (async () => {
  process.env.COOKIE_SCANNER_CHROMIUM_PATH ??= "";
  const pw = await scannerInternals.loadPlaywright();
  return !!pw && !!scannerInternals.chromiumPath(pw);
})().catch(() => false);

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? "/";
    const v = state.variant;
    res.setHeader("Content-Type", "text/html");
    if (url.startsWith("/login")) res.setHeader("Set-Cookie", "login_sess=1; Path=/; HttpOnly");
    if (url.startsWith("/shop")) res.setHeader("Set-Cookie", "cart_token=1; Path=/");
    const withdraw = v === "good" ? `document.cookie="_ga=; path=/; max-age=0"; document.cookie="_fbp=; path=/; max-age=0"; localStorage.clear(); localStorage.setItem("consentos_off","1");` : `return;`;
    res.end(page(v, `<h1>${url}</h1>`).replace("${WITHDRAW}", withdraw));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
});
afterAll(() => { server?.close(); });

async function run(variant: Variant, opts: { extraPages: number; withdraw: boolean }) {
  state.variant = variant;
  const pw = (await scannerInternals.loadPlaywright())!;
  const browser = await pw.chromium.launch({ headless: true, executablePath: scannerInternals.chromiumPath(pw)!, args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    // Pretend the tracking service answers, without touching the internet.
    await context.route(/google-analytics\.com/, (r) => r.fulfill({ status: 204, body: "" }));
    return await driveScan(await context.newPage(), context, base, { ...opts, deadline: Date.now() + 80_000 });
  } finally { await browser.close(); }
}

describe.skipIf(!available || !process.env.COOKIE_BROWSER_TESTS)("driveScan (real browser, local site)", () => {
  it("visits extra pages and finds the cookies they set; sign-out links are not followed", async () => {
    const r = await run("good", { extraPages: 3, withdraw: false });
    expect(r.consentAction).toBe("ACCEPTED");
    expect(r.pagesScanned).toBe(4);
    const names = r.cookies.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(["login_sess", "cart_token", "_ga", "_fbp"]));
    expect(r.withdrawal.status).toBe("NOT_RUN");
  }, 60_000);
  it("with 0 extra pages only the home page is scanned", async () => {
    const r = await run("good", { extraPages: 0, withdraw: false });
    expect(r.pagesScanned).toBe(1);
    expect(r.cookies.map((c) => c.name)).not.toContain("login_sess");
  }, 40_000);
  it("separates what loaded before and after consent, including storage and tracker requests", async () => {
    const r = await run("good", { extraPages: 0, withdraw: false });
    const ga = r.cookies.find((c) => c.name === "_ga")!;
    expect(ga.phase).toBe("POST_CONSENT");
    expect(r.trackers.find((t) => t.kind === "STORAGE" && t.name === "_ga_x")?.phase).toBe("POST_CONSENT");
    expect(r.trackers.some((t) => t.vendor === "Google Analytics" && t.phase === "POST_CONSENT")).toBe(true);
  }, 40_000);
  it("passes a site whose withdrawal really removes tracking", async () => {
    const r = await run("good", { extraPages: 0, withdraw: true });
    expect(r.withdrawal.status).toBe("WITHDRAWN");
    expect(r.withdrawal.method).toMatch(/ANTIMORA/);
    expect(r.withdrawal.cookiesAfter.map((c) => c.name)).not.toContain("_ga");
    expect(r.withdrawal.cookiesAfter.map((c) => c.name)).not.toContain("_fbp");
  }, 60_000);
  it("catches a site whose withdrawal does nothing", async () => {
    const r = await run("bad", { extraPages: 0, withdraw: true });
    expect(r.withdrawal.status).toBe("WITHDRAWN");
    expect(r.withdrawal.cookiesAfter.map((c) => c.name)).toEqual(expect.arrayContaining(["_ga", "_fbp"]));
  }, 60_000);
  it("treats everything as set without consent when there is no banner", async () => {
    const r = await run("nobanner", { extraPages: 1, withdraw: true });
    expect(r.consentAction).toBe("NO_BANNER_FOUND");
    expect(r.cookies.every((c) => c.phase === "PRE_CONSENT")).toBe(true);
    expect(r.withdrawal.status).toBe("NOT_RUN");
  }, 40_000);
});
