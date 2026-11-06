import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, withTenant, type Db } from "../../src/database/index.js";
import { uuidv7 } from "../../src/utils/uuid.js";
import { requireEnv } from "../helpers/env.js";
import { addMember, createOrganization, createUser, unique, type OrgFixture } from "../helpers/fixtures.js";

let db: Db; // app role
let owner: pg.Client; // owner role: proves triggers hold even for privileged connections
let admin: { id: string };
let org: OrgFixture;

beforeAll(async () => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 3 });
  owner = new pg.Client({ connectionString: requireEnv("DATABASE_MIGRATION_URL") });
  await owner.connect();
  admin = await createUser(db, "Admin");
  org = await createOrganization(db, admin.id);
});
afterAll(async () => {
  await db?.$disconnect();
  await owner?.end();
});

/** Run SQL as the owner inside a transaction with tenant context (FORCE RLS applies to the owner too). */
async function asOwnerInTenant<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.current_org_id', $1, true)", [orgId]);
    const r = await fn();
    await owner.query("COMMIT");
    return r;
  } catch (e) {
    await owner.query("ROLLBACK");
    throw e;
  }
}

const inTenant = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
  withTenant(db, { organizationId: org.orgId, userId: admin.id }, fn);

describe("append-only tables", () => {
  it("audit_logs: the owner role's UPDATE/DELETE match zero rows (no UPDATE/DELETE policy exists) and TRUNCATE is blocked", async () => {
    await inTenant((tx) =>
      tx.auditLog.createMany({
        data: [
          {
            organizationId: org.orgId,
            seq: 1n,
            actorType: "user",
            action: "a",
            resourceType: "r",
            result: "success",
            hash: new Uint8Array(32),
          },
        ],
      }),
    );
    const upd = await asOwnerInTenant(org.orgId, () =>
      owner.query("UPDATE audit_logs SET action = 'tampered' WHERE organization_id = $1", [org.orgId]),
    );
    const del = await asOwnerInTenant(org.orgId, () =>
      owner.query("DELETE FROM audit_logs WHERE organization_id = $1", [org.orgId]),
    );
    expect([upd.rowCount, del.rowCount]).toEqual([0, 0]);
    const n = await inTenant((tx) => tx.auditLog.count({ where: { action: "a" } }));
    expect(n).toBe(1);
    await expect(owner.query("TRUNCATE audit_logs")).rejects.toThrow(/append-only/);
  });

  it("append-only trigger function rejects UPDATE/DELETE when rows ARE reachable (scratch table, no RLS)", async () => {
    await owner.query("CREATE TEMP TABLE ao_probe (id int, note text, user_id uuid)");
    await owner.query(
      "CREATE TRIGGER ao BEFORE UPDATE OR DELETE ON ao_probe FOR EACH ROW EXECUTE FUNCTION app.enforce_append_only('user_id')",
    );
    await owner.query("INSERT INTO ao_probe VALUES (1, 'original', gen_random_uuid())");
    await expect(owner.query("UPDATE ao_probe SET note = 'tampered'")).rejects.toThrow(/append-only/);
    await expect(owner.query("DELETE FROM ao_probe")).rejects.toThrow(/append-only/);
    await expect(owner.query("UPDATE ao_probe SET user_id = gen_random_uuid()")).rejects.toThrow(
      /may only be set to NULL/,
    );
    await expect(owner.query("UPDATE ao_probe SET user_id = NULL")).resolves.toBeTruthy(); // erasure path
    await owner.query("DROP TABLE ao_probe");
  });

  it("append-only triggers are attached to every append-only table", async () => {
    const { rows } = await owner.query<{ tbl: string; n: number }>(
      `SELECT c.relname AS tbl, count(*)::int AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_proc p ON p.oid = t.tgfoid WHERE p.proname = 'enforce_append_only' AND NOT t.tgisinternal GROUP BY 1 ORDER BY 1`,
    );
    expect(rows).toEqual([
      { tbl: "audit_logs", n: 2 },
      { tbl: "consent_events", n: 2 },
      { tbl: "consent_versions", n: 2 },
      { tbl: "login_events", n: 2 },
      { tbl: "security_events", n: 2 },
    ]);
  });

  it("the app role is refused at the privilege layer before the trigger is reached", async () => {
    await expect(inTenant((tx) => tx.$executeRaw`UPDATE audit_logs SET action = 'tampered'`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it("login_events permit only the erasure case: user deletion nulls user_id via FK", async () => {
    const u = await createUser(db, "To Be Erased");
    await db.loginEvent.create({ data: { userId: u.id, result: "success" } });
    await db.user.delete({ where: { id: u.id } }); // app role; FK ON DELETE SET NULL
    const { rows } = await owner.query(
      "SELECT count(*)::int AS n FROM login_events WHERE user_id IS NULL AND result = 'success'",
    );
    expect(rows[0].n).toBeGreaterThan(0);
  });

  it("login_events cannot be re-attributed to another user, even by the owner", async () => {
    const u1 = await createUser(db);
    const u2 = await createUser(db);
    const ev = await db.loginEvent.create({ data: { userId: u1.id, result: "bad_credentials" } });
    await expect(owner.query("UPDATE login_events SET user_id = $1 WHERE id = $2", [u2.id, ev.id])).rejects.toThrow(
      /append-only/,
    );
    await expect(owner.query("UPDATE login_events SET result = 'success' WHERE id = $1", [ev.id])).rejects.toThrow(
      /append-only/,
    );
  });
});

describe("organization invariants", () => {
  it("data_region is immutable", async () => {
    await expect(
      inTenant((tx) => tx.organization.update({ where: { id: org.orgId }, data: { dataRegion: "us" } })),
    ).rejects.toThrow(/data_region is immutable/);
    await inTenant((tx) => tx.organization.update({ where: { id: org.orgId }, data: { name: "Renamed is fine" } }));
  });

  it("system roles cannot be renamed or converted; custom roles cannot become system roles", async () => {
    await expect(
      inTenant((tx) => tx.role.update({ where: { id: org.roles.viewer }, data: { key: "custom:viewer" } })),
    ).rejects.toThrow(/cannot be renamed/);
    const custom = await inTenant((tx) =>
      tx.role.create({ data: { organizationId: org.orgId, key: "custom:legal", name: "Legal" } }),
    );
    await expect(
      inTenant((tx) => tx.role.update({ where: { id: custom.id }, data: { isSystem: true } })),
    ).rejects.toThrow(/cannot become system/);
    await inTenant((tx) => tx.role.update({ where: { id: org.roles.viewer }, data: { name: "Read only" } })); // display name is fine
  });
});

describe("an organization always keeps an active admin", () => {
  it("the last admin cannot be removed, demoted or suspended", async () => {
    const o = await createOrganization(db, admin.id);
    const ctx = { organizationId: o.orgId, userId: admin.id };
    const m = await withTenant(db, ctx, (tx) => tx.membership.findFirstOrThrow({ where: { userId: admin.id } }));
    await expect(withTenant(db, ctx, (tx) => tx.membership.delete({ where: { id: m.id } }))).rejects.toThrow(
      /at least one active org_admin/,
    );
    await expect(
      withTenant(db, ctx, (tx) => tx.membership.update({ where: { id: m.id }, data: { roleId: o.roles.viewer } })),
    ).rejects.toThrow(/at least one active org_admin/);
    await expect(
      withTenant(db, ctx, (tx) => tx.membership.update({ where: { id: m.id }, data: { status: "suspended" } })),
    ).rejects.toThrow(/at least one active org_admin/);
  });

  it("admin hand-over inside one transaction is allowed (check is deferred to COMMIT)", async () => {
    const o = await createOrganization(db, admin.id);
    const successor = await createUser(db, "Successor");
    const sm = await addMember(db, o, admin.id, successor.id, "viewer");
    await withTenant(db, { organizationId: o.orgId, userId: admin.id }, async (tx) => {
      const mine = await tx.membership.findFirstOrThrow({ where: { userId: admin.id } });
      await tx.membership.update({ where: { id: mine.id }, data: { roleId: o.roles.viewer } }); // momentarily zero admins
      await tx.membership.update({ where: { id: sm.id }, data: { roleId: o.roles.org_admin } });
    });
    const admins = await withTenant(db, { organizationId: o.orgId, userId: successor.id }, (tx) =>
      tx.membership.count({ where: { role: { key: "org_admin" }, status: "active" } }),
    );
    expect(admins).toBe(1);
  });
});

describe("invitations", () => {
  it("at most one pending invitation per email per organization", async () => {
    const email = `${unique("dup")}@test.consentos.invalid`;
    const mk = () =>
      inTenant((tx) =>
        tx.invitation.create({
          data: {
            organizationId: org.orgId,
            email,
            roleId: org.roles.viewer,
            tokenHash: new Uint8Array(Buffer.from(uuidv7())),
            invitedBy: admin.id,
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        }),
      );
    const first = await mk();
    await expect(mk()).rejects.toThrow(/Unique constraint|unique/i);
    await inTenant((tx) => tx.invitation.update({ where: { id: first.id }, data: { revokedAt: new Date() } }));
    await expect(mk()).resolves.toBeTruthy(); // allowed again once the first is revoked
  });

  it("email uniqueness is case-insensitive (citext)", async () => {
    const base = unique("case");
    await inTenant((tx) =>
      tx.invitation.create({
        data: {
          organizationId: org.orgId,
          email: `${base}@test.consentos.invalid`,
          roleId: org.roles.viewer,
          tokenHash: new Uint8Array(Buffer.from(uuidv7())),
          invitedBy: admin.id,
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      }),
    );
    await expect(
      inTenant((tx) =>
        tx.invitation.create({
          data: {
            organizationId: org.orgId,
            email: `${base.toUpperCase()}@TEST.consentos.invalid`,
            roleId: org.roles.viewer,
            tokenHash: new Uint8Array(Buffer.from(uuidv7())),
            invitedBy: admin.id,
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        }),
      ),
    ).rejects.toThrow(/Unique constraint|unique/i);
  });
});
