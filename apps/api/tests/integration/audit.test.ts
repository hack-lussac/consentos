import { Redis } from "ioredis";
import pg from "pg";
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
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 8 });
  redis = new Redis(requireEnv("REDIS_URL"));
  const config = loadConfig({
    ...baseEnv,
    DATABASE_URL: requireEnv("DATABASE_URL"),
    REDIS_URL: requireEnv("REDIS_URL"),
    RATE_LIMIT_PREFIX: `t:${unique("a").toLowerCase()}`,
  });
  const logger = createLogger({ level: "silent", destination: captureLogs().stream });
  email = new CapturingEmailSender();
  app = createApp({
    config,
    logger,
    healthChecks: [],
    apiRouter: buildApi({ config, logger, db, redis, email }).router,
  });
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

async function user(): Promise<U> {
  const address = `${unique("aud")}@test.consentos.invalid`;
  await request(app)
    .post("/api/v1/auth/register")
    .send({ email: address, password: PASSWORD, displayName: "Auditee" })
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
async function org(owner: U) {
  const id = (
    await request(app)
      .post("/api/v1/organizations")
      .set(H(owner.token))
      .send({ name: "Audited Co", slug: unique("aud").toLowerCase(), dataRegion: "eu" })
      .expect(201)
  ).body.id as string;
  await grantPlan(id);
  return id;
}
async function inviteToken(orgId: string, admin: U, to: string, roleKey = "viewer") {
  const inv = await request(app)
    .post(`/api/v1/organizations/${orgId}/invitations`)
    .set(H(admin.token))
    .send({ email: to, roleKey })
    .expect(201);
  await settle();
  return {
    id: inv.body.id as string,
    token: new URL((email.lastTo(to, "organization_invitation")!.data as { link: string }).link).hash.slice(7),
  };
}
async function logs(orgId: string, u: U, query = "") {
  return (
    await request(app).get(`/api/v1/organizations/${orgId}/audit-logs?limit=100${query}`).set(H(u.token)).expect(200)
  ).body;
}
const actions = async (orgId: string, u: U) => (await logs(orgId, u)).data.map((r: { action: string }) => r.action);

describe("every organization action is audited exactly once, in the same transaction", () => {
  it("records each mutation with the right action, actor, resource and request id", async () => {
    const admin = await user();
    const orgId = await org(admin);
    const expectOne = async (action: string, run: () => Promise<request.Response | void>) => {
      const before = (await logs(orgId, admin)).data.length;
      const res = await run();
      const after = await logs(orgId, admin);
      expect(after.data.length, action).toBe(before + 1);
      expect(after.data[0].action, action).toBe(action);
      expect(after.data[0].actorUserId).toBeTruthy();
      if (res && "headers" in res) expect(after.data[0].requestId).toBe(res.headers["x-request-id"]);
      return after.data[0];
    };
    expect(await actions(orgId, admin)).toEqual(["organization.created"]);

    await expectOne("organization.updated", () =>
      request(app).patch(`/api/v1/organizations/${orgId}`).set(H(admin.token)).send({ name: "Renamed Co" }),
    );
    const bob = await user();
    const inv = await inviteToken(orgId, admin, bob.address);
    expect((await logs(orgId, admin)).data[0].action).toBe("invitation.created");
    const accepted = await expectOne("invitation.accepted", () =>
      request(app).post("/api/v1/invitations/accept").set(H(bob.token)).send({ token: inv.token }),
    );
    expect(accepted.actorUserId).toBe(bob.userId);
    const changed = await expectOne("member.role_changed", () =>
      request(app)
        .patch(`/api/v1/organizations/${orgId}/members/${bob.userId}`)
        .set(H(admin.token))
        .send({ roleKey: "auditor" }),
    );
    expect(changed.metadata).toEqual({ role: { from: "viewer", to: "auditor" } });
    await expectOne("member.updated", () =>
      request(app)
        .patch(`/api/v1/organizations/${orgId}/members/${bob.userId}`)
        .set(H(admin.token))
        .send({ status: "suspended" }),
    );
    await expectOne("member.removed", () =>
      request(app).delete(`/api/v1/organizations/${orgId}/members/${bob.userId}`).set(H(admin.token)),
    );
    const carol = await user();
    const inv2 = await inviteToken(orgId, admin, carol.address);
    await expectOne("invitation.revoked", () =>
      request(app).delete(`/api/v1/organizations/${orgId}/invitations/${inv2.id}`).set(H(admin.token)),
    );
    await expectOne("role.created", () =>
      request(app)
        .post(`/api/v1/organizations/${orgId}/roles`)
        .set(H(admin.token))
        .send({ key: "custom:legal", name: "Legal", permissions: ["organization:read"] }),
    );
    const upd = await expectOne("role.updated", () =>
      request(app)
        .patch(`/api/v1/organizations/${orgId}/roles/custom:legal`)
        .set(H(admin.token))
        .send({ permissions: ["organization:read", "member:read"] }),
    );
    expect(upd.metadata).toEqual({ permissionsAdded: ["member:read"], permissionsRemoved: [] });
    await expectOne("role.deleted", () =>
      request(app).delete(`/api/v1/organizations/${orgId}/roles/custom:legal`).set(H(admin.token)),
    );
    const dave = await user();
    await request(app)
      .post("/api/v1/invitations/accept")
      .set(H(dave.token))
      .send({ token: (await inviteToken(orgId, admin, dave.address)).token })
      .expect(200);
    await expectOne("member.left", () =>
      request(app).delete(`/api/v1/organizations/${orgId}/members/${dave.userId}`).set(H(dave.token)),
    );

    const verdict = await request(app)
      .get(`/api/v1/organizations/${orgId}/audit-logs/verify`)
      .set(H(admin.token))
      .expect(200);
    expect(verdict.body).toMatchObject({ valid: true, checked: 15 });
  });

  it("a rejected action (409 last-admin guard) leaves no audit row behind", async () => {
    const admin = await user();
    const orgId = await org(admin);
    const before = (await logs(orgId, admin)).data.length;
    await request(app).delete(`/api/v1/organizations/${orgId}/members/${admin.userId}`).set(H(admin.token)).expect(409);
    await request(app)
      .patch(`/api/v1/organizations/${orgId}/members/${admin.userId}`)
      .set(H(admin.token))
      .send({ roleKey: "viewer" })
      .expect(409);
    expect((await logs(orgId, admin)).data.length).toBe(before);
  });

  it("never records the invitee's email or any secret", async () => {
    const admin = await user();
    const orgId = await org(admin);
    const to = `${unique("pii")}@test.consentos.invalid`;
    const inv = await inviteToken(orgId, admin, to);
    const csv = (
      await request(app).get(`/api/v1/organizations/${orgId}/audit-logs/export`).set(H(admin.token)).expect(200)
    ).text;
    const json = JSON.stringify(await logs(orgId, admin));
    for (const s of [to, inv.token, inv.token.slice(37), PASSWORD]) {
      expect(json).not.toContain(s);
      expect(csv).not.toContain(s);
    }
  });
});

describe("chain integrity", () => {
  it("concurrent actions produce a gapless, valid chain", async () => {
    const admin = await user();
    const orgId = await org(admin);
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        request(app)
          .post(`/api/v1/organizations/${orgId}/roles`)
          .set(H(admin.token))
          .send({ key: `custom:r${i}`, name: `Role ${i}`, permissions: ["organization:read"] })
          .expect(201),
      ),
    );
    const all = (await logs(orgId, admin)).data
      .map((r: { seq: string }) => Number(r.seq))
      .sort((a: number, b: number) => a - b);
    expect(all).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
    expect(
      (await request(app).get(`/api/v1/organizations/${orgId}/audit-logs/verify`).set(H(admin.token))).body,
    ).toMatchObject({ valid: true, checked: 13 });
  });

  it("TAMPERING by a database superuser (bypassing RLS and triggers) is detected and located", async () => {
    const admin = await user();
    const orgId = await org(admin);
    await request(app).patch(`/api/v1/organizations/${orgId}`).set(H(admin.token)).send({ name: "Second" }).expect(200);
    await request(app).patch(`/api/v1/organizations/${orgId}`).set(H(admin.token)).send({ name: "Third" }).expect(200);
    const su = new pg.Client({ connectionString: requireEnv("DATABASE_SUPERUSER_URL") });
    await su.connect();
    try {
      // The strongest insider: superuser, triggers disabled for the session.
      await su.query("SET session_replication_role = replica");
      await su.query(
        "UPDATE audit_logs SET metadata = jsonb_set(metadata, '{changes,name,to}', '\"Innocent\"') WHERE organization_id = $1 AND seq = 2",
        [orgId],
      );
    } finally {
      await su.end();
    }
    const verdict = await request(app)
      .get(`/api/v1/organizations/${orgId}/audit-logs/verify`)
      .set(H(admin.token))
      .expect(200);
    expect(verdict.body).toMatchObject({ valid: false, brokenAtSeq: "2", reason: "hash_mismatch" });
  });

  it("DELETION of a row by a superuser is detected as a gap", async () => {
    const admin = await user();
    const orgId = await org(admin);
    for (const n of ["B co", "C co", "D co"])
      await request(app).patch(`/api/v1/organizations/${orgId}`).set(H(admin.token)).send({ name: n }).expect(200);
    const su = new pg.Client({ connectionString: requireEnv("DATABASE_SUPERUSER_URL") });
    await su.connect();
    try {
      await su.query("SET session_replication_role = replica");
      await su.query("DELETE FROM audit_logs WHERE organization_id = $1 AND seq = 3", [orgId]);
    } finally {
      await su.end();
    }
    const verdict = await request(app)
      .get(`/api/v1/organizations/${orgId}/audit-logs/verify`)
      .set(H(admin.token))
      .expect(200);
    expect(verdict.body).toMatchObject({ valid: false, brokenAtSeq: "4", reason: "sequence_gap" });
  });
});

