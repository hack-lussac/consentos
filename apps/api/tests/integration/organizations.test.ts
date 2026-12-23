import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createLogger } from "../../src/common/logger.js";
import { createDb, type Db } from "../../src/database/index.js";
import { buildApi } from "../../src/routes/api.js";
import { CapturingEmailSender } from "../../src/modules/notifications/index.js";
import { baseEnv, captureLogs } from "../helpers/app.js";
import { requireEnv } from "../helpers/env.js";
import { grantPlan, unique } from "../helpers/fixtures.js";

const PASSWORD = "tangerine-bicycle-77"; // gitleaks:allow -- test fixture, not a credential
let db: Db;
let redis: Redis;
let app: Express;
let email: CapturingEmailSender;

beforeAll(() => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 5 });
  redis = new Redis(requireEnv("REDIS_URL"));
  const config = loadConfig({
    ...baseEnv,
    DATABASE_URL: requireEnv("DATABASE_URL"),
    REDIS_URL: requireEnv("REDIS_URL"),
    RATE_LIMIT_PREFIX: `t:${unique("o").toLowerCase()}`,
  });
  const logger = createLogger({ level: "silent", destination: captureLogs().stream });
  email = new CapturingEmailSender();
  const api = buildApi({ config, logger, db, redis, email });
  app = createApp({ config, logger, healthChecks: [], apiRouter: api.router });
});
afterAll(async () => {
  await db.$disconnect();
  await redis.quit();
});

const settle = () => new Promise((r) => setTimeout(r, 30));
const H = (t: string) => ({ Authorization: `Bearer ${t}` });

interface U {
  address: string;
  token: string;
  userId: string;
}
async function user(name = "Person"): Promise<U> {
  const address = `${unique("org")}@test.consentos.invalid`;
  await request(app)
    .post("/api/v1/auth/register")
    .send({ email: address, password: PASSWORD, displayName: name })
    .expect(202);
  await settle();
  const link = (email.lastTo(address, "verify_email")!.data as { link: string }).link;
  await request(app)
    .post("/api/v1/auth/verify-email")
    .send({ token: new URL(link).hash.slice(7) })
    .expect(204);
  const login = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(200);
  return { address, token: login.body.accessToken, userId: login.body.user.id };
}
async function org(owner: U, name = "Acme"): Promise<string> {
  const r = await request(app)
    .post("/api/v1/organizations")
    .set(H(owner.token))
    .send({ name, slug: unique("acme").toLowerCase(), dataRegion: "in" })
    .expect(201);
  await grantPlan(r.body.id);
  return r.body.id;
}
/** Invite + accept, returning the new member. */
async function join(orgId: string, admin: U, role: string, existing?: U): Promise<U> {
  const m = existing ?? (await user(role));
  await request(app)
    .post(`/api/v1/organizations/${orgId}/invitations`)
    .set(H(admin.token))
    .send({ email: m.address, roleKey: role })
    .expect(201);
  await settle();
  const link = (email.lastTo(m.address, "organization_invitation")!.data as { link: string }).link;
  await request(app)
    .post("/api/v1/invitations/accept")
    .set(H(m.token))
    .send({ token: new URL(link).hash.slice(7) })
    .expect(200);
  return m;
}

