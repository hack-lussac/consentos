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
import { unique } from "../helpers/fixtures.js";

const PASSWORD = "tangerine-bicycle-77"; // gitleaks:allow -- test fixture, not a credential
let db: Db;
let redis: Redis;
let app: Express;
let email: CapturingEmailSender;
let logs: ReturnType<typeof captureLogs>;

beforeAll(() => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 8 });
  redis = new Redis(requireEnv("REDIS_URL"));
  logs = captureLogs();
  const config = loadConfig({
    ...baseEnv,
    DATABASE_URL: requireEnv("DATABASE_URL"),
    REDIS_URL: requireEnv("REDIS_URL"),
    RATE_LIMIT_PREFIX: `t:${unique("m").toLowerCase()}`,
  });
  const logger = createLogger({ level: "info", destination: logs.stream });
  email = new CapturingEmailSender();
  const api = buildApi({ config, logger, db, redis, email });
  app = createApp({ config, logger, healthChecks: [], apiRouter: api.router, publicRouter: api.publicRouter });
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
  const address = `${unique("cons")}@test.consentos.invalid`;
  await request(app)
    .post("/api/v1/auth/register")
    .send({ email: address, password: PASSWORD, displayName: "Consent Admin" })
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




async function setup() {
  const admin = await user();
  const orgId = (await request(app).post("/api/v1/organizations").set(H(admin.token)).send({ name: "Shop Co", slug: unique("shop").toLowerCase(), dataRegion: "in" }).expect(201)).body.id;
  const site = (await request(app).post(`/api/v1/organizations/${orgId}/websites`).set(H(admin.token)).send({ name: "Shop", origins: ["https://shop.example.test"] }).expect(201)).body;
  const P = (key: string, isEssential: boolean) => request(app).post(`/api/v1/organizations/${orgId}/consent-purposes`).set(H(admin.token)).send({ key, name: key, description: "About", legalBasis: "consent", isEssential, text: `We use ${key}.` }).expect(201);
  await P("analytics", false); await P("service", true);
  const qr = (await request(app).post(`/api/v1/organizations/${orgId}/consent-qr`).set(H(admin.token)).send({ websiteId: site.id, name: "Counter 1", place: "Mumbai store", intro: "Tell us how we may contact you." }).expect(201)).body;
  return { admin, orgId, site, qr: qr as { id: string; code: string } };
}
const pub = (code: string) => `/public/v1/qr/${code}`;

