#!/usr/bin/env node
// A small load test for ANTIMORA. No install needed (Node 20+).
//
//   LOAD_EMAIL=you@example.com LOAD_PASSWORD=... node scripts/load-test.mjs --api http://localhost:4000 --org <organization id> --site <website public key>
//
// Options: --seconds 20 (per phase)  --concurrency 20  --api <url>  --org <id>  --site <key>
// It signs in once, then runs two phases: (1) the public website calls (banner settings), each with a different
// made-up visitor address so the per-visitor rate limit does not hide the real speed, and (2) a mix of the pages
// a signed-in person opens most. It prints requests per second, the 50th, 95th and 99th percentile time, and the
// error rate for every call, and exits with an error when more than 1 percent of calls fail.
// Run it against a copy of your data, never against a customer's live site during working hours.
import { randomInt } from "node:crypto";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const API = (arg("api", process.env.LOAD_API ?? "http://localhost:4000")).replace(/\/+$/, "");
const ORG = arg("org", process.env.LOAD_ORG);
const SITE = arg("site", process.env.LOAD_SITE);
const SECONDS = Number(arg("seconds", "20"));
const CONC = Number(arg("concurrency", "20"));
const EMAIL = process.env.LOAD_EMAIL, PASSWORD = process.env.LOAD_PASSWORD;
if (!ORG || !EMAIL || !PASSWORD) { console.error("Set LOAD_EMAIL and LOAD_PASSWORD, and pass --org <organization id> (and --site <key> for the public calls)."); process.exit(2); }

async function token() {
  const r = await fetch(`${API}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
  const j = await r.json().catch(() => ({}));
  if (!j.accessToken) { console.error(`Sign-in failed (${r.status}). If this account uses two-step sign-in, use a test account without it.`); process.exit(2); }
  return j.accessToken;
}

const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : 0;
async function phase(name, calls, headersFor) {
  const stats = new Map(calls.map((c) => [c.name, { ms: [], err: 0, codes: {} }]));
  const end = Date.now() + SECONDS * 1000;
  const worker = async () => {
    while (Date.now() < end) {
      const c = calls[randomInt(calls.length)];
      const t0 = performance.now(); let code = 0;
      try { const r = await fetch(API + c.path, { headers: headersFor(), signal: AbortSignal.timeout(30000) }); code = r.status; await r.arrayBuffer(); } catch { code = 0; }
      const s = stats.get(c.name); s.ms.push(performance.now() - t0);
      s.codes[code] = (s.codes[code] ?? 0) + 1;
      if (code === 0 || code >= 500 || code === 429) s.err++;
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  console.log(`\n${name} (${CONC} at once, ${SECONDS} s)`);
  console.log("call".padEnd(34), "requests".padStart(9), "per s".padStart(7), "p50 ms".padStart(8), "p95 ms".padStart(8), "p99 ms".padStart(8), "errors".padStart(8));
  let total = 0, bad = 0;
  for (const [n, s] of stats) {
    const a = s.ms.sort((x, y) => x - y); total += a.length; bad += s.err;
    console.log(n.padEnd(34), String(a.length).padStart(9), (a.length / SECONDS).toFixed(1).padStart(7), pct(a, 50).toFixed(0).padStart(8), pct(a, 95).toFixed(0).padStart(8), pct(a, 99).toFixed(0).padStart(8), `${a.length ? ((s.err / a.length) * 100).toFixed(1) : "0.0"}%`.padStart(8), s.err ? JSON.stringify(s.codes) : "");
  }
  return { total, bad };
}

const fakeIp = () => `${randomInt(11, 223)}.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
const results = [];
if (SITE) results.push(await phase("Public website calls", [{ name: "banner settings", path: `/public/v1/w/${SITE}/config` }, { name: "cookie list", path: `/public/v1/w/${SITE}/cookies` }], () => ({ "x-forwarded-for": fakeIp() })));
else console.log("No --site given: skipping the public website calls.");
const tk = await token();
const o = `/api/v1/organizations/${ORG}`;
results.push(await phase("Signed-in pages", [
  { name: "readiness", path: `${o}/dpdp/readiness` }, { name: "privacy requests", path: `${o}/privacy/requests` }, { name: "grievances", path: `${o}/privacy/grievances` },
  { name: "report schedules", path: `${o}/report-schedules` }, { name: "audit report", path: `${o}/audit-pack?period=3m` }, { name: "members", path: `${o}/members` },
  { name: "automation", path: `${o}/automation` }, { name: "my sessions", path: `/api/v1/auth/sessions` }, { name: "who am I", path: `/api/v1/auth/me` },
], () => ({ authorization: `Bearer ${tk}` })));

const total = results.reduce((a, r) => a + r.total, 0), bad = results.reduce((a, r) => a + r.bad, 0);
const rate = total ? (bad / total) * 100 : 0;
console.log(`\n${total} requests, ${bad} failed (${rate.toFixed(2)}%). Target: below 1%.`);
process.exit(rate < 1 ? 0 : 1);
