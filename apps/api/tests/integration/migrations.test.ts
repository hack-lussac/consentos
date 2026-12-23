import { cp, mkdtemp, appendFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listMigrations, migrate, MigrationChecksumError } from "../../src/database/migrator.js";
import { requireEnv } from "../helpers/env.js";

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../prisma/migrations");
const ownerUrl = requireEnv("DATABASE_MIGRATION_URL");
const freshDb = `consentos_mig_${Date.now().toString(36)}`;
const freshUrl = (() => {
  const u = new URL(ownerUrl);
  u.pathname = `/${freshDb}`;
  return u.toString();
})();
let admin: pg.Client;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: ownerUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${freshDb}`); // owner role has CREATEDB
});
afterAll(async () => {
  await admin.query(`DROP DATABASE IF EXISTS ${freshDb} WITH (FORCE)`);
  await admin.end();
});

describe("migration runner", () => {
  it("applies all migrations to an empty database, in order", async () => {
    const r = await migrate(freshUrl, MIGRATIONS);
    expect(r.applied).toEqual((await listMigrations(MIGRATIONS)).map((m) => m.name));
    const c = new pg.Client({ connectionString: freshUrl });
    await c.connect();
    const { rows } = await c.query(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
    );
    const { rows: rls } = await c.query("SELECT count(*)::int AS n FROM pg_class WHERE relforcerowsecurity");
    await c.end();
    // 17 (Phase 1) + 7 (consent) + 3 (cookies) + 3 (privacy requests) + 9 (compliance: 6 tenant + framework
    // controls catalogue + 2 assessment links) + 3 (integrations) + 2 (identity verification) + 13 (DSR) + 1 (DSR portal)
    // The count grows with each module; the 59 above were the first phases. Update it when a migration adds a table.
    expect(rows[0].n).toBe(140);
    // Every tenant table forces RLS: the TENANT_TABLES classified in rls-coverage.test.ts
    expect(rls[0].n).toBe(128);
  });

  it("is idempotent", async () => {
    const r = await migrate(freshUrl, MIGRATIONS);
    expect(r.applied).toEqual([]);
    expect(r.alreadyApplied.length).toBeGreaterThan(0);
  });

  it("records migrations in Prisma's ledger format (sha256 hex checksum, finished_at set)", async () => {
    const c = new pg.Client({ connectionString: freshUrl });
    await c.connect();
    const { rows } = await c.query(
      `SELECT migration_name, checksum, finished_at, applied_steps_count FROM "_prisma_migrations" ORDER BY migration_name`,
    );
    await c.end();
    const files = await listMigrations(MIGRATIONS);
    expect(rows.map((r) => [r.migration_name, r.checksum])).toEqual(files.map((f) => [f.name, f.checksum]));
    for (const r of rows) {
      expect(r.checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(r.finished_at).not.toBeNull();
    }
  });

  it("refuses to run when an applied migration file has been modified", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "mig-"));
    try {
      await cp(MIGRATIONS, dir, { recursive: true });
      const first = (await listMigrations(dir))[0]!;
      await appendFile(path.join(dir, first.name, "migration.sql"), "\n-- sneaky edit\n");
      await expect(migrate(freshUrl, dir)).rejects.toBeInstanceOf(MigrationChecksumError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rolls back a failing migration completely and does not record it", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "mig-"));
    try {
      await cp(MIGRATIONS, dir, { recursive: true });
      const { mkdir, writeFile } = await import("node:fs/promises");
      await mkdir(path.join(dir, "29991231000000_broken"));
      await writeFile(
        path.join(dir, "29991231000000_broken", "migration.sql"),
        "CREATE TABLE half_done (id int);\nSELECT * FROM no_such_table;\n",
      );
      await expect(migrate(freshUrl, dir)).rejects.toThrow(/29991231000000_broken failed/);
      const c = new pg.Client({ connectionString: freshUrl });
      await c.connect();
      const t = await c.query("SELECT to_regclass('public.half_done') AS t");
      const l = await c.query(
        `SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE migration_name = '29991231000000_broken'`,
      );
      await c.end();
      expect(t.rows[0].t).toBeNull();
      expect(l.rows[0].n).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
