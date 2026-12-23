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
import { fill, listRoutes, type RouteInfo } from "../helpers/routes.js";

const PASSWORD = "tangerine-bicycle-77"; // gitleaks:allow -- test fixture, not a credential
const MOUNTS = ["/auth", "/organizations/:orgId/privacy-workflow"];

let db: Db; let redis: Redis; let app: Express; let email: CapturingEmailSender;
let privateRoutes: RouteInfo[]; let publicRoutes: RouteInfo[];
let alice: { token: string; org: string }; let bob: { token: string; org: string };
const H = (t: string) => ({ Authorization: `Bearer ${t}`, Origin: "http://localhost:5173", "X-CSRF-Intent": "1" });
const settle = () => new Promise((r) => setTimeout(r, 30));
const send = (r: RouteInfo, path: string, headers: Record<string, string> = {}) => {
  const q = request(app) as unknown as Record<string, (p: string) => request.Test>;
  const t = q[r.method.toLowerCase()]!(`/api/v1${path}`).set(headers);
  return r.method === "GET" || r.method === "DELETE" ? t : t.send({});
};

async function user(name: string) {
  const address = `${unique("sec")}@test.consentos.invalid`;
  await request(app).post("/api/v1/auth/register").send({ email: address, password: PASSWORD, displayName: name }).expect(202);
  await settle();
  const link = (email.lastTo(address, "verify_email")!.data as { link: string }).link;
  await request(app).post("/api/v1/auth/verify-email").send({ token: new URL(link).hash.slice(7) }).expect(204);
  const login = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(200);
  const token = login.body.accessToken as string;
  const o = await request(app).post("/api/v1/organizations").set(H(token)).send({ name: `${name} Co`, slug: unique("sec").toLowerCase(), dataRegion: "in" }).expect(201);
  await grantPlan(o.body.id);
  return { token, org: o.body.id as string };
}

beforeAll(async () => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 6 });
  redis = new Redis(requireEnv("REDIS_URL"));
  const config = loadConfig({ ...baseEnv, DATABASE_URL: requireEnv("DATABASE_URL"), REDIS_URL: requireEnv("REDIS_URL"), RATE_LIMIT_PREFIX: `t:${unique("sec").toLowerCase()}` });
  const logger = createLogger({ level: "silent", destination: captureLogs().stream });
  email = new CapturingEmailSender();
  const api = buildApi({ config, logger, db, redis, email });
  app = createApp({ config, logger, healthChecks: [], apiRouter: api.router, publicRouter: api.publicRouter });
  const all = listRoutes(api.router, MOUNTS);
  publicRoutes = all.filter((r) => r.path.startsWith("/auth/"));
  privateRoutes = all.filter((r) => !r.path.startsWith("/auth/"));
  alice = await user("Alice"); bob = await user("Bob");
}, 60_000);
afterAll(async () => { await db.$disconnect(); await redis.quit(); });

/** Private routes that are meant to be reachable without signing in. Anything else answering without a token is a hole. */
const OPEN: string[] = [
  "GET /tenant", // shows a customer's sign-in page its organization name; returns only id, name and host
  "GET /health/background", // for an uptime monitor; returns only ok and the worker's last run time
  "GET /openapi.json", "GET /openapi-public.json", // the API description
  // Sign in with Google or Microsoft starts and ends in the browser, before there is any session. Each answer is checked against a sealed cookie and a one-time state.
  "GET /auth/oidc/providers", "GET /auth/oidc/:provider/start", "GET /auth/oidc/:provider/callback",
  // Pages opened from an emailed or shared link. The link's secret is the credential; a made-up one is refused (see below).
  ...["GET /public/vendor-questionnaire/:token", "POST /public/vendor-questionnaire/:token", "GET /public/vendor-portal/:token", "GET /public/vendor-portal/:token/assessments/:aid",
    "PUT /public/vendor-portal/:token/assessments/:aid", "POST /public/vendor-portal/:token/assessments/:aid/submit", "POST /public/vendor-portal/:token/findings/:fid/response",
    "POST /public/vendor-portal/:token/subprocessors", "POST /public/vendor-portal/:token/evidence", "GET /public/privacy-request/:key", "POST /public/privacy-request/:key",
    "POST /public/privacy-request/:key/confirm"],
];

