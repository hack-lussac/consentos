import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createLogger } from "../../src/common/logger.js";
import { createDb, type Db } from "../../src/database/index.js";
import { notifySupportRequest } from "../../src/modules/access/support-notice.js";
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




describe("support access request email", () => {
  it("emails each company administrator once, with the reason and the approve link, and not the requesting staff", async () => {
    const admin = await user(); const staff = await user();
    const orgId = (await request(app).post("/api/v1/organizations").set(H(admin.token)).send({ name: "Notice Co", slug: unique("nt").toLowerCase(), dataRegion: "in" }).expect(201)).body.id;
    const mail = new CapturingEmailSender();
    const r = await notifySupportRequest(db, { email: mail, publicWebUrl: "https://app.example.test/" }, { orgId, staffUserId: staff.userId, reason: "Customer cannot see\nher banner", level: "read" });
    expect(r.sent).toBe(1);
    const m = mail.lastTo(admin.address, "dpdp_notice")!;
    const d = m.data as { subject: string; body: string; orgName: string };
    expect(d.orgName).toBe("Notice Co"); expect(d.subject).toContain("Support access requested");
    expect(d.body).toContain("Customer cannot see her banner"); expect(d.body).toContain(`https://app.example.test/o/${orgId}/access`);
    expect(d.body).toContain("view your workspace"); expect(mail.lastTo(staff.address)).toBeUndefined();
  });
  it("a manage request says so, and a mail failure or no mail setup never throws", async () => {
    const admin = await user(); const staff = await user();
    const orgId = (await request(app).post("/api/v1/organizations").set(H(admin.token)).send({ name: "Notice Two", slug: unique("nt").toLowerCase(), dataRegion: "in" }).expect(201)).body.id;
    const mail = new CapturingEmailSender();
    await notifySupportRequest(db, { email: mail }, { orgId, staffUserId: staff.userId, reason: "x", level: "manage" });
    expect((mail.lastTo(admin.address)!.data as { body: string }).body).toContain("view and change");
    const broken = { send: async () => { throw new Error("mail down"); } };
    expect((await notifySupportRequest(db, { email: broken }, { orgId, staffUserId: staff.userId, reason: "x", level: "read" })).sent).toBe(0);
    expect((await notifySupportRequest(db, {}, { orgId, staffUserId: staff.userId, reason: "x", level: "read" })).sent).toBe(0);
  });
});
