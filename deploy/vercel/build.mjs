// Vercel build for ConsentOS: builds the web app, then writes Vercel's routing settings (.vercel/output) with
// the real ORIGIN_SECRET filled in, so /api and /public reach Render carrying the secret header.
// The secret comes from the Vercel environment variable at build time and is never written to git.
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const fail = (m) => { console.error(`\n[consentos-build] ${m}\n`); process.exit(1); };

const secret = (process.env.ORIGIN_SECRET ?? "").trim();
if (!/^[A-Za-z0-9]{32,}$/.test(secret)) fail("ORIGIN_SECRET is missing or not the 64-character value from deploy-secrets.txt. Add it in Vercel > Settings > Environment Variables (Production), then redeploy.");
const api = readFileSync(path.join(ROOT, "deploy/vercel/api-url.txt"), "utf8").trim().replace(/\/+$/, "");
if (!/^https:\/\/[a-z0-9.-]+$/.test(api)) fail("deploy/vercel/api-url.txt must hold your Render address, e.g. https://consentos-api.onrender.com");

if (!process.env.SKIP_WEB_BUILD) execSync('pnpm --filter "@consentos/web..." build', { cwd: ROOT, stdio: "inherit" });
const dist = path.join(ROOT, "apps/web/dist");
if (!existsSync(path.join(dist, "index.html"))) fail("apps/web/dist/index.html was not built.");

const out = path.join(ROOT, ".vercel/output");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(dist, path.join(out, "static"), { recursive: true });

const security = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self' https://checkout.razorpay.com; style-src 'self'; img-src 'self' data: https://cdn.razorpay.com https://checkout.razorpay.com; font-src 'self'; connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com; object-src 'none'; base-uri 'self'; form-action 'self' https://api.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(self \"https://api.razorpay.com\" \"https://checkout.razorpay.com\")",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};
const config = {
  version: 3,
  routes: [
    {
      src: "^/(api|public)/(.*)$",
      dest: `${api}/$1/$2`,
      transforms: [{ type: "request.headers", op: "set", target: { key: "x-origin-secret" }, args: secret }],
    },
    { src: "^/assets/(.*)$", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
    { src: "^/(.*)$", headers: security, continue: true },
    { handle: "filesystem" },
    { src: "^/(.*)$", dest: "/index.html" },
  ],
};
writeFileSync(path.join(out, "config.json"), JSON.stringify(config, null, 2));
console.log(`[consentos-build] web app ready; /api and /public go to ${api} with the origin secret (length ${secret.length})`);