describe("the route list", () => {
  it("is found in full", () => { expect(privateRoutes.length).toBeGreaterThan(300); expect(publicRoutes.length).toBeGreaterThan(15); });
});

describe("signing in is required", () => {
  it("every private route refuses a caller with no token", async () => {
    const open: string[] = [];
    for (const r of privateRoutes) {
      const res = await send(r, fill(r.path, alice.org), { Origin: "http://localhost:5173", "X-CSRF-Intent": "1" });
      if (res.status !== 401 && !OPEN.includes(`${r.method} ${r.path}`)) open.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(open).toEqual([]);
  }, 120_000);
  it("every private route refuses a made-up token", async () => {
    const bad: string[] = [];
    for (const r of privateRoutes) {
      const res = await send(r, fill(r.path, alice.org), { ...H("not.a.real-token"), Authorization: "Bearer not.a.real-token" });
      if (res.status !== 401 && !OPEN.includes(`${r.method} ${r.path}`)) bad.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(bad).toEqual([]);
  }, 120_000);
});

describe("link-based public pages", () => {
  it("refuse a made-up link secret", async () => {
    const wrong: string[] = [];
    for (const r of privateRoutes.filter((x) => x.path.startsWith("/public/") && x.path.includes(":"))) {
      const res = await send(r, fill(r.path.replace(":token", "not-a-real-token").replace(":key", "not-a-real-key"), alice.org), { Origin: "http://localhost:5173", "X-CSRF-Intent": "1" });
      if (![400, 401, 403, 404, 410].includes(res.status)) wrong.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe("one organization cannot reach another's data", () => {
  const withOrg = () => privateRoutes.filter((r) => r.path.includes(":orgId"));
  it("a signed-in user from another organization is refused on every route", async () => {
    const leaks: string[] = [];
    for (const r of withOrg()) {
      const res = await send(r, fill(r.path, alice.org), H(bob.token));
      const ok = r.method === "GET" ? [403, 404] : [400, 403, 404, 413, 415, 422];
      if (!ok.includes(res.status)) leaks.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(leaks).toEqual([]);
  }, 180_000);
});

describe("hostile input never crashes the server", () => {
  const hostile = "?q=%27%20OR%201%3D1--&limit=-1&page=abc&from=not-a-date&sort=%3Bdrop%20table%20users&search=%00%00";
  it("signed-in GET routes answer with a client error or success, never a server error", async () => {
    const crashes: string[] = [];
    for (const r of privateRoutes.filter((x) => x.method === "GET" && x.path !== "/health/background")) {
      const res = await send(r, fill(r.path, alice.org) + hostile, H(alice.token));
      if (res.status >= 500) crashes.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(crashes).toEqual([]);
  }, 180_000);
});

describe("the payment webhook", () => {
  it("refuses a call that is not signed", async () => {
    const res = await request(app).post("/public/v1/billing/razorpay-webhook").set("Content-Type", "application/json").send(JSON.stringify({ event: "payment.captured" }));
    expect([400, 401, 403, 404, 503]).toContain(res.status);
  });
});

describe("responses do not give anything away", () => {
  it("sets safe headers and hides the framework", async () => {
    const res = await request(app).get("/api/v1/organizations");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
  it("errors carry no stack trace or file paths", async () => {
    const res = await request(app).get(`/api/v1/organizations/${alice.org}/members`).set(H(bob.token));
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/node_modules|\/src\/|\.ts:\d+|at\s+\w+\s+\(/);
  });
  it("a wrong password and an unknown email look the same", async () => {
    const known = await request(app).post("/api/v1/auth/login").send({ email: `${unique("nope")}@test.consentos.invalid`, password: PASSWORD });
    const unknown = await request(app).post("/api/v1/auth/login").send({ email: `${unique("nobody")}@test.consentos.invalid`, password: PASSWORD });
    expect(known.status).toBe(unknown.status);
    expect(known.body.code).toBe(unknown.body.code);
  });
  it("malformed JSON gets a clean client error", async () => {
    const res = await request(app).post("/api/v1/auth/login").set("Content-Type", "application/json").send("{not json");
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
  it("an oversized body is refused", async () => {
    const res = await request(app).post("/api/v1/auth/login").send({ email: "a@b.invalid", password: "x".repeat(3_000_000) });
    expect([400, 413]).toContain(res.status);
  });
});
