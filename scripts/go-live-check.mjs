#!/usr/bin/env node
// ConsentOS go-live readiness check. Read-only: it changes nothing.
//   node scripts/go-live-check.mjs            # checks ./.env and this installation
//   node scripts/go-live-check.mjs --env .env.production
// Exit code 1 when there are blockers. Secret values are never printed.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const envArg = process.argv.indexOf("--env");
const ENV_FILE = path.resolve(ROOT, envArg > 0 ? process.argv[envArg + 1] : ".env");
const color = process.stdout.isTTY ? (c, s) => `\x1b[${c}m${s}\x1b[0m` : (_c, s) => s;
const results = [];
const add = (group, level, title, fix = "") => results.push({ group, level, title, fix });
const FAIL = "FAIL", WARN = "WARN", PASS = "PASS";

// --------------------------------------------------------------------------- read .env
if (!existsSync(ENV_FILE)) { console.error(`No env file at ${ENV_FILE}`); process.exit(2); }
const env = {};
for (const line of readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const sha = (v) => createHash("sha256").update(v).digest("hex");
const b64len = (v) => { try { return Buffer.from(v ?? "", "base64").length; } catch { return 0; } };
const isLocal = (u) => /\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:|\/|$)/.test(u ?? "");

// Fingerprints of secrets that were pasted into a support chat while setting up this development copy.
// They are fine for local testing but must never be used in production.
const SHARED = new Set([
  "49456e07dbad1a69d25079faa03981b56e385bbab3d07137ac2c808b6150a18f", "711c7d2459cb81b0e5480e82805434514fb1577806601670c6b4ac17515d2a6d",
  "3da783aa85a792e1c60b8ddcfadc071c5da1aa13579dfb009da1edc9126eb417", "632b35222e8f2b90cd62cc4b5b53848b6e016a81b3a7669350480a681c5139a1",
  "513e6e957215946f53bbe252fc460130500a45d48cb0a0c46dc628c179a92bcf", "2bdd70f3bcac6e4745be4ffd1b5a169da54f8ff6b638ddf2455aa682f041e367",
  "71c66d5c8de8d098efa24d6023d1e5a237f0ea4649db5a4c6bdc68c17b194ec5", "a3d8e22cc2d7e0d9c1c063ce91694164c48395aa2320ea283ae48f382ef27d34",
  "943925518e790ba3123500319e00cd56ca5e052c84eecb0896daf422490d453e",
]);

// --------------------------------------------------------------------------- 1. environment
const G1 = "Environment";
const placeholders = Object.keys(env).filter((k) => /<[^>]+>/.test(env[k]));
for (const k of placeholders) add(G1, FAIL, `${k} still has a placeholder (${/<[^>]+>/.exec(env[k])[0]})`, "Fill in the real value.");
env.NODE_ENV === "production"
  ? add(G1, PASS, "NODE_ENV=production")
  : add(G1, FAIL, `NODE_ENV is "${env.NODE_ENV ?? "unset"}"`, "Set NODE_ENV=production. The API then refuses unsafe settings at start-up (http URLs, console email, Redis without TLS) and hides the OpenAPI docs.");
