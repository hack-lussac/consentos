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
const SHOP = "https://shop.example.test";
const fetched = vi.hoisted(() => ({ html: "", url: "", fail: null as null | { status: number; code: string } }));
vi.mock("../../src/modules/dpdp/site-scanner.js", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/dpdp/site-scanner.js")>()),
  fetchPage: async (u: string) => {
    if (fetched.fail) { const { BadRequestError } = await import("../../src/common/errors.js"); throw new BadRequestError("The scan target resolves to a restricted or unsupported network address."); }
    fetched.url = u; return { url: u, status: 200, html: fetched.html, setCookies: [] };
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
    RATE_LIMIT_PREFIX: `t:${unique("c").toLowerCase()}`,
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
  const site = (await request(app).post(`/api/v1/organizations/${orgId}/websites`).set(H(admin.token)).send({ name: "Shop", origins: [SHOP] }).expect(201)).body;
  return { admin, orgId, websiteId: site.id as string, key: site.publicKey as string };
}
const check = (s: { admin: U; orgId: string; websiteId: string }, body: object = {}) =>
  request(app).post(`/api/v1/organizations/${s.orgId}/websites/${s.websiteId}/consent-mode-check`).set(H(s.admin.token)).send(body);
const page = (key: string, head: string) => `<html><head>${head}</head></html>`;
const LOADER = (key: string) => `<script src="https://api.example.test/public/v1/c/${key}.js"></script>`;
const GA = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-TEST12345"></script>`;

describe("consent mode check", () => {
  it("reads the registered home page and reports a correct set-up", async () => {
    const s = await setup(); fetched.fail = null; fetched.html = page(s.key, LOADER(s.key) + GA);
    const r = await check(s).expect(200);
    expect(fetched.url).toBe(SHOP);
    expect(r.body.verdict).toBe("READY"); expect(r.body.googleIds).toEqual(["G-TEST12345"]);
    expect(r.body.signals).toHaveLength(7);
  });
  it("flags a Google tag that loads first", async () => {
    const s = await setup(); fetched.html = page(s.key, GA + LOADER(s.key));
    const r = await check(s, { url: `${SHOP}/checkout` }).expect(200);
    expect(fetched.url).toBe(`${SHOP}/checkout`);
    expect(r.body.verdict).toBe("PROBLEMS");
    expect(r.body.checks.find((c: { code: string }) => c.code === "ORDER").status).toBe("FAIL");
  });
  it("refuses a page on a different address, odd input and a missing website", async () => {
    const s = await setup();
    await check(s, { url: "https://evil.example.com/x" }).expect(400);
    await check(s, { url: "a\u0000b" }).expect(400);
    await check(s, { nope: 1 }).expect(400);
    await request(app).post(`/api/v1/organizations/${s.orgId}/websites/01a24c18-0000-7000-8000-000000000000/consent-mode-check`).set(H(s.admin.token)).send({}).expect(404);
  });
  it("is not available to another company or without sign-in", async () => {
    const s = await setup(); const other = await setup();
    await request(app).post(`/api/v1/organizations/${s.orgId}/websites/${s.websiteId}/consent-mode-check`).send({}).expect(401);
    const r = await request(app).post(`/api/v1/organizations/${s.orgId}/websites/${s.websiteId}/consent-mode-check`).set(H(other.admin.token)).send({});
    expect([403, 404]).toContain(r.status);
    // a website of another company, asked about through your own company
    const r2 = await request(app).post(`/api/v1/organizations/${other.orgId}/websites/${s.websiteId}/consent-mode-check`).set(H(other.admin.token)).send({});
    expect(r2.status).toBe(404);
  });
  it("passes on the scanner's refusal (private addresses are never fetched)", async () => {
    const s = await setup(); fetched.fail = { status: 400, code: "unsafe_scan_target" };
    const r = await check(s);
    fetched.fail = null;
    expect(r.status).toBe(400);
  });
  it("limits how often a company can run it", async () => {
    const s = await setup(); fetched.fail = null; fetched.html = page(s.key, LOADER(s.key));
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await check(s)).status);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes).toContain(429);
  });
});
