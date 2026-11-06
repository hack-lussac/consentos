import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, withTenant, withUser, type Db } from "../../src/database/index.js";
import { uuidv7 } from "../../src/utils/uuid.js";
import { requireEnv } from "../helpers/env.js";
import { addMember, createOrganization, createUser, unique, type OrgFixture } from "../helpers/fixtures.js";

// The API's runtime role: non-owner, NOBYPASSRLS.
let db: Db;
let A: OrgFixture;
let B: OrgFixture;
let alice: { id: string };
let bob: { id: string };
let invitationB: string;

const hash = (s: string) => new Uint8Array(Buffer.from(s.padEnd(32, "x")));

beforeAll(async () => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 4 });
  alice = await createUser(db, "Alice");
  bob = await createUser(db, "Bob");
  A = await createOrganization(db, alice.id, "Acme");
  B = await createOrganization(db, bob.id, "Globex");

  for (const [org, user] of [
    [A, alice],
    [B, bob],
  ] as const) {
    await withTenant(db, { organizationId: org.orgId, userId: user.id }, async (tx) => {
      const inv = await tx.invitation.create({
        data: {
          organizationId: org.orgId,
          email: `${unique("invitee")}@test.consentos.invalid`,
          roleId: org.roles.viewer,
          tokenHash: hash(uuidv7()),
          invitedBy: user.id,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      if (org === B) invitationB = inv.id;
      await tx.outboxEvent.create({ data: { organizationId: org.orgId, type: "test.created", payload: { n: 1 } } });
      await tx.auditLog.createMany({
        data: [
          {
            organizationId: org.orgId,
            seq: 1n,
            actorType: "user",
            actorUserId: user.id,
            action: "test",
            resourceType: "test",
            result: "success",
            hash: hash("h"),
          },
        ],
      });
      const plan = await tx.plan.findFirstOrThrow({ where: { key: "free" } });
      await tx.subscription.create({ data: { organizationId: org.orgId, planId: plan.id } });
    });
  }
});

afterAll(async () => {
  await db?.$disconnect();
});

const tenantModels = [
  "role",
  "rolePermission",
  "membership",
  "invitation",
  "subscription",
  "outboxEvent",
  "auditLog",
] as const;

describe("reads are confined to the current tenant", () => {
  it.each(tenantModels)("%s: only current-org rows are visible", async (model) => {
    const rows: { organizationId: string }[] = await withTenant(
      db,
      { organizationId: A.orgId, userId: alice.id },
      (tx) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- iterate models generically
        (tx[model] as any).findMany({ select: { organizationId: true } }),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.organizationId))).toEqual(new Set([A.orgId]));
  });

  it("direct lookup of another tenant's row by id returns nothing (IDOR)", async () => {
    await withTenant(db, { organizationId: A.orgId, userId: alice.id }, async (tx) => {
      expect(await tx.invitation.findUnique({ where: { id: invitationB } })).toBeNull();
      expect(await tx.organization.findUnique({ where: { id: B.orgId } })).toBeNull();
      expect(await tx.role.findUnique({ where: { id: B.roles.org_admin } })).toBeNull();
    });
  });

  it("explicitly filtering for another tenant still returns nothing", async () => {
    const n = await withTenant(db, { organizationId: A.orgId, userId: alice.id }, (tx) =>
      tx.membership.count({ where: { organizationId: B.orgId } }),
    );
    expect(n).toBe(0);
  });
});