for (const key of ["PUBLIC_WEB_URL", "WEB_ORIGIN"]) {
  const values = (env[key] ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  if (!values.length) add(G1, FAIL, `${key} is not set`, `Set ${key} to your https web address.`);
  else if (values.some((v) => !v.startsWith("https://") || isLocal(v))) add(G1, FAIL, `${key} is not a public https address (${values.join(", ")})`, `Use your real domain, e.g. https://app.yourdomain.com.`);
  else add(G1, PASS, `${key} uses https`);
}
placeholders.includes("REDIS_URL") ? null : ((env.REDIS_URL ?? "").startsWith("rediss://") || (env.REDIS_PRIVATE_NETWORK === "true" && /^redis:\/\/([^@/]*@)?[^.:/]+(:\d+)?\/?$/.test(env.REDIS_URL ?? "")))
  ? add(G1, PASS, "Redis uses TLS (rediss://)")
  : add(G1, FAIL, "Redis connection is not encrypted (redis://)", "Use a managed Redis with TLS and a password: REDIS_URL=rediss://:<password>@host:6380.");
for (const key of ["DATABASE_URL", "DATABASE_MIGRATION_URL", "DATABASE_PLATFORM_READER_URL"]) {
  const v = env[key];
  if (!v) { add(G1, key === "DATABASE_URL" ? FAIL : WARN, `${key} is not set`); continue; }
  if (placeholders.includes(key)) continue;
  let pw = "", host = "";
  try { const u = new URL(v); pw = decodeURIComponent(u.password); host = u.hostname; } catch { add(G1, FAIL, `${key} is not a valid URL`); continue; }
  if (!pw || /change_me|password|postgres/i.test(pw) || pw.length < 24) add(G1, FAIL, `${key} has a weak or placeholder password`, "Generate one with: openssl rand -hex 24");
  else if (SHARED.has(sha(pw))) add(G1, FAIL, `${key} password was shared outside this server`, "Generate a new one for production: openssl rand -hex 24");
  else if (!isLocal(`//${host}`) && !/sslmode=(require|verify-full|verify-ca)/.test(v)) add(G1, WARN, `${key} connects to ${host} without requiring TLS`, "Append ?sslmode=require (or verify-full) to the URL.");
  else add(G1, PASS, `${key} password looks strong`);
}
(env.LOG_LEVEL === "debug" || env.LOG_LEVEL === "trace")
  ? add(G1, WARN, `LOG_LEVEL=${env.LOG_LEVEL} is very verbose`, "Use LOG_LEVEL=info in production.")
  : add(G1, PASS, `LOG_LEVEL=${env.LOG_LEVEL ?? "info"}`);
add(G1, Number(env.TRUST_PROXY_HOPS ?? 0) > 0 ? PASS : WARN,
  `TRUST_PROXY_HOPS=${env.TRUST_PROXY_HOPS ?? 0}`, Number(env.TRUST_PROXY_HOPS ?? 0) > 0 ? "" : "Behind an HTTPS reverse proxy or load balancer set this to 1, so rate limits see real client IPs.");

// --------------------------------------------------------------------------- 2. email
const G2 = "Email";
if (placeholders.includes("RESEND_API_KEY")) { /* reported above */ }
else if (env.EMAIL_TRANSPORT !== "resend") add(G2, FAIL, `EMAIL_TRANSPORT=${env.EMAIL_TRANSPORT ?? "console"}: emails are only printed to the log`, "Create a Resend account, verify your domain (SPF + DKIM records), then set EMAIL_TRANSPORT=resend and RESEND_API_KEY.");
else if (!env.RESEND_API_KEY) add(G2, FAIL, "RESEND_API_KEY is missing");
else add(G2, PASS, "Email is sent through Resend");
/@.*\.(local|example|test|invalid)$|localhost/i.test(env.EMAIL_FROM ?? "no-reply@consentos.local")
  ? add(G2, FAIL, `EMAIL_FROM is "${env.EMAIL_FROM ?? "no-reply@consentos.local"}", not a real domain`, "Use an address on your verified domain, e.g. no-reply@yourdomain.com.")
  : add(G2, PASS, `EMAIL_FROM is ${env.EMAIL_FROM}`);

// --------------------------------------------------------------------------- 3. secrets
const G3 = "Secrets";
const keys32 = ["MFA_ENCRYPTION_KEY", "SUBJECT_REF_KEY", "DSR_EVIDENCE_KEY", "CONSENTOS_INTEGRATION_ENCRYPTION_KEY"];
const all = ["JWT_SIGNING_KEY", "PASSWORD_PEPPER", ...keys32];
const shared = [];
for (const key of all) {
  const v = env[key];
  if (!v) { add(G3, FAIL, `${key} is not set`); continue; }
  if (key === "JWT_SIGNING_KEY" && !Buffer.from(v, "base64").toString("utf8").includes("PRIVATE KEY")) { add(G3, FAIL, `${key} is not a base64 PEM private key`); continue; }
  if (key === "PASSWORD_PEPPER" && b64len(v) < 32) { add(G3, FAIL, `${key} is shorter than 32 bytes`); continue; }
  if (keys32.includes(key) && b64len(v) !== 32) { add(G3, FAIL, `${key} does not decode to 32 bytes`); continue; }
  if (SHARED.has(sha(v))) { shared.push(key); continue; }
  add(G3, PASS, `${key} is set and unique to this server`);
}
if (shared.length) add(G3, FAIL, `${shared.length} secret(s) were shared outside this server: ${shared.join(", ")}`,
  "Fine for this development copy, and do not change them here (passwords, MFA, evidence and webhook secrets depend on them). " +
  "Production gets its own fresh values: openssl genpkey -algorithm ed25519 | base64 -w0 for JWT_SIGNING_KEY, openssl rand -base64 32 for each of the others.");
const values = all.map((k) => env[k]).filter(Boolean);
new Set(values).size !== values.length
  ? add(G3, FAIL, "The same secret is used for more than one purpose", "Every key must be generated separately.")
  : add(G3, PASS, "Each secret is used for one purpose only");
/^dev|test|demo/i.test(env.JWT_KEY_ID ?? "") && add(G3, WARN, `JWT_KEY_ID is "${env.JWT_KEY_ID}"`, "Use a production key id such as prod-2027-01, and change it whenever you rotate the signing key.");

// --------------------------------------------------------------------------- 4. files on disk
const G4 = "Files";
const mode = (p) => statSync(p).mode & 0o777;
if ((mode(ENV_FILE) & 0o077) !== 0) add(G4, FAIL, `${path.basename(ENV_FILE)} is readable by other users (mode ${mode(ENV_FILE).toString(8)})`, `chmod 600 ${path.basename(ENV_FILE)}`);
else add(G4, PASS, `${path.basename(ENV_FILE)} is readable by its owner only`);
const rootFiles = readdirSync(ROOT);
const creds = rootFiles.filter((f) => /^demo-credentials-.*\.txt$/.test(f));
creds.length ? add(G4, FAIL, `${creds.length} demo credential file(s) with plain-text passwords: ${creds.join(", ")}`, "Production must start from a fresh database without demo accounts; delete these files there.") : add(G4, PASS, "No demo credential files");
const envBackups = rootFiles.filter((f) => /^\.env\..*(bak|backup|old|orig)$|^\.env\.bak$/.test(f));
envBackups.length ? add(G4, WARN, `Backup copies of .env with secrets: ${envBackups.join(", ")}`, "Delete them once you no longer need them (shred -u <file>).") : add(G4, PASS, "No stray .env backups");
try {
  execFileSync("git", ["-C", ROOT, "rev-parse"], { stdio: "ignore" });
  const tracked = execFileSync("git", ["-C", ROOT, "ls-files", ".env", ".env.production"], { encoding: "utf8" }).trim();
  tracked ? add(G4, FAIL, `Secrets file committed to git: ${tracked}`, "git rm --cached .env, rotate every secret in it, and keep .env in .gitignore.") : add(G4, PASS, ".env is not committed to git");
} catch { add(G4, WARN, "Not a git repository: cannot confirm secrets are kept out of version control"); }
const evidence = env.DSR_EVIDENCE_DIR;
if (evidence && existsSync(evidence)) (mode(evidence) & 0o077) ? add(G4, WARN, `DSR evidence folder ${evidence} is accessible to other users`, `chmod 700 ${evidence}`) : add(G4, PASS, "DSR evidence folder is private");
else add(G4, WARN, `DSR evidence folder ${evidence ?? "(unset)"} does not exist yet`, "Create it on a backed-up disk: mkdir -p <dir> && chmod 700 <dir>.");

// --------------------------------------------------------------------------- 5. running services (this machine)
const G5 = "Services";
let health = null;
try { health = JSON.parse(execFileSync("curl", ["-s", "--max-time", "3", `http://localhost:${env.API_PORT ?? 4000}/health/ready`], { encoding: "utf8" })); } catch { /* not running */ }
health?.status === "ok" ? add(G5, PASS, "API is healthy (database and Redis reachable)") : add(G5, WARN, "API health check failed or API not running here", "Start it and check logs/api.log.");
const procs = (() => { try { return execFileSync("ps", ["-eo", "args"], { encoding: "utf8" }); } catch { return ""; } })();
for (const [name, pattern] of [["DSR deadline worker", "dsr-sla-worker"], ["Webhook worker", "integrations/worker-main"], ["Cookie scan worker", "cookie-scan-worker"], ["Privacy reminder worker", "privacy-reminder-main"]]) {
  procs.includes(pattern) ? add(G5, PASS, `${name} is running`) : add(G5, WARN, `${name} is not running`, "Start it with run.sh (or a process manager such as systemd) in production.");
}
const chromium = env.COOKIE_SCANNER_CHROMIUM_PATH || (() => { try { return execFileSync("node", ["-e", "import('playwright-core').then(m=>console.log(m.chromium.executablePath()))"], { cwd: path.join(ROOT, "apps/api"), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } })();
chromium && existsSync(chromium) ? add(G5, PASS, "Browser cookie scanner is installed") : add(G5, WARN, "Browser cookie scanner not found", "Install cookie-upgrade.zip or set COOKIE_SCANNER_CHROMIUM_PATH.");

// --------------------------------------------------------------------------- report
const icon = { PASS: color("32", "✔"), WARN: color("33", "!"), FAIL: color("31", "✘") };
console.log(color("1", `\nConsentOS go-live readiness  (${path.relative(process.cwd(), ENV_FILE) || ENV_FILE})\n`));
for (const group of [...new Set(results.map((r) => r.group))]) {
  console.log(color("1", group));
  for (const r of results.filter((x) => x.group === group)) {
    console.log(`  ${icon[r.level]} ${r.title}`);
    if (r.fix && r.level !== PASS) console.log(color("2", `      → ${r.fix}`));
  }
  console.log("");
}
const fails = results.filter((r) => r.level === FAIL).length, warns = results.filter((r) => r.level === WARN).length;
console.log(color("1", "Still to do by hand before real users (not checked automatically):"));
for (const item of [
  "Domain + HTTPS: a reverse proxy (Caddy or nginx), or Vercel + Render (deploy/DEPLOY.md), in front of the API and web app",
  "Daily encrypted database backups, kept off the server, and one test restore",
  "Monitoring: uptime checks on /health/ready and alerts on worker errors",
  "A fresh production database (no demo organizations, users, webhooks or API keys)",
  "Your own privacy notice and terms for ConsentOS users, reviewed by a lawyer",
  "Hosting location: decide where customer data is stored (each organization has a data region) and check your customers' contractual and sector rules",
]) console.log(`  ☐ ${item}`);
console.log(`\n${fails ? color("31", `${fails} blocker(s)`) : color("32", "No blockers")}, ${warns} warning(s), ${results.length - fails - warns} passed.`);
console.log(fails ? "Fix the ✘ items before real users; this is expected while you are still developing locally.\n" : "Ready from the configuration side. Work through the checklist above.\n");
process.exit(fails ? 1 : 0);
