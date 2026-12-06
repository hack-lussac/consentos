// Prepares the database and runs migrations. Safe to run on every start: every step checks before it acts.
//  1. As Render's default database user, creates the three ConsentOS roles (or resets their passwords to the
//     values Render generated), and lets consentos_owner create tables.
//  2. Runs the ConsentOS migrations as consentos_owner.
//  3. Adds the reference data (permissions, plans) the app needs.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { ROLES, fullEnv } from "./compose-env.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const API = path.join(ROOT, "apps/api");
const log = (m) => console.log(`[prepare-database] ${m}`);
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const literal = (s) => `'${String(s).replace(/'/g, "''")}'`;

export async function bootstrapRoles(env = fullEnv()) {
  if (!env.DATABASE_ADMIN_URL) { log("DATABASE_ADMIN_URL not set: skipping role setup (roles must already exist)."); return; }
  const missing = Object.values(ROLES).filter((r) => !env[r.password]).map((r) => r.password);
  if (missing.length) throw new Error(`missing ${missing.join(", ")}; set them in the Render dashboard`);
  const { Client } = createRequire(path.join(API, "package.json"))("pg");
  const admin = new Client({ connectionString: env.DATABASE_ADMIN_URL });
  await admin.connect();
  try {
    const [{ db, me }] = (await admin.query("SELECT current_database() AS db, current_user AS me")).rows;
    for (const r of Object.values(ROLES)) {
      const [found] = (await admin.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1", [r.name])).rows;
      // Row-level security must always apply to these roles: never superuser, never BYPASSRLS.
      if (found && (found.rolsuper || found.rolbypassrls)) throw new Error(`role ${r.name} can bypass row-level security; fix it by hand before going on`);
      const exists = Boolean(found);
      await admin.query(exists
        ? `ALTER ROLE ${ident(r.name)} WITH LOGIN PASSWORD ${literal(env[r.password])}`
        : `CREATE ROLE ${ident(r.name)} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${literal(env[r.password])}`);
      await admin.query(`GRANT CONNECT ON DATABASE ${ident(db)} TO ${ident(r.name)}`);
      log(`${exists ? "updated" : "created"} role ${r.name}`);
    }
    // The owner creates the app schema and every table; the others get their rights from the migrations.
    await admin.query(`GRANT CREATE, TEMPORARY ON DATABASE ${ident(db)} TO consentos_owner`);
    await admin.query("GRANT USAGE, CREATE ON SCHEMA public TO consentos_owner");
    // Extensions the migrations may ask for. Render allows these; a failure here is reported, not fatal.
    for (const ext of ["pgcrypto", "citext"]) {
      try { await admin.query(`CREATE EXTENSION IF NOT EXISTS ${ident(ext)}`); }
      catch (e) { log(`note: could not create extension ${ext}: ${e.message}`); }
    }
    log(`roles ready in database ${db} (set up as ${me})`);
  } finally {
    await admin.end();
  }
}

export function runMigrations(env = fullEnv()) {
  if (!env.DATABASE_MIGRATION_URL) throw new Error("DATABASE_MIGRATION_URL could not be worked out (DB_HOST, DB_NAME or DB_OWNER_PASSWORD missing)");
  log("running migrations as consentos_owner");
  const r = spawnSync("pnpm", ["run", "db:migrate"], {
    cwd: API, stdio: "inherit",
    env: { ...env, DATABASE_URL: env.DATABASE_MIGRATION_URL },
  });
  if (r.status !== 0) throw new Error(`migrations failed (exit ${r.status ?? r.signal})`);
  log("migrations done");
}

// Reference data the app cannot run without: permissions and plans (creating an organization needs the "free" plan).
// The seed only adds what is missing, so it is safe on every start.
export function runSeed(env = fullEnv()) {
  log("adding reference data (permissions, plans)");
  const r = spawnSync("node", ["--import", "tsx", "prisma/seed.ts"], {
    cwd: API, stdio: "inherit",
    env: { ...env, DATABASE_URL: env.DATABASE_MIGRATION_URL },
  });
  if (r.status !== 0) throw new Error(`reference data failed (exit ${r.status ?? r.signal})`);
  log("reference data ready");
}

export async function prepareDatabase(env = fullEnv(), { attempts = 10 } = {}) {
  for (let i = 1; ; i++) {
    try { await bootstrapRoles(env); break; }
    catch (e) {
      // A just-created free database can take a minute to accept connections.
      if (i >= attempts || !/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|starting up|terminating|Connection terminated/i.test(String(e?.message ?? e))) throw e;
      log(`database not reachable yet (${e.message}); retrying in 10 s (${i}/${attempts})`);
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  runMigrations(env);
  runSeed(env);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  prepareDatabase().catch((e) => { console.error(`[prepare-database] FAILED: ${e.message}`); process.exit(1); });
}