describe("writes cannot cross tenants", () => {
  it("bulk update/delete targeting another tenant affects 0 rows", async () => {
    await withTenant(db, { organizationId: A.orgId, userId: alice.id }, async (tx) => {
      expect((await tx.role.updateMany({ where: { organizationId: B.orgId }, data: { name: "pwned" } })).count).toBe(0);
      expect((await tx.invitation.deleteMany({ where: { id: invitationB } })).count).toBe(0);
      expect((await tx.organization.updateMany({ where: { id: B.orgId }, data: { name: "pwned" } })).count).toBe(0);
    });
    const name = await withTenant(db, { organizationId: B.orgId, userId: bob.id }, (tx) =>
      tx.organization.findUniqueOrThrow({ where: { id: B.orgId }, select: { name: true } }),
    );
    expect(name.name).toBe("Globex");
  });

  it("update by id of another tenant's row fails as not-found", async () => {
    await expect(
      withTenant(db, { organizationId: A.orgId, userId: alice.id }, (tx) =>
        tx.role.update({ where: { id: B.roles.viewer }, data: { name: "pwned" } }),
      ),
    ).rejects.toThrow();
  });

  it("inserting a row stamped with another tenant's id is rejected by RLS WITH CHECK", async () => {
    await expect(
      withTenant(db, { organizationId: A.orgId, userId: alice.id }, (tx) =>
        tx.outboxEvent.create({ data: { organizationId: B.orgId, type: "smuggled", payload: {} } }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("a membership cannot reference another tenant's role (composite FK), even inside own tenant", async () => {
    const carol = await createUser(db, "Carol");
    await expect(
      withTenant(db, { organizationId: A.orgId, userId: alice.id }, (tx) =>
        tx.membership.create({ data: { organizationId: A.orgId, userId: carol.id, roleId: B.roles.org_admin } }),
      ),
    ).rejects.toThrow(/foreign key/i);
  });

  it("an organization cannot be created on behalf of another user", async () => {
    const orgId = uuidv7();
    await expect(
      withTenant(db, { organizationId: orgId, userId: alice.id }, (tx) =>
        tx.organization.create({
          data: { id: orgId, name: "Forged", slug: unique("forged"), dataRegion: "eu", createdBy: bob.id },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });
});

describe("fail closed without tenant context", () => {
  it("tenant tables are empty to a client with no context", async () => {
    expect(await db.organization.count()).toBe(0);
    expect(await db.role.count()).toBe(0);
    expect(await db.membership.count()).toBe(0);
    expect(await db.invitation.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
  });

  it("writes without context are rejected", async () => {
    await expect(db.outboxEvent.create({ data: { organizationId: A.orgId, type: "x", payload: {} } })).rejects.toThrow(
      /row-level security/i,
    );
  });

  it("withTenant rejects malformed ids before touching the database", async () => {
    await expect(withTenant(db, { organizationId: "' OR 1=1 --", userId: null }, async () => 1)).rejects.toThrow(
      /UUID/,
    );
    await expect(withUser(db, "not-a-uuid", async () => 1)).rejects.toThrow(/UUID/);
  });
});

describe("one tenant per transaction", () => {
  it("inside withTenant, a multi-org user's memberships, roles and orgs in OTHER tenants are invisible", async () => {
    const frank = await createUser(db, "Frank");
    await addMember(db, A, alice.id, frank.id, "viewer");
    await addMember(db, B, bob.id, frank.id, "viewer");
    await withTenant(db, { organizationId: B.orgId, userId: frank.id }, async (tx) => {
      const mine = await tx.membership.findMany({ where: { userId: frank.id }, select: { organizationId: true } });
      expect(mine.map((m) => m.organizationId)).toEqual([B.orgId]);
      expect(
        new Set((await tx.role.findMany({ select: { organizationId: true } })).map((r) => r.organizationId)),
      ).toEqual(new Set([B.orgId]));
      expect((await tx.organization.findMany({ select: { id: true } })).map((o) => o.id)).toEqual([B.orgId]);
    });
  });
});

describe("user-scoped access (organization switcher)", () => {
  it("a user sees exactly the organizations they belong to", async () => {
    const orgs = await withUser(db, alice.id, (tx) => tx.organization.findMany({ select: { id: true } }));
    expect(orgs.map((o) => o.id)).toEqual([A.orgId]);
  });

  it("after joining a second org, both are visible - but not other members' memberships", async () => {
    const dave = await createUser(db, "Dave");
    await addMember(db, A, alice.id, dave.id, "viewer");
    await addMember(db, B, bob.id, dave.id, "auditor");
    await withUser(db, dave.id, async (tx) => {
      const orgs = await tx.organization.findMany({ select: { id: true } });
      expect(new Set(orgs.map((o) => o.id))).toEqual(new Set([A.orgId, B.orgId]));
      const memberships = await tx.membership.findMany({ select: { userId: true } });
      expect(memberships.every((m) => m.userId === dave.id)).toBe(true);
      expect(memberships).toHaveLength(2);
      // Invitations and audit logs remain tenant-only, even for members.
      expect(await tx.invitation.count()).toBe(0);
      expect(await tx.auditLog.count()).toBe(0);
    });
  });

  it("a suspended membership no longer grants visibility", async () => {
    const erin = await createUser(db, "Erin");
    const m = await addMember(db, A, alice.id, erin.id, "viewer");
    await withTenant(db, { organizationId: A.orgId, userId: alice.id }, (tx) =>
      tx.membership.update({ where: { id: m.id }, data: { status: "suspended" } }),
    );
    expect(await withUser(db, erin.id, (tx) => tx.organization.count())).toBe(0);
  });
});

describe("tenant context never leaks between pooled transactions", () => {
  it("a single-connection pool returns to zero visibility after each transaction", async () => {
    const one = createDb(requireEnv("DATABASE_URL"), { maxConnections: 1 });
    try {
      await withTenant(one, { organizationId: A.orgId, userId: alice.id }, (tx) => tx.role.count());
      expect(await one.role.count()).toBe(0); // same physical connection, outside the transaction
      await withUser(one, alice.id, (tx) => tx.organization.count());
      expect(await one.organization.count()).toBe(0);
    } finally {
      await one.$disconnect();
    }
  });

  it("50 interleaved concurrent transactions on a 3-connection pool each see only their own tenant", async () => {
    const small = createDb(requireEnv("DATABASE_URL"), { maxConnections: 3 });
    try {
      const jobs = Array.from({ length: 50 }, (_, i) => {
        const [org, user] = i % 2 === 0 ? [A, alice] : [B, bob];
        return withTenant(small, { organizationId: org.orgId, userId: user.id }, async (tx) => {
          const before = await tx.role.findMany({ select: { organizationId: true } });
          await new Promise((r) => setTimeout(r, Math.random() * 10)); // force interleaving
          const after = await tx.membership.findMany({ select: { organizationId: true } });
          return { expected: org.orgId, seen: new Set([...before, ...after].map((r) => r.organizationId)) };
        });
      });
      for (const { expected, seen } of await Promise.all(jobs)) expect(seen).toEqual(new Set([expected]));
    } finally {
      await small.$disconnect();
    }
  });
});
