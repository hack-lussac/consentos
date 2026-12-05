// ConsentOS on Render: one container runs everything.
//   1. Prepares the database (roles + migrations). Free Render services have no pre-deploy step, so it runs here.
//   2. Starts the API on 127.0.0.1:API_PORT and restarts it if it stops.
//   3. Runs the background workers. WORKER_MODE=rotate (default, fits the free plan's 512 MB) runs them one at a
//      time every WORKER_INTERVAL_MINUTES; WORKER_MODE=always keeps them all running (paid plans); off = none.
//   4. Listens on PORT as a small gateway: it only lets through requests that came via Vercel (they carry the
//      ORIGIN_SECRET header), and passes the visitor's real IP address on to the API.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, chmodSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";
import { fullEnv } from "./compose-env.mjs";
import { prepareDatabase } from "./prepare-database.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const API_DIR = path.join(ROOT, "apps/api");
const env = fullEnv();
const PORT = Number(process.env.PORT || 10000);
const API_PORT = Number(env.API_PORT);
const log = (who, m) => console.log(`[${who}] ${m}`);
let stopping = false;
let apiReady = false;
const children = new Set();

// ------------------------------------------------------------------------------------------------ processes
function run(name, args, extraEnv = {}) {
  const child = spawn(process.execPath, args, { cwd: API_DIR, env: { ...env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe"] });
  const tag = (s) => s.toString().split("\n").filter(Boolean).map((l) => `[${name}] ${l}`).join("\n") + "\n";
  child.stdout.on("data", (d) => process.stdout.write(tag(d)));
  child.stderr.on("data", (d) => process.stderr.write(tag(d)));
  children.add(child);
  child.on("exit", () => children.delete(child));
  return child;
}

/** The compiled file if the build produced one, otherwise the TypeScript source run through tsx. */
function entry(rel) {
  const js = path.join(API_DIR, "dist", rel.replace(/\.ts$/, ".js"));
  if (existsSync(js)) return [js];
  const ts = path.join(API_DIR, "src", rel);
  if (existsSync(ts)) return ["--import", "tsx", ts];
  return null;
}

function startApi(attempt = 0) {
  const memory = env.API_MAX_MEMORY_MB ? [`--max-old-space-size=${env.API_MAX_MEMORY_MB}`] : [];
  const child = run("api", [...memory, path.join(API_DIR, "dist/server.js")], { API_PORT: String(API_PORT) });
  const started = Date.now();
  child.on("exit", (code, signal) => {
    apiReady = false;
    if (stopping) return;
    const quick = Date.now() - started < 30_000;
    const wait = Math.min(60_000, quick ? 2_000 * 2 ** attempt : 2_000);
    log("supervisor", `API stopped (${signal ?? code}); restarting in ${wait / 1000} s`);
    setTimeout(() => startApi(quick ? attempt + 1 : 0), wait);
  });
}

async function waitForApi() {
  for (;;) {
    if (stopping) return;
    const ok = await new Promise((resolve) => {
      const req = http.get({ host: "127.0.0.1", port: API_PORT, path: "/health/live", timeout: 2000 }, (res) => { res.resume(); resolve(res.statusCode && res.statusCode < 500); });
      req.on("error", () => resolve(false)).on("timeout", () => { req.destroy(); resolve(false); });
    });
    if (ok) { if (!apiReady) log("supervisor", "API is up"); apiReady = true; }
    else apiReady = false;
    await new Promise((r) => setTimeout(r, ok ? 2_000 : 1_000));
  }
}

// ------------------------------------------------------------------------------------------------ workers
const WORKERS = [
  { name: "dsr-sla", file: "modules/privacy/dsr-sla-worker-main.ts" },
  { name: "webhooks", file: "modules/integrations/worker-main.ts" },
  { name: "breach", file: "modules/breaches/breach-worker-main.ts", once: "BREACH_WORKER_ONCE" },
  { name: "dpdp", file: "modules/dpdp/dpdp-worker-main.ts", once: "DPDP_WORKER_ONCE" },
  { name: "privacy-reminders", file: "modules/notifications/privacy-reminder-main.ts", once: "PRIVACY_REMINDERS_ONCE" },
  { name: "cookie-scans", file: "modules/cookies/cookie-scan-worker-main.ts" },
].filter((w) => !(env.WORKERS_DISABLED ?? "").split(",").map((s) => s.trim()).includes(w.name))
  .map((w) => ({ ...w, args: entry(w.file) })).filter((w) => {
    if (!w.args) log("supervisor", `worker ${w.name} not found in this version; skipped`);
    return Boolean(w.args);
  });

function workerMemory() { return env.WORKER_MAX_MEMORY_MB ? [`--max-old-space-size=${env.WORKER_MAX_MEMORY_MB}`] : []; }

function keepRunning(w, attempt = 0) {
  if (stopping) return;
  const started = Date.now();
  const child = run(w.name, [...workerMemory(), ...w.args]);
  child.on("exit", (code, signal) => {
    if (stopping) return;
    const quick = Date.now() - started < 30_000;
    if (quick && attempt >= 5) { log("supervisor", `worker ${w.name} keeps stopping (${signal ?? code}); giving up on it until the next deploy`); return; }
    setTimeout(() => keepRunning(w, quick ? attempt + 1 : 0), Math.min(60_000, 2_000 * 2 ** attempt));
  });
}

/** Runs one worker for a while: to completion when it has a run-once switch, otherwise for WORKER_SLICE_SECONDS. */
function runSlice(w) {
  return new Promise((resolve) => {
    const slice = Number(env.WORKER_SLICE_SECONDS || 60) * 1000;
    const child = run(w.name, [...workerMemory(), ...w.args], w.once ? { [w.once]: "1" } : {});
    const limit = setTimeout(() => child.kill("SIGTERM"), w.once ? Math.max(slice, 180_000) : slice);
    const hard = setTimeout(() => child.kill("SIGKILL"), (w.once ? Math.max(slice, 180_000) : slice) + 15_000);
    child.on("exit", () => { clearTimeout(limit); clearTimeout(hard); resolve(); });
  });
}

async function rotate() {
  const every = Number(env.WORKER_INTERVAL_MINUTES || 10) * 60_000;
  await new Promise((r) => setTimeout(r, 20_000)); // let the API settle first
  while (!stopping) {
    const t0 = Date.now();
    for (const w of WORKERS) {
      if (stopping) return;
      if (!apiReady) await new Promise((r) => setTimeout(r, 5_000));
      await runSlice(w);
    }
    log("supervisor", `worker round finished in ${Math.round((Date.now() - t0) / 1000)} s`);
    await new Promise((r) => setTimeout(r, Math.max(30_000, every - (Date.now() - t0))));
  }
}

// ------------------------------------------------------------------------------------------------ gateway
const SECRET = env.ORIGIN_SECRET ? Buffer.from(env.ORIGIN_SECRET) : null;
const secretOk = (v) => {
  if (!SECRET) return true;
  const got = Buffer.from(String(v ?? ""));
  return got.length === SECRET.length && timingSafeEqual(got, SECRET);
};
const firstIp = (v) => String(v ?? "").split(",")[0].trim();
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer"]);

const gateway = http.createServer((req, res) => {
  const url = req.url ?? "/";
  const health = url.startsWith("/health/");
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
  if (!health && !secretOk(req.headers["x-origin-secret"])) {
    const got = req.headers["x-origin-secret"];
    const fp = (v) => createHash("sha256").update(String(v)).digest("hex").slice(0, 8);
    log("gateway", `refused ${req.method} ${url.split("?")[0]}: secret ${got === undefined ? "MISSING" : `received (length ${String(got).length}, fingerprint ${fp(got)})`}; expected length ${SECRET ? SECRET.length : 0}, fingerprint ${SECRET ? fp(SECRET) : "-"}; via vercel: ${req.headers["x-vercel-id"] ? "yes" : "no"}`);
    return send(403, { title: "Forbidden", detail: "Use the ConsentOS app address, not this server's address." });
  }
  if (!apiReady && !health) return send(503, { title: "Starting", detail: "ConsentOS is starting up. Try again in a moment." });

  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && k !== "x-origin-secret") headers[k] = v;
  // Vercel tells us the visitor's address in x-real-ip; only trust it when the secret proved the request came via Vercel.
  const visitor = SECRET && req.headers["x-real-ip"] ? firstIp(req.headers["x-real-ip"]) : firstIp(req.headers["x-forwarded-for"]) || req.socket.remoteAddress;
  headers["x-forwarded-for"] = visitor;
  headers["x-forwarded-proto"] = "https";
  if (req.headers["x-forwarded-host"]) headers["x-forwarded-host"] = req.headers["x-forwarded-host"];

  const up = http.request({ host: "127.0.0.1", port: API_PORT, method: req.method, path: url, headers }, (r) => {
    const out = {};
    for (const [k, v] of Object.entries(r.headers)) if (!HOP.has(k)) out[k] = v;
    res.writeHead(r.statusCode ?? 502, out);
    r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) send(502, { title: "Unavailable", detail: "The API is restarting. Try again in a moment." }); else res.destroy(); });
  req.pipe(up);
});
gateway.keepAliveTimeout = 65_000; // longer than the load balancer's idle timeout
gateway.headersTimeout = 66_000;

// ------------------------------------------------------------------------------------------------ main
function shutdown(sig) {
  if (stopping) return;
  stopping = true;
  log("supervisor", `${sig}: stopping`);
  gateway.close();
  for (const c of children) c.kill("SIGTERM");
  setTimeout(() => { for (const c of children) c.kill("SIGKILL"); process.exit(0); }, 20_000).unref();
  const check = setInterval(() => { if (!children.size) { clearInterval(check); process.exit(0); } }, 200);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

async function main() {
  // Listen at once so Render sees the port; requests get "starting" until the API is up.
  await new Promise((r) => gateway.listen(PORT, "0.0.0.0", r));
  log("supervisor", `gateway on port ${PORT}${SECRET ? "" : " (WARNING: ORIGIN_SECRET not set, so anyone can reach the API directly)"}`);
  if (env.SKIP_DATABASE_PREPARE !== "1") await prepareDatabase(env);
  mkdirSync(env.DSR_EVIDENCE_DIR, { recursive: true });
  chmodSync(env.DSR_EVIDENCE_DIR, 0o700);
  startApi();
  void waitForApi();
  const mode = env.WORKER_MODE || "rotate";
  log("supervisor", `workers: ${WORKERS.map((w) => w.name).join(", ") || "none"} (mode ${mode})`);
  if (mode === "always") WORKERS.forEach((w) => keepRunning(w));
  else if (mode === "rotate") void rotate();
}
main().catch((e) => { console.error(`[supervisor] could not start: ${e.message}`); process.exit(1); });
