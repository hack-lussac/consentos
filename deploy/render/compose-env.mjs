// Fills in the settings ConsentOS needs on Render from the values Render provides, so you paste as little as possible.
//   consentos_app             -> DATABASE_URL                  (the API and workers; cannot bypass row-level security)
//   consentos_owner           -> DATABASE_MIGRATION_URL        (migrations only)
//   consentos_platform_reader -> DATABASE_PLATFORM_READER_URL  (platform-wide read of security events)
// A value you set yourself in the Render dashboard always wins.
import { accessSync, constants } from "node:fs";

export const ROLES = {
  owner: { name: "consentos_owner", password: "DB_OWNER_PASSWORD", url: "DATABASE_MIGRATION_URL" },
  app: { name: "consentos_app", password: "DB_APP_PASSWORD", url: "DATABASE_URL" },
  reader: { name: "consentos_platform_reader", password: "DB_READER_PASSWORD", url: "DATABASE_PLATFORM_READER_URL" },
};

export function composeDatabaseEnv(env = process.env) {
  const out = {};
  const host = env.DB_HOST, port = env.DB_PORT || "5432", name = env.DB_NAME;
  for (const r of Object.values(ROLES)) {
    if (env[r.url]) continue;
    const pw = env[r.password];
    if (!host || !name || !pw) continue;
    // Render's internal hostnames (dpg-xxxx-a) have no dot and stay on the private network; anything else must use TLS.
    const tls = host.includes(".") ? "?sslmode=require" : "";
    out[r.url] = `postgresql://${r.name}:${encodeURIComponent(pw)}@${host}:${port}/${encodeURIComponent(name)}${tls}`;
  }
  return out;
}

const writable = (dir) => { try { accessSync(dir, constants.W_OK); return true; } catch { return false; } };

/** Defaults that only make sense on Render. Anything set explicitly is kept. */
export function renderDefaults(env = process.env) {
  const out = {};
  const set = (k, v) => { if (!env[k]) out[k] = v; };
  set("NODE_ENV", "production");
  set("API_PORT", "4000");
  set("TRUST_PROXY_HOPS", "1"); // the gateway in start.mjs is the one trusted hop
  set("LOG_LEVEL", "info");
  set("EMAIL_TRANSPORT", "resend");
  // Paid plans can attach a disk at /var/data. The free plan has none: files in /tmp are lost on every restart.
  set("DSR_EVIDENCE_DIR", writable("/var/data") ? "/var/data/dsr-evidence" : "/tmp/consentos/dsr-evidence");
  if (env.PUBLIC_WEB_URL) {
    try {
      const web = new URL(env.PUBLIC_WEB_URL);
      set("WEB_ORIGIN", web.origin);
      // Customer websites load the banner through the app address; Vercel forwards /public/* to Render.
      set("PUBLIC_API_URL", web.origin);
    } catch { /* the API reports an invalid PUBLIC_WEB_URL */ }
  }
  // Render Key Value's internal URL (redis://red-xxxx:6379) never leaves Render's private network and has no TLS.
  try {
    const u = new URL(env.REDIS_URL ?? "");
    if (u.protocol === "redis:" && u.hostname && !u.hostname.includes(".")) set("REDIS_PRIVATE_NETWORK", "true");
  } catch { /* no or invalid REDIS_URL: the API reports it */ }
  return out;
}

export function fullEnv(env = process.env) {
  return { ...env, ...renderDefaults(env), ...composeDatabaseEnv(env) };
}
