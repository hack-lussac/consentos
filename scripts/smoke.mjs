#!/usr/bin/env node
// ANTIMORA smoke test: a few minutes of "does the whole thing still work?" against a running API (and web app).
//
//   node scripts/smoke.mjs                                   checks the public parts only
//   API=https://your-api.onrender.com WEB=https://your-app.vercel.app node scripts/smoke.mjs
//   SMOKE_EMAIL=you@x.com SMOKE_PASSWORD='...' node scripts/smoke.mjs      also signs in and checks your organization
//
// It only reads (no data is created) and never prints passwords or tokens. Exit code 1 if anything fails.
const API = (process.env.API ?? "http://localhost:4000").replace(/\/+$/, "");
const WEB = (process.env.WEB ?? "").replace(/\/+$/, "");
const EMAIL = process.env.SMOKE_EMAIL; const PASSWORD = process.env.SMOKE_PASSWORD;
let failed = 0; let passed = 0;
const get = async (url, init) => { const t = Date.now(); try { const r = await fetch(url, { ...init, signal: AbortSignal.timeout(45_000) }); return { r, ms: Date.now() - t }; } catch (e) { return { err: e, ms: Date.now() - t }; } };
async function check(name, fn) {
  try { const note = await fn(); passed++; console.log(`  ok    ${name}${note ? ` (${note})` : ""}`); }
  catch (e) { failed++; console.log(`  FAIL  ${name}: ${e instanceof Error ? e.message : e}`); }
}
const must = (c, m) => { if (!c) throw new Error(m); };

console.log(`API ${API}${WEB ? `   Web ${WEB}` : ""}`);
await check("API is up", async () => { const x = await get(`${API}/health/live`); must(x.r?.ok, x.err ? `no answer (${x.err.cause?.code ?? x.err.message})` : `status ${x.r.status}`); return `${x.ms} ms`; });
await check("API reaches its database and cache", async () => { const x = await get(`${API}/health/ready`); must(x.r?.ok, `status ${x.r?.status ?? "none"}`); });
await check("Plans are published", async () => { const x = await get(`${API}/public/v1/plans`); must(x.r?.ok, `status ${x.r?.status ?? "none"}`); const d = await x.r.json(); must(Array.isArray(d.plans) && d.plans.length >= 4, "fewer than 4 plans"); return `${d.plans.length} plans`; });
await check("Background worker is running", async () => { const x = await get(`${API}/api/v1/health/background`); must(x.r?.ok, x.r ? `status ${x.r.status}: scans, reminders and automation are not running` : "no answer"); });
await check("Protected routes refuse anonymous callers", async () => { const x = await get(`${API}/api/v1/organizations`); must(x.r?.status === 401, `expected 401, got ${x.r?.status ?? "none"}`); });
await check("Sign-in refuses a wrong password", async () => {
  const x = await get(`${API}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "nobody@example.invalid", password: "wrong-password-123" }) });
  must(x.r && x.r.status >= 400 && x.r.status < 500, `expected a 4xx, got ${x.r?.status ?? "none"}`);
});
if (WEB) {
  for (const [path, needle] of [["/", "<div id=\"root\""], ["/login", "<div id=\"root\""], ["/pricing", "<div id=\"root\""], ["/terms", "<div id=\"root\""], ["/privacy-policy", "<div id=\"root\""], ["/dpa", "<div id=\"root\""]]) {
    await check(`Web app serves ${path}`, async () => { const x = await get(`${WEB}${path}`); must(x.r?.ok, `status ${x.r?.status ?? "none"}`); must((await x.r.text()).includes(needle), "not the app's page"); });
  }
  await check("Web app sends security headers", async () => { const x = await get(`${WEB}/`); must(x.r?.ok, "no page"); must(x.r.headers.get("content-security-policy"), "no Content-Security-Policy"); must(x.r.headers.get("x-content-type-options"), "no X-Content-Type-Options"); });
}
if (EMAIL && PASSWORD) {
  let token; let orgId;
  await check("Sign in", async () => {
    const x = await get(`${API}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
    must(x.r?.ok, `status ${x.r?.status ?? "none"} (a code-based second step isn't supported here; use an account without it)`);
    const d = await x.r.json(); token = d.accessToken; must(token, "no access token (is two-step sign-in on?)");
  });
  const auth = () => ({ headers: { authorization: `Bearer ${token}` } });
  if (token) await check("List organizations", async () => {
    const x = await get(`${API}/api/v1/organizations`, auth()); must(x.r?.ok, `status ${x.r?.status}`);
    const d = await x.r.json(); const list = d.data ?? d; must(list.length > 0, "the account has no organization"); orgId = list[0].id; return `${list.length}`;
  });
  if (orgId) {
    let siteId;
    await check("Websites load", async () => { const x = await get(`${API}/api/v1/organizations/${orgId}/websites`, auth()); must(x.r?.ok, `status ${x.r?.status ?? "none"}`); const d = await x.r.json(); siteId = d.data?.[0]?.id; return `${d.data?.length ?? 0}`; });
    const pages = [["Vendors", "vendors"], ["Privacy requests", "privacy/requests"], ["Billing", "billing"], ["Audit log", "audit-logs"]];
    if (siteId) pages.unshift(["Cookies", `websites/${siteId}/cookies`]);
    for (const [name, path] of pages) {
      await check(`${name} load`, async () => { const x = await get(`${API}/api/v1/organizations/${orgId}/${path}`, auth()); must(x.r && (x.r.ok || x.r.status === 403), `status ${x.r?.status ?? "none"}`); return x.r.ok ? `${x.ms} ms` : "no access"; });
    }
  }
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
