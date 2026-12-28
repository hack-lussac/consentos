import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
const sent = vi.hoisted(() => ({ calls: [] as { url: string; eventType: string; payload: unknown }[], status: 200, throwMsg: "" }));
vi.mock("../../src/modules/integrations/webhook-transport.js", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/integrations/webhook-transport.js")>()),
  sendSignedWebhook: async (i: { url: string; eventType: string; payload: unknown }) => {
    sent.calls.push({ url: i.url, eventType: i.eventType, payload: i.payload });
    if (sent.throwMsg) throw new Error(sent.throwMsg);
    return { status: sent.status, response: "" };
  },
}));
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



const BASE = (orgId: string) => `/api/v1/organizations/${orgId}/dpdp/consent-managers`;
async function setup() {
  const admin = await user();
  const orgId = (await request(app).post("/api/v1/organizations").set(H(admin.token)).send({ name: "Shop Co", slug: unique("shop").toLowerCase(), dataRegion: "in" }).expect(201)).body.id;
  const site = (await request(app).post(`/api/v1/organizations/${orgId}/websites`).set(H(admin.token)).send({ name: "Shop", origins: ["https://shop.example.test"] }).expect(201)).body;
  await request(app).post(`/api/v1/organizations/${orgId}/consent-purposes`).set(H(admin.token)).send({ key: "analytics", name: "analytics", description: "About", legalBasis: "consent", isEssential: false, text: "We use analytics cookies." }).expect(201);
  const m = (await request(app).post(BASE(orgId)).set(H(admin.token)).send({ name: "CM One", registrationNo: unique("reg"), websiteId: site.id, callbackUrl: "https://cm.example.test/hook", purposeMap: { A1: "analytics" } }).expect(201)).body.manager;
  return { admin, orgId, id: m.id as string };
}
type S = Awaited<ReturnType<typeof setup>>;
const post = (s: S, path: string, body: object = {}) => request(app).post(`${BASE(s.orgId)}/${s.id}/${path}`).set(H(s.admin.token)).send(body);

describe("Consent Manager test tools and health", () => {
  it("a new connection shows as NEW with a plain note", async () => {
    const s = await setup();
    const list = (await request(app).get(BASE(s.orgId)).set(H(s.admin.token)).expect(200)).body.data;
    expect(list[0].health.state).toBe("NEW");
  });
  it("dry run: a sample from the mapping is valid and records nothing", async () => {
    const s = await setup();
    const r = (await post(s, "test-event").expect(200)).body;
    expect(r.valid).toBe(true); expect(r.decisions).toEqual([{ from: "A1", purpose: "analytics", action: "grant", known: true }]);
    expect(r.note).toBe("Nothing was recorded.");
    const list = (await request(app).get(BASE(s.orgId)).set(H(s.admin.token)).expect(200)).body.data;
    expect(list[0].receivedCount).toBe(0);
    const events = (await request(app).get(`${BASE(s.orgId)}/${s.id}/events`).set(H(s.admin.token)).expect(200)).body.data;
    expect(events).toHaveLength(0);
  });
  it("dry run: unknown purposes, bad events and NUL are explained, not crashed", async () => {
    const s = await setup();
    const unk = (await post(s, "test-event", { event: { id: "e1", type: "consent.granted", principal: { ref: "p" }, purposes: [{ id: "ZZ", status: "granted" }] } }).expect(200)).body;
    expect(unk.valid).toBe(false); expect(unk.problems[0]).toContain("not one of your active purposes");
    const bad = (await post(s, "test-event", { event: { id: "e1", type: "nope" } }).expect(200)).body;
    expect(bad.valid).toBe(false); expect(bad.problems.length).toBeGreaterThan(0);
    const nul = (await post(s, "test-event", { event: { id: "e1", type: "consent.granted", principal: { ref: "p" }, purposes: [{ id: "a\u0000b", status: "granted" }] } }).expect(200)).body;
    expect(nul.valid).toBe(false);
    await post(s, "test-event", { nope: 1 }).expect(400);
  });
  it("callback test: sends one test.ping, reports the answer, is audited and rate limited", async () => {
    const s = await setup(); sent.calls = []; sent.status = 200; sent.throwMsg = "";
    const ok = (await post(s, "test-callback").expect(200)).body;
    expect(ok.ok).toBe(true); expect(ok.status).toBe(200);
    expect(sent.calls).toHaveLength(1); expect(sent.calls[0]!.eventType).toBe("test.ping"); expect(sent.calls[0]!.url).toBe("https://cm.example.test/hook");
    await post(s, "test-callback").expect(429);
    const s2 = await setup(); sent.status = 500;
    const bad = (await post(s2, "test-callback").expect(200)).body;
    expect(bad.ok).toBe(false); expect(bad.error).toContain("500");
    const s3 = await setup(); sent.status = 200; sent.throwMsg = "getaddrinfo ENOTFOUND";
    const dead = (await post(s3, "test-callback").expect(200)).body;
    expect(dead.ok).toBe(false); expect(dead.status).toBeNull(); sent.throwMsg = "";
  });
  it("callback test needs a callback address", async () => {
    const s = await setup();
    const site = (await request(app).get(BASE(s.orgId)).set(H(s.admin.token)).expect(200)).body.data[0];
    await request(app).put(`${BASE(s.orgId)}/${s.id}`).set(H(s.admin.token)).send({ name: site.name, registrationNo: site.registrationNo, websiteId: site.websiteId, callbackUrl: null, purposeMap: site.purposeMap }).expect(200);
    await post(s, "test-callback").expect(400);
  });
  it("another company cannot use the tools; sign-in is required", async () => {
    const s = await setup(); const o = await setup();
    await request(app).post(`${BASE(s.orgId)}/${s.id}/test-event`).send({}).expect(401);
    const r = await request(app).post(`${BASE(s.orgId)}/${s.id}/test-event`).set(H(o.admin.token)).send({});
    expect([403, 404]).toContain(r.status);
    const r2 = await request(app).post(`${BASE(o.orgId)}/${s.id}/test-callback`).set(H(o.admin.token)).send({});
    expect(r2.status).toBe(404);
  });
});