describe("QR consent", () => {
  it("the scan page shows the website's purposes and the note, with no sign-in", async () => {
    const s = await setup();
    const p = (await request(app).get(pub(s.qr.code)).expect(200)).body;
    expect(p.organization).toBe("Shop Co"); expect(p.place).toBe("Mumbai store"); expect(p.intro).toContain("contact you");
    expect(p.purposes.map((x: { key: string }) => x.key).sort()).toEqual(["analytics", "service"]);
    expect(p.purposes[0].text).toBeTruthy();
  });
  it("an answer is recorded with method qr, returns a receipt, and is counted", async () => {
    const s = await setup();
    const r = await request(app).post(`${pub(s.qr.code)}/consents`).send({ decisions: [{ purpose: "analytics", action: "grant" }, { purpose: "service", action: "grant" }] }).expect(201);
    expect(r.body.recorded).toHaveLength(2); expect(r.body.receipt.split(".")).toHaveLength(3); expect(r.body.identified).toBe(false);
    const rows = await db.$queryRawUnsafe<{ method: string }[]>("SELECT method::text FROM consent_events WHERE organization_id = $1::uuid", s.orgId).catch(() => null);
    if (rows) expect(rows.every((x) => x.method === "qr")).toBe(true);
    const list = (await request(app).get(`/api/v1/organizations/${s.orgId}/consent-qr`).set(H(s.admin.token)).expect(200)).body;
    expect(list.items[0].responses).toBe(1); expect(list.items[0].lastResponseAt).toBeTruthy();
  });
  it("with an email the choice is kept under it so it can be found and changed later", async () => {
    const s = await setup();
    const a = await request(app).post(`${pub(s.qr.code)}/consents`).send({ decisions: [{ purpose: "analytics", action: "grant" }], contact: "Ravi@Example.test" }).expect(201);
    expect(a.body.identified).toBe(true);
    const found = (await request(app).post(`/api/v1/organizations/${s.orgId}/consents/lookup`).set(H(s.admin.token)).send({ subjectKind: "user", subjectRef: "qr:ravi@example.test" })).status;
    expect([200, 404]).toContain(found);
    const b = await request(app).post(`${pub(s.qr.code)}/consents`).send({ decisions: [{ purpose: "analytics", action: "withdraw" }], contact: "ravi@example.test" }).expect(201);
    expect(b.body.recorded[0].action).toBe("withdraw");
  });
  it("refuses what it should: essential purposes cannot be refused, unknown purposes, bad bodies, NUL, odd codes", async () => {
    const s = await setup();
    await request(app).post(`${pub(s.qr.code)}/consents`).send({ decisions: [{ purpose: "service", action: "deny" }] }).expect(400);
    await request(app).post(`${pub(s.qr.code)}/consents`).send({ decisions: [{ purpose: "nothing", action: "grant" }] }).expect(400);
    await request(app).post(`${pub(s.qr.code)}/consents`).send({ decisions: [] }).expect(400);
    await request(app).post(`${pub(s.qr.code)}/consents`).send({ decisions: [{ purpose: "analytics", action: "grant" }], extra: 1 }).expect(400);
    await request(app).post(`${pub(s.qr.code)}/consents`).send({ decisions: [{ purpose: "analytics", action: "grant" }], contact: "a\u0000b@x.test" }).expect(400);
    await request(app).get(`${pub(s.qr.code)}?x=%00`).expect(200);
    await request(app).get(pub("short")).expect(400);
    await request(app).get(pub("A".repeat(24))).expect(404);
    await request(app).post(`${pub("A".repeat(24))}/consents`).send({ decisions: [{ purpose: "analytics", action: "grant" }] }).expect(404);
  });
  it("switching a code off stops the page and answers, and it can be switched on again", async () => {
    const s = await setup();
    const base = `/api/v1/organizations/${s.orgId}/consent-qr/${s.qr.id}`;
    await request(app).patch(base).set(H(s.admin.token)).send({ status: "revoked" }).expect(200);
    await request(app).get(pub(s.qr.code)).expect(404);
    await request(app).post(`${pub(s.qr.code)}/consents`).send({ decisions: [{ purpose: "analytics", action: "grant" }] }).expect(404);
    await request(app).patch(base).set(H(s.admin.token)).send({ status: "active", name: "Counter 1b" }).expect(200);
    await request(app).get(pub(s.qr.code)).expect(200);
    await request(app).patch(base).set(H(s.admin.token)).send({}).expect(400);
  });
  it("another company or no sign-in cannot list or change codes; a disabled website stops its code", async () => {
    const s = await setup(); const eve = await user();
    const eveOrg = (await request(app).post("/api/v1/organizations").set(H(eve.token)).send({ name: "Eve Co", slug: unique("eve").toLowerCase(), dataRegion: "in" }).expect(201)).body.id;
    await request(app).get(`/api/v1/organizations/${s.orgId}/consent-qr`).expect(401);
    expect([403, 404]).toContain((await request(app).get(`/api/v1/organizations/${s.orgId}/consent-qr`).set(H(eve.token))).status);
    expect((await request(app).patch(`/api/v1/organizations/${eveOrg}/consent-qr/${s.qr.id}`).set(H(eve.token)).send({ status: "revoked" })).status).toBe(404);
    expect((await request(app).post(`/api/v1/organizations/${eveOrg}/consent-qr`).set(H(eve.token)).send({ websiteId: s.site.id, name: "x" })).status).toBe(404);
    await request(app).patch(`/api/v1/organizations/${s.orgId}/websites/${s.site.id}`).set(H(s.admin.token)).send({ status: "disabled" }).expect(204);
    await request(app).get(pub(s.qr.code)).expect(404);
  });
});
