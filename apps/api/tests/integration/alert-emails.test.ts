import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createLogger } from "../../src/common/logger.js";
import { createDb, withTenant, type Db } from "../../src/database/index.js";
import { notifySupportRequest } from "../../src/modules/access/support-notice.js";
import { AuditService } from "../../src/modules/audit/index.js";
import { AutomationService } from "../../src/modules/automation/index.js";
import { buildApi } from "../../src/routes/api.js";
import { CapturingEmailSender } from "../../src/modules/notifications/index.js";
import { baseEnv, captureLogs } from "../helpers/app.js";
import { requireEnv } from "../helpers/env.js";
import { unique } from "../helpers/fixtures.js";

const PASSWORD = "tangerine-bicycle-77"; // gitleaks:allow -- test fixture, not a credential
let db: Db; let redis: Redis; let app: Express; let email: CapturingEmailSender; let logs: ReturnType<typeof captureLogs>;

beforeAll(() => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 8 });
  redis = new Redis(requireEnv("REDIS_URL"));
  logs = captureLogs();
  const config = loadConfig({ ...baseEnv, DATABASE_URL: requireEnv("DATABASE_URL"), REDIS_URL: requireEnv("REDIS_URL"), RATE_LIMIT_PREFIX: `t:${unique("m").toLowerCase()}` });
  const logger = createLogger({ level: "info", destination: logs.stream });
  email = new CapturingEmailSender();
  const api = buildApi({ config, logger, db, redis, email });
  app = createApp({ config, logger, healthChecks: [], apiRouter: api.router, publicRouter: api.publicRouter });
});
afterAll(async () => { await db.$disconnect(); await redis.quit(); });

const settle = () => new Promise((r) => setTimeout(r, 30));
const H = (t: string) => ({ Authorization: `Bearer ${t}` });
async function user() {
  const address = `${unique("al")}@test.consentos.invalid`;
  await request(app).post("/api/v1/auth/register").send({ email: address, password: PASSWORD, displayName: "Alert Admin" }).expect(202);
  await settle();
  const link = (email.lastTo(address, "verify_email")!.data as { link: string }).link;
  await request(app).post("/api/v1/auth/verify-email").send({ token: new URL(link).hash.slice(7) }).expect(204);
  const login = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(200);
  return { address, token: login.body.accessToken as string, userId: login.body.user.id as string };
}

describe("alert emails", () => {
  it("saves a clean list, refuses bad ones, tests a saved address, and mails the extras with the summary and support notices", async () => {
    const admin = await user(); const staff = await user();
    const orgId = (await request(app).post("/api/v1/organizations").set(H(admin.token)).send({ name: "Alert Co", slug: unique("al").toLowerCase(), dataRegion: "in" }).expect(201)).body.id;
    const base = `/api/v1/organizations/${orgId}/automation`;
    const ops = `ops-${unique("x").toLowerCase()}@test.consentos.invalid`;

    await request(app).put(`${base}/alert-emails`).set(H(admin.token)).send({ emails: ["not an email"] }).expect(400);
    await request(app).put(`${base}/alert-emails`).set(H(admin.token)).send({ emails: ["a", "b", "c", "d", "e", "f"].map((x) => `${x}@example.com`) }).expect(400);
    const saved = await request(app).put(`${base}/alert-emails`).set(H(admin.token)).send({ emails: [` ${ops.toUpperCase()} `, ops, ""] }).expect(200);
    expect(saved.body.alertEmails).toEqual([ops]);
    expect((await request(app).get(base).set(H(admin.token)).expect(200)).body.settings.alertEmails).toEqual([ops]);

    await request(app).post(`${base}/alert-emails/test`).set(H(admin.token)).send({ email: "stranger@example.com" }).expect(400);
    expect((await request(app).post(`${base}/alert-emails/test`).set(H(admin.token)).send({ email: ops }).expect(200)).body.sent).toBe(true);
    expect((email.lastTo(ops, "breach_notice")!.data as { subject: string }).subject).toContain("test alert email");
    await request(app).post(`${base}/alert-emails/test`).set(H(admin.token)).send({ email: ops }).expect(429);

    const mail = new CapturingEmailSender();
    const svc = new AutomationService(db, new AuditService(db), { email: mail, emailTransport: "capture", publicApiUrl: "https://api.example.test" });
    await svc.sendSummary(orgId);
    expect(mail.lastTo(ops, "breach_notice")).toBeDefined();
    expect(mail.lastTo(admin.address, "breach_notice")).toBeDefined();

    const notice = new CapturingEmailSender();
    expect((await notifySupportRequest(db, { email: notice }, { orgId, staffUserId: staff.userId, reason: "check", level: "read" })).sent).toBe(2);
    expect(notice.lastTo(ops, "dpdp_notice")).toBeDefined();

    const [row] = await withTenant(db, { organizationId: orgId, userId: admin.userId }, (tx) => tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_logs WHERE organization_id = ${orgId}::uuid AND action = 'automation.alert_emails_changed'`);
    expect(row?.n).toBe(1);
  });
  it("someone outside the company cannot change the list", async () => {
    const admin = await user(); const other = await user();
    const orgId = (await request(app).post("/api/v1/organizations").set(H(admin.token)).send({ name: "Alert Two", slug: unique("al").toLowerCase(), dataRegion: "in" }).expect(201)).body.id;
    await request(app).put(`/api/v1/organizations/${orgId}/automation/alert-emails`).set(H(other.token)).send({ emails: ["x@example.com"] }).expect(404);
  });
});