describe("organization lifecycle", () => {
  it("creates an org with the creator as admin, 7 built-in roles, and a free subscription", async () => {
    const alice = await user("Alice");
    const res = await request(app)
      .post("/api/v1/organizations")
      .set(H(alice.token))
      .send({ name: "Acme India", slug: unique("acme").toLowerCase(), dataRegion: "in" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Acme India", dataRegion: "in", role: "org_admin" });
    const roles = await request(app).get(`/api/v1/organizations/${res.body.id}/roles`).set(H(alice.token)).expect(200);
    expect(roles.body.data.map((r: { key: string }) => r.key).sort()).toEqual([
      "auditor",
      "compliance_manager",
      "developer",
      "dpo",
      "org_admin",
      "privacy_officer",
      "viewer",
    ]);
    const detail = await request(app).get(`/api/v1/organizations/${res.body.id}`).set(H(alice.token)).expect(200);
    expect(detail.body.permissions).toContain("role:manage");
  });

  it("rejects taken, reserved and malformed slugs, unknown regions, and changing the region later", async () => {
    const alice = await user();
    const slug = unique("dup").toLowerCase();
    await request(app)
      .post("/api/v1/organizations")
      .set(H(alice.token))
      .send({ name: "One", slug, dataRegion: "eu" })
      .expect(201);
    expect(
      (
        await request(app)
          .post("/api/v1/organizations")
          .set(H(alice.token))
          .send({ name: "Two", slug, dataRegion: "eu" })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post("/api/v1/organizations")
          .set(H(alice.token))
          .send({ name: "Admin", slug: "admin", dataRegion: "eu" })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post("/api/v1/organizations")
          .set(H(alice.token))
          .send({ name: "Bad", slug: "Bad Slug", dataRegion: "eu" })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post("/api/v1/organizations")
          .set(H(alice.token))
          .send({ name: "X", slug: unique("x").toLowerCase(), dataRegion: "cn" })
      ).status,
    ).toBe(400);
    const id = await org(alice);
    expect(
      (await request(app).patch(`/api/v1/organizations/${id}`).set(H(alice.token)).send({ dataRegion: "us" })).status,
    ).toBe(400);
  });

  it("lists only the caller's organizations, with their role in each", async () => {
    const alice = await user();
    const bob = await user();
    const a1 = await org(alice, "A1");
    await org(bob, "B1");
    await join(a1, alice, "auditor", bob);
    const mine = await request(app).get("/api/v1/organizations").set(H(bob.token)).expect(200);
    expect(mine.body.data).toHaveLength(2);
    expect(mine.body.data.find((o: { id: string }) => o.id === a1).role).toBe("auditor");
    const alices = await request(app).get("/api/v1/organizations").set(H(alice.token)).expect(200);
    expect(alices.body.data.map((o: { id: string }) => o.id)).toEqual([a1]);
  });

  it("requires authentication", async () => {
    expect((await request(app).get("/api/v1/organizations")).status).toBe(401);
    expect((await request(app).get("/api/v1/no-such-route")).status).toBe(404); // unrelated paths are not swallowed by auth
  });
});

describe("cross-tenant access (IDOR) on every organization route", () => {
  it("a non-member gets 404 - never 403, never data - on every org-scoped route", async () => {
    const alice = await user();
    const mallory = await user("Mallory");
    const target = await org(alice);
    await org(mallory, "Mallory Inc"); // Mallory is an admin elsewhere: that must not matter
    const victim = await join(target, alice, "viewer");
    const inv = await request(app)
      .post(`/api/v1/organizations/${target}/invitations`)
      .set(H(alice.token))
      .send({ email: `${unique("p")}@test.consentos.invalid`, roleKey: "viewer" });
    const routes: [string, string, object?][] = [
      ["get", `/api/v1/organizations/${target}`],
      ["patch", `/api/v1/organizations/${target}`, { name: "pwned" }],
      ["get", `/api/v1/organizations/${target}/members`],
      ["patch", `/api/v1/organizations/${target}/members/${victim.userId}`, { roleKey: "org_admin" }],
      ["delete", `/api/v1/organizations/${target}/members/${victim.userId}`],
      [
        "post",
        `/api/v1/organizations/${target}/invitations`,
        { email: `${unique("q")}@test.consentos.invalid`, roleKey: "org_admin" },
      ],
      ["get", `/api/v1/organizations/${target}/invitations`],
      ["delete", `/api/v1/organizations/${target}/invitations/${inv.body.id}`],
      ["get", `/api/v1/organizations/${target}/roles`],
      [
        "post",
        `/api/v1/organizations/${target}/roles`,
        { key: "custom:x", name: "X", permissions: ["organization:read"] },
      ],
      ["patch", `/api/v1/organizations/${target}/roles/viewer`, { name: "pwned" }],
      ["delete", `/api/v1/organizations/${target}/roles/custom:x`],
    ];
    for (const [method, path, body] of routes) {
      const req = (request(app) as unknown as Record<string, (p: string) => request.Test>)[method]!(path).set(
        H(mallory.token),
      );
      const res = body ? await req.send(body) : await req;
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
    }
    // nothing changed
    const detail = await request(app).get(`/api/v1/organizations/${target}`).set(H(alice.token)).expect(200);
    expect(detail.body.name).toBe("Acme");
    const members = await request(app).get(`/api/v1/organizations/${target}/members`).set(H(alice.token));
    expect(members.body.data).toHaveLength(2);
  });

  it("malformed org ids are 404 too", async () => {
    const alice = await user();
    expect((await request(app).get("/api/v1/organizations/not-a-uuid").set(H(alice.token))).status).toBe(404);
  });
});

describe("permissions within an organization", () => {
  it("a viewer can read but not change anything", async () => {
    const alice = await user();
    const id = await org(alice);
    const viewer = await join(id, alice, "viewer");
    await request(app).get(`/api/v1/organizations/${id}`).set(H(viewer.token)).expect(200);
    for (const [method, path, body] of [
      ["patch", `/api/v1/organizations/${id}`, { name: "x" }],
      [
        "post",
        `/api/v1/organizations/${id}/invitations`,
        { email: `${unique("v")}@test.consentos.invalid`, roleKey: "viewer" },
      ],
      ["patch", `/api/v1/organizations/${id}/members/${alice.userId}`, { roleKey: "viewer" }],
      ["delete", `/api/v1/organizations/${id}/members/${alice.userId}`],
      ["post", `/api/v1/organizations/${id}/roles`, { key: "custom:y", name: "Y", permissions: ["organization:read"] }],
    ] as const) {
      const res = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[method]!(path)
        .set(H(viewer.token))
        .send(body ?? {});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it("removing a member takes effect on their very next request (cache invalidated)", async () => {
    const alice = await user();
    const id = await org(alice);
    const bob = await join(id, alice, "viewer");
    await request(app).get(`/api/v1/organizations/${id}`).set(H(bob.token)).expect(200); // warms the permission cache
    await request(app).delete(`/api/v1/organizations/${id}/members/${bob.userId}`).set(H(alice.token)).expect(204);
    await request(app).get(`/api/v1/organizations/${id}`).set(H(bob.token)).expect(404);
  });

  it("changing a role's permissions applies immediately to every holder", async () => {
    const alice = await user();
    const id = await org(alice);
    await request(app)
      .post(`/api/v1/organizations/${id}/roles`)
      .set(H(alice.token))
      .send({ key: "custom:readers", name: "Readers", permissions: ["organization:read", "member:read"] })
      .expect(201);
    const bob = await join(id, alice, "custom:readers");
    await request(app).get(`/api/v1/organizations/${id}/members`).set(H(bob.token)).expect(200);
    await request(app)
      .patch(`/api/v1/organizations/${id}/roles/custom:readers`)
      .set(H(alice.token))
      .send({ permissions: ["organization:read"] })
      .expect(204);
    await request(app).get(`/api/v1/organizations/${id}/members`).set(H(bob.token)).expect(403);
  });

  it("suspending a member blocks access; reactivating restores it", async () => {
    const alice = await user();
    const id = await org(alice);
    const bob = await join(id, alice, "viewer");
    await request(app)
      .patch(`/api/v1/organizations/${id}/members/${bob.userId}`)
      .set(H(alice.token))
      .send({ status: "suspended" })
      .expect(204);
    await request(app).get(`/api/v1/organizations/${id}`).set(H(bob.token)).expect(404);
    await request(app)
      .patch(`/api/v1/organizations/${id}/members/${bob.userId}`)
      .set(H(alice.token))
      .send({ status: "active" })
      .expect(204);
    await request(app).get(`/api/v1/organizations/${id}`).set(H(bob.token)).expect(200);
  });
});

describe("privilege escalation", () => {
  async function hrSetup() {
    const alice = await user("Admin");
    const id = await org(alice);
    // HR can manage members but holds few other permissions.
    await request(app)
      .post(`/api/v1/organizations/${id}/roles`)
      .set(H(alice.token))
      .send({
        key: "custom:hr",
        name: "HR",
        permissions: [
          "organization:read",
          "member:read",
          "member:invite",
          "member:update",
          "member:remove",
          "role:read",
        ],
      })
      .expect(201);
    await request(app)
      .post(`/api/v1/organizations/${id}/roles`)
      .set(H(alice.token))
      .send({ key: "custom:basic", name: "Basic", permissions: ["organization:read"] })
      .expect(201);
    const hr = await join(id, alice, "custom:hr");
    return { alice, id, hr };
  }

  it("cannot invite someone with a role above their own", async () => {
    const { id, hr } = await hrSetup();
    const to = `${unique("esc")}@test.consentos.invalid`;
    expect(
      (
        await request(app)
          .post(`/api/v1/organizations/${id}/invitations`)
          .set(H(hr.token))
          .send({ email: to, roleKey: "org_admin" })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/organizations/${id}/invitations`)
          .set(H(hr.token))
          .send({ email: to, roleKey: "compliance_manager" })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/organizations/${id}/invitations`)
          .set(H(hr.token))
          .send({ email: to, roleKey: "custom:basic" })
      ).status,
    ).toBe(201);
  });

  it("cannot promote themselves or others above their own permissions", async () => {
    const { id, hr, alice } = await hrSetup();
    expect(
      (
        await request(app)
          .patch(`/api/v1/organizations/${id}/members/${hr.userId}`)
          .set(H(hr.token))
          .send({ roleKey: "org_admin" })
      ).status,
    ).toBe(403);
    const basic = await join(id, alice, "custom:basic");
    expect(
      (
        await request(app)
          .patch(`/api/v1/organizations/${id}/members/${basic.userId}`)
          .set(H(hr.token))
          .send({ roleKey: "privacy_officer" })
      ).status,
    ).toBe(403);
    const detail = await request(app).get(`/api/v1/organizations/${id}`).set(H(hr.token));
    expect(detail.body.role).toBe("custom:hr");
  });

  it("cannot demote, suspend or remove someone more privileged", async () => {
    const { id, hr, alice } = await hrSetup();
    expect(
      (
        await request(app)
          .patch(`/api/v1/organizations/${id}/members/${alice.userId}`)
          .set(H(hr.token))
          .send({ roleKey: "custom:basic" })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/organizations/${id}/members/${alice.userId}`)
          .set(H(hr.token))
          .send({ status: "suspended" })
      ).status,
    ).toBe(403);
    expect(
      (await request(app).delete(`/api/v1/organizations/${id}/members/${alice.userId}`).set(H(hr.token))).status,
    ).toBe(403);
  });

  it("an admin cannot create a custom role with unknown permissions; a role manager cannot exceed their own", async () => {
    const { id, alice } = await hrSetup();
    expect(
      (
        await request(app)
          .post(`/api/v1/organizations/${id}/roles`)
          .set(H(alice.token))
          .send({ key: "custom:god", name: "God", permissions: ["platform:everything"] })
      ).status,
    ).toBe(400);
    await request(app)
      .post(`/api/v1/organizations/${id}/roles`)
      .set(H(alice.token))
      .send({ key: "custom:rm", name: "Role manager", permissions: ["organization:read", "role:read", "role:manage"] })
      .expect(201);
    const rm = await join(id, alice, "custom:rm");
    expect(
      (
        await request(app)
          .post(`/api/v1/organizations/${id}/roles`)
          .set(H(rm.token))
          .send({ key: "custom:sneaky", name: "Sneaky", permissions: ["billing:manage"] })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/organizations/${id}/roles/custom:rm`)
          .set(H(rm.token))
          .send({ permissions: ["organization:read", "role:read", "role:manage", "member:invite"] })
      ).status,
    ).toBe(403);
  });

  it("built-in roles' permissions cannot be edited and built-in roles cannot be deleted", async () => {
    const { id, alice } = await hrSetup();
    expect(
      (
        await request(app)
          .patch(`/api/v1/organizations/${id}/roles/viewer`)
          .set(H(alice.token))
          .send({ permissions: ["billing:manage"] })
      ).status,
    ).toBe(409);
    expect((await request(app).delete(`/api/v1/organizations/${id}/roles/viewer`).set(H(alice.token))).status).toBe(
      409,
    );
    expect((await request(app).delete(`/api/v1/organizations/${id}/roles/custom:hr`).set(H(alice.token))).status).toBe(
      409,
    ); // in use
  });

  it("mass assignment cannot set a role by id or other fields", async () => {
    const { id, hr } = await hrSetup();
    const res = await request(app)
      .patch(`/api/v1/organizations/${id}/members/${hr.userId}`)
      .set(H(hr.token))
      .send({ roleId: "00000000-0000-7000-8000-000000000000" });
    expect(res.status).toBe(400);
  });
});

describe("the last admin", () => {
  it("cannot leave, be removed, or be demoted; hand-over first works", async () => {
    const alice = await user();
    const id = await org(alice);
    expect(
      (await request(app).delete(`/api/v1/organizations/${id}/members/${alice.userId}`).set(H(alice.token))).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .patch(`/api/v1/organizations/${id}/members/${alice.userId}`)
          .set(H(alice.token))
          .send({ roleKey: "viewer" })
      ).status,
    ).toBe(409);
    const bob = await join(id, alice, "viewer");
    await request(app)
      .patch(`/api/v1/organizations/${id}/members/${bob.userId}`)
      .set(H(alice.token))
      .send({ roleKey: "org_admin" })
      .expect(204);
    await request(app).delete(`/api/v1/organizations/${id}/members/${alice.userId}`).set(H(alice.token)).expect(204); // now allowed
  });
});

describe("invitations", () => {
  it("link carries org id + secret in the fragment; acceptance creates the membership with the invited role", async () => {
    const alice = await user();
    const id = await org(alice);
    const bob = await user("Bob");
    await request(app)
      .post(`/api/v1/organizations/${id}/invitations`)
      .set(H(alice.token))
      .send({ email: bob.address, roleKey: "dpo" })
      .expect(201);
    await settle();
    const link = (email.lastTo(bob.address, "organization_invitation")!.data as { link: string }).link;
    expect(link).toMatch(new RegExp(`/accept-invitation#token=${id}\\.[A-Za-z0-9_-]{43}$`));
    const r = await request(app)
      .post("/api/v1/invitations/accept")
      .set(H(bob.token))
      .send({ token: new URL(link).hash.slice(7) })
      .expect(200);
    expect(r.body.organization).toMatchObject({ id, role: "dpo" });
    const mine = await request(app).get("/api/v1/organizations").set(H(bob.token));
    expect(mine.body.data[0].role).toBe("dpo");
  });

  it("is bound to the invited email: a forwarded link does not work for another account", async () => {
    const alice = await user();
    const id = await org(alice);
    const bob = await user();
    const eve = await user("Eve");
    await request(app)
      .post(`/api/v1/organizations/${id}/invitations`)
      .set(H(alice.token))
      .send({ email: bob.address, roleKey: "viewer" });
    await settle();
    const token = new URL(
      (email.lastTo(bob.address, "organization_invitation")!.data as { link: string }).link,
    ).hash.slice(7);
    expect((await request(app).post("/api/v1/invitations/accept").set(H(eve.token)).send({ token })).status).toBe(400);
    await request(app).post("/api/v1/invitations/accept").set(H(bob.token)).send({ token }).expect(200); // still valid for Bob
  });

  it("is single-use, and cannot be accepted after revocation or expiry", async () => {
    const alice = await user();
    const id = await org(alice);
    const [bob, carol, dave] = [await user(), await user(), await user()];
    const tok = async (u: U) => {
      await settle();
      return new URL((email.lastTo(u.address, "organization_invitation")!.data as { link: string }).link).hash.slice(7);
    };
    await request(app)
      .post(`/api/v1/organizations/${id}/invitations`)
      .set(H(alice.token))
      .send({ email: bob.address, roleKey: "viewer" });
    const tb = await tok(bob);
    await request(app).post("/api/v1/invitations/accept").set(H(bob.token)).send({ token: tb }).expect(200);
    expect((await request(app).post("/api/v1/invitations/accept").set(H(bob.token)).send({ token: tb })).status).toBe(
      400,
    );

    const ic = await request(app)
      .post(`/api/v1/organizations/${id}/invitations`)
      .set(H(alice.token))
      .send({ email: carol.address, roleKey: "viewer" });
    const tc = await tok(carol);
    await request(app).delete(`/api/v1/organizations/${id}/invitations/${ic.body.id}`).set(H(alice.token)).expect(204);
    expect((await request(app).post("/api/v1/invitations/accept").set(H(carol.token)).send({ token: tc })).status).toBe(
      400,
    );

    await request(app)
      .post(`/api/v1/organizations/${id}/invitations`)
      .set(H(alice.token))
      .send({ email: dave.address, roleKey: "viewer" });
    const td = await tok(dave);
    await db.$executeRawUnsafe("SELECT 1"); // keep pool warm
    const { withTenant } = await import("../../src/database/index.js");
    await withTenant(db, { organizationId: id, userId: alice.userId }, (tx) =>
      tx.invitation.updateMany({ where: { email: dave.address }, data: { expiresAt: new Date(Date.now() - 1000) } }),
    );
    expect((await request(app).post("/api/v1/invitations/accept").set(H(dave.token)).send({ token: td })).status).toBe(
      400,
    );
  });

  it("a token whose org part is swapped for another org fails (secret is bound to its org)", async () => {
    const alice = await user();
    const a = await org(alice, "Org A");
    const b = await org(alice, "Org B");
    const bob = await user();
    await request(app)
      .post(`/api/v1/organizations/${a}/invitations`)
      .set(H(alice.token))
      .send({ email: bob.address, roleKey: "org_admin" });
    await settle();
    const token = new URL(
      (email.lastTo(bob.address, "organization_invitation")!.data as { link: string }).link,
    ).hash.slice(7);
    const swapped = `${b}${token.slice(36)}`;
    expect(
      (await request(app).post("/api/v1/invitations/accept").set(H(bob.token)).send({ token: swapped })).status,
    ).toBe(400);
    expect((await request(app).get(`/api/v1/organizations/${b}`).set(H(bob.token))).status).toBe(404);
  });

  it("rejects duplicate pending invitations and inviting existing members", async () => {
    const alice = await user();
    const id = await org(alice);
    const bob = await user();
    const to = `${unique("dup")}@test.consentos.invalid`;
    await request(app)
      .post(`/api/v1/organizations/${id}/invitations`)
      .set(H(alice.token))
      .send({ email: to, roleKey: "viewer" })
      .expect(201);
    expect(
      (
        await request(app)
          .post(`/api/v1/organizations/${id}/invitations`)
          .set(H(alice.token))
          .send({ email: to.toUpperCase(), roleKey: "viewer" })
      ).status,
    ).toBe(409);
    await join(id, alice, "viewer", bob);
    expect(
      (
        await request(app)
          .post(`/api/v1/organizations/${id}/invitations`)
          .set(H(alice.token))
          .send({ email: bob.address, roleKey: "auditor" })
      ).status,
    ).toBe(409);
  });

  it("unverified accounts cannot accept invitations", async () => {
    const alice = await user();
    const id = await org(alice);
    const bob = await user();
    await request(app)
      .post(`/api/v1/organizations/${id}/invitations`)
      .set(H(alice.token))
      .send({ email: bob.address, roleKey: "viewer" });
    await settle();
    const token = new URL(
      (email.lastTo(bob.address, "organization_invitation")!.data as { link: string }).link,
    ).hash.slice(7);
    await db.user.update({ where: { id: bob.userId }, data: { emailVerifiedAt: null } });
    expect((await request(app).post("/api/v1/invitations/accept").set(H(bob.token)).send({ token })).status).toBe(403);
  });
});