describe("access to audit logs", () => {
  it("viewers cannot read them; auditors can read and export; non-members get 404", async () => {
    const admin = await user();
    const orgId = await org(admin);
    const viewer = await user();
    await request(app)
      .post("/api/v1/invitations/accept")
      .set(H(viewer.token))
      .send({ token: (await inviteToken(orgId, admin, viewer.address, "viewer")).token });
    const auditor = await user();
    await request(app)
      .post("/api/v1/invitations/accept")
      .set(H(auditor.token))
      .send({ token: (await inviteToken(orgId, admin, auditor.address, "auditor")).token });
    const outsider = await user();
    await request(app).get(`/api/v1/organizations/${orgId}/audit-logs`).set(H(viewer.token)).expect(403);
    await request(app).get(`/api/v1/organizations/${orgId}/audit-logs`).set(H(auditor.token)).expect(200);
    await request(app).get(`/api/v1/organizations/${orgId}/audit-logs/export`).set(H(auditor.token)).expect(200);
    for (const p of ["", "/verify", "/export"])
      await request(app).get(`/api/v1/organizations/${orgId}/audit-logs${p}`).set(H(outsider.token)).expect(404);
  });

  it("one organization's log never contains another's events", async () => {
    const a = await user();
    const b = await user();
    const orgA = await org(a);
    const orgB = await org(b);
    await request(app)
      .patch(`/api/v1/organizations/${orgB}`)
      .set(H(b.token))
      .send({ name: "B Secret Project" })
      .expect(200);
    const aLogs = await logs(orgA, a);
    expect(JSON.stringify(aLogs)).not.toContain("B Secret Project");
    expect(aLogs.data.every((r: { resourceId: string | null }) => r.resourceId !== orgB)).toBe(true);
  });

  it("paginates with a cursor and filters by action", async () => {
    const admin = await user();
    const orgId = await org(admin);
    for (let i = 0; i < 4; i++)
      await request(app)
        .patch(`/api/v1/organizations/${orgId}`)
        .set(H(admin.token))
        .send({ name: `Name ${i}` })
        .expect(200);
    const p1 = (await request(app).get(`/api/v1/organizations/${orgId}/audit-logs?limit=2`).set(H(admin.token))).body;
    expect(p1.data.map((r: { seq: string }) => r.seq)).toEqual(["5", "4"]);
    const p2 = (
      await request(app)
        .get(`/api/v1/organizations/${orgId}/audit-logs?limit=2&cursor=${p1.nextCursor}`)
        .set(H(admin.token))
    ).body;
    expect(p2.data.map((r: { seq: string }) => r.seq)).toEqual(["3", "2"]);
    const filtered = (
      await request(app)
        .get(`/api/v1/organizations/${orgId}/audit-logs?action=organization.created`)
        .set(H(admin.token))
    ).body;
    expect(filtered.data).toHaveLength(1);
    expect(
      (await request(app).get(`/api/v1/organizations/${orgId}/audit-logs?action=DROP%20TABLE`).set(H(admin.token)))
        .status,
    ).toBe(400);
  });

  it("CSV export is a download with a header row and one line per event", async () => {
    const admin = await user();
    const orgId = await org(admin);
    const res = await request(app)
      .get(`/api/v1/organizations/${orgId}/audit-logs/export`)
      .set(H(admin.token))
      .expect(200);
    expect(res.headers["content-type"]).toMatch(/^text\/csv/);
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="audit-log-/);
    const lines = res.text.trim().split("\r\n");
    expect(lines[0]).toBe(
      "seq,created_at,action,result,resource_type,resource_id,actor_user_id,actor_type,request_id,source_ip,metadata,hash",
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^1,.*,organization\.created,success,organization,/);
  });
});
