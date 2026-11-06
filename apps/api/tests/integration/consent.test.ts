import { randomBytes } from "node:crypto";
import { Redis } from "ioredis";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createLogger } from "../../src/common/logger.js";
import { createDb, withTenant, type Db } from "../../src/database/index.js";
import { buildApi } from "../../src/routes/api.js";
import { CapturingEmailSender } from "../../src/modules/notifications/index.js";
import { verifyReceipt } from "../../src/modules/consent/index.js";
import { baseEnv, captureLogs } from "../helpers/app.js";
import { requireEnv } from "../helpers/env.js";
import { unique } from "../helpers/fixtures.js";

const PASSWORD = "tangerine-bicycle-77"; // gitleaks:allow -- test fixture, not a credential
const SHOP = "https://shop.example.test";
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
const visitorId = () => randomBytes(18).toString("base64url");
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

interface Setup {
  admin: U;
  orgId: string;
  websiteId: string;
  key: string;
}
async function setup(opts: { expiresAfterDays?: number } = {}): Promise<Setup> {
  const admin = await user();
  const orgId = (
    await request(app)
      .post("/api/v1/organizations")
      .set(H(admin.token))
      .send({ name: "Shop Co", slug: unique("shop").toLowerCase(), dataRegion: "in" })
      .expect(201)
  ).body.id;
  const site = (
    await request(app)
      .post(`/api/v1/organizations/${orgId}/websites`)
      .set(H(admin.token))
      .send({ name: "Shop", origins: [SHOP, "https://www.shop.example.test"] })
      .expect(201)
  ).body;
  const purpose = (key: string, legalBasis: string, isEssential = false, extra: object = {}) =>
    request(app)
      .post(`/api/v1/organizations/${orgId}/consent-purposes`)
      .set(H(admin.token))
      .send({
        key,
        name: key,
        description: `About ${key}`,
        legalBasis,
        isEssential,
        text: `We use ${key} cookies to run the shop.`,
        ...extra,
      })
      .expect(201);
  await purpose("necessary", "contract", true);
  await purpose(
    "analytics",
    "consent",
    false,
    opts.expiresAfterDays ? { expiresAfterDays: opts.expiresAfterDays } : {},
  );
  await purpose("marketing", "consent");
  return { admin, orgId, websiteId: site.id, key: site.publicKey };
}

const pub = (key: string, body: object, origin: string | null = SHOP) => {
  const r = request(app).post(`/public/v1/w/${key}/consents`).set("Content-Type", "application/json");
  return (origin ? r.set("Origin", origin) : r).send(body);
};
const lookup = (s: Setup, subjectRef: string, subjectKind = "user") =>
  request(app)
    .post(`/api/v1/organizations/${s.orgId}/consents/lookup`)
    .set(H(s.admin.token))
    .send({ subjectRef, subjectKind });

describe("public website configuration", () => {
  it("returns active purposes with their current text, with CORS only for registered origins", async () => {
    const s = await setup();
    const res = await request(app).get(`/public/v1/w/${s.key}/config`).set("Origin", SHOP).expect(200);
    expect(res.body.purposes.map((p: { key: string }) => p.key)).toEqual(["necessary", "analytics", "marketing"]);
    expect(res.body.purposes[1]).toMatchObject({
      version: 1,
      legalBasis: "consent",
      isEssential: false,
      text: "We use analytics cookies to run the shop.",
    });
    expect(res.headers["access-control-allow-origin"]).toBe(SHOP);
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
    const other = await request(app).get(`/public/v1/w/${s.key}/config`).set("Origin", "https://evil.example");
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("unknown, malformed, swapped-org and rotated keys are 404", async () => {
    const s = await setup();
    const t = await setup();
    await request(app).get("/public/v1/w/not-a-key/config").expect(404);
    const swapped = s.key.replace(/^cos_pk_[0-9a-f]{32}/, `cos_pk_${t.orgId.replace(/-/g, "")}`);
    await request(app).get(`/public/v1/w/${swapped}/config`).expect(404);
    const rotated = (
      await request(app)
        .post(`/api/v1/organizations/${s.orgId}/websites/${s.websiteId}/rotate-key`)
        .set(H(s.admin.token))
        .expect(200)
    ).body.publicKey;
    await request(app).get(`/public/v1/w/${s.key}/config`).expect(404);
    await request(app).get(`/public/v1/w/${rotated}/config`).expect(200);
  });

  it("a disabled website stops accepting anything", async () => {
    const s = await setup();
    await request(app)
      .patch(`/api/v1/organizations/${s.orgId}/websites/${s.websiteId}`)
      .set(H(s.admin.token))
      .send({ status: "disabled" })
      .expect(204);
    await request(app).get(`/public/v1/w/${s.key}/config`).expect(404);
    await pub(s.key, { subjectRef: visitorId(), decisions: [{ purpose: "analytics", action: "grant" }] }).expect(404);
  });
});

describe("public consent collection", () => {
  it("records decisions from a registered origin and returns a receipt verifiable with the published keys", async () => {
    const s = await setup();
    const v = visitorId();
    const res = await pub(s.key, {
      subjectRef: v,
      decisions: [
        { purpose: "necessary", action: "grant" },
        { purpose: "analytics", action: "grant" },
        { purpose: "marketing", action: "deny" },
      ],
      jurisdiction: "IN",
      sdkVersion: "0.2.0",
    });
    expect(res.status).toBe(201);
    expect(res.headers["access-control-allow-origin"]).toBe(SHOP);
    const jwks = (await request(app).get("/public/v1/receipt-keys").expect(200)).body;
    const receipt = await verifyReceipt(res.body.receipt, jwks);
    expect(receipt.organization).toBe(s.orgId);
    expect(Object.fromEntries(receipt.consents.map((c) => [c.purpose, c.status]))).toEqual({
      necessary: "granted",
      analytics: "granted",
      marketing: "denied",
    });
    expect(receipt.consents[0]!.eventHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(receipt)).not.toContain(v); // the visitor id is not in the receipt
  });

  it("refuses requests without an Origin, from unregistered origins, and lookalike origins", async () => {
    const s = await setup();
    const body = { subjectRef: visitorId(), decisions: [{ purpose: "analytics", action: "grant" }] };
    for (const origin of [
      null,
      "https://evil.example",
      "https://shop.example.test.evil.example",
      "http://shop.example.test",
      "null",
    ]) {
      expect((await pub(s.key, body, origin)).status, String(origin)).toBe(403);
    }
  });

  it("answers CORS preflights only for registered origins", async () => {
    const s = await setup();
    const ok = await request(app)
      .options(`/public/v1/w/${s.key}/consents`)
      .set("Origin", SHOP)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");
    expect(ok.status).toBe(204);
    expect(ok.headers["access-control-allow-origin"]).toBe(SHOP);
    expect(ok.headers["access-control-allow-headers"]).toBe("Content-Type");
    const bad = await request(app)
      .options(`/public/v1/w/${s.key}/consents`)
      .set("Origin", "https://evil.example")
      .set("Access-Control-Request-Method", "POST");
    expect(bad.status).toBe(403);
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("validates input: essential purposes cannot be refused; unknown purposes, guessable ids and non-JSON are rejected", async () => {
    const s = await setup();
    expect(
      (await pub(s.key, { subjectRef: visitorId(), decisions: [{ purpose: "necessary", action: "deny" }] })).status,
    ).toBe(400);
    expect(
      (await pub(s.key, { subjectRef: visitorId(), decisions: [{ purpose: "no_such_purpose", action: "grant" }] }))
        .status,
    ).toBe(400);
    expect(
      (await pub(s.key, { subjectRef: "user-1", decisions: [{ purpose: "analytics", action: "grant" }] })).status,
    ).toBe(400);
    expect(
      (
        await pub(s.key, {
          subjectRef: visitorId(),
          decisions: [
            { purpose: "analytics", action: "grant" },
            { purpose: "analytics", action: "deny" },
          ],
        })
      ).status,
    ).toBe(400);
    expect((await pub(s.key, { subjectRef: visitorId(), decisions: [], extra: 1 })).status).toBe(400);
    const form = await request(app)
      .post(`/public/v1/w/${s.key}/consents`)
      .set("Origin", SHOP)
      .set("Content-Type", "text/plain")
      .send("x");
    expect(form.status).toBe(415);
  });

  it("is rate limited per website key and client", async () => {
    const s = await setup();
    const codes: number[] = [];
    for (let i = 0; i < 31; i++)
      codes.push(
        (await pub(s.key, { subjectRef: visitorId(), decisions: [{ purpose: "analytics", action: "grant" }] })).status,
      );
    expect(codes.slice(0, 30).every((c) => c === 201)).toBe(true);
    expect(codes[30]).toBe(429);
  });

  it("a browser can never write consent into the server-side 'user' namespace", async () => {
    const s = await setup();
    const ref = "customer-0000000042";
    await pub(s.key, { subjectRef: ref, decisions: [{ purpose: "marketing", action: "grant" }] }).expect(201);
    expect((await lookup(s, ref, "user")).body).toEqual({ found: false });
    expect((await lookup(s, ref, "visitor")).body.found).toBe(true);
  });
});

describe("recording, history, withdrawal and versions (admin)", () => {
  it("keeps current state and a full history; withdrawal is recorded, queued for delivery, and reflected in a new receipt", async () => {
    const s = await setup();
    const rec = (decisions: object[]) =>
      request(app)
        .post(`/api/v1/organizations/${s.orgId}/consents`)
        .set(H(s.admin.token))
        .send({ websiteId: s.websiteId, subjectRef: "crm-1001", decisions });
    await rec([
      { purpose: "analytics", action: "grant" },
      { purpose: "marketing", action: "grant" },
    ]).expect(201);
    const w = await request(app)
      .post(`/api/v1/organizations/${s.orgId}/consents/withdraw`)
      .set(H(s.admin.token))
      .send({ websiteId: s.websiteId, subjectRef: "crm-1001", purposes: ["marketing"] })
      .expect(201);
    const l = (await lookup(s, "crm-1001")).body;
    expect(
      Object.fromEntries(l.consents.map((c: { purpose: string; status: string }) => [c.purpose, c.status])),
    ).toEqual({ analytics: "granted", marketing: "withdrawn" });
    expect(l.history.map((h: { action: string; purpose: string }) => `${h.action}:${h.purpose}`)).toEqual([
      "withdraw:marketing",
      "grant:marketing",
      "grant:analytics",
    ]);
    expect(l.history[2].method).toBe("api");
    const jwks = (await request(app).get("/public/v1/receipt-keys")).body;
    const receipt = await verifyReceipt(w.body.receipt, jwks);
    expect(receipt.consents.find((c) => c.purpose === "marketing")!.status).toBe("withdrawn");
    const outbox = await withTenant(db, { organizationId: s.orgId, userId: null }, (tx) =>
      tx.outboxEvent.findMany({ where: { organizationId: s.orgId, type: "consent.withdrawn" } }),
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.payload).toMatchObject({ purpose: "marketing", websiteId: s.websiteId });
    expect(JSON.stringify(outbox[0]!.payload)).not.toContain("crm-1001"); // pseudonymous subject id only
  });

  it("'withdraw everything' withdraws exactly what is granted; with nothing granted it says so", async () => {
    const s = await setup();
    await request(app)
      .post(`/api/v1/organizations/${s.orgId}/consents`)
      .set(H(s.admin.token))
      .send({
        websiteId: s.websiteId,
        subjectRef: "crm-2",
        decisions: [
          { purpose: "analytics", action: "grant" },
          { purpose: "marketing", action: "deny" },
        ],
      })
      .expect(201);
    const w = await request(app)
      .post(`/api/v1/organizations/${s.orgId}/consents/withdraw`)
      .set(H(s.admin.token))
      .send({ websiteId: s.websiteId, subjectRef: "crm-2" })
      .expect(201);
    expect(w.body.recorded.map((r: { purpose: string }) => r.purpose)).toEqual(["analytics"]);
    await request(app)
      .post(`/api/v1/organizations/${s.orgId}/consents/withdraw`)
      .set(H(s.admin.token))
      .send({ websiteId: s.websiteId, subjectRef: "crm-2" })
      .expect(409);
  });

  it("new wording is a new version; earlier events stay tied to the text people actually saw", async () => {
    const s = await setup();
    const v = visitorId();
    await pub(s.key, { subjectRef: v, decisions: [{ purpose: "analytics", action: "grant" }] }).expect(201);
    await request(app)
      .post(`/api/v1/organizations/${s.orgId}/consent-purposes/analytics/versions`)
      .set(H(s.admin.token))
      .send({ text: "We use analytics cookies to run the shop." })
      .expect(409); // identical
    await request(app)
      .post(`/api/v1/organizations/${s.orgId}/consent-purposes/analytics/versions`)
      .set(H(s.admin.token))
      .send({ text: "We measure visits with first-party analytics, kept for 13 months." })
      .expect(201);
    await pub(s.key, { subjectRef: v, decisions: [{ purpose: "analytics", action: "grant" }] }).expect(201);
    const l = (await lookup(s, v, "visitor")).body;
    expect(l.history.map((h: { version: number }) => h.version)).toEqual([2, 1]);
    expect(l.consents[0].version).toBe(2);
    const versions = (
      await request(app)
        .get(`/api/v1/organizations/${s.orgId}/consent-purposes/analytics/versions`)
        .set(H(s.admin.token))
    ).body.data;
    expect(versions.map((x: { version: number }) => x.version)).toEqual([2, 1]);
  });

  it("consent expires after the purpose's period and shows as expired", async () => {
    const s = await setup({ expiresAfterDays: 1 });
    const v = visitorId();
    await pub(s.key, { subjectRef: v, decisions: [{ purpose: "analytics", action: "grant" }] }).expect(201);
    expect((await lookup(s, v, "visitor")).body.consents[0].status).toBe("granted");
    await withTenant(db, { organizationId: s.orgId, userId: null }, (tx) =>
      tx.consentRecord.updateMany({
        where: { organizationId: s.orgId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      }),
    );
    expect((await lookup(s, v, "visitor")).body.consents[0].status).toBe("expired");
    const a = (
      await request(app).get(`/api/v1/organizations/${s.orgId}/consent-analytics`).set(H(s.admin.token)).expect(200)
    ).body;
    expect(a.current).toMatchObject({ granted: 0, expired: 1 });
  });

  it("purpose keys are immutable and admin changes to websites and purposes are audited", async () => {
    const s = await setup();
    await request(app)
      .patch(`/api/v1/organizations/${s.orgId}/consent-purposes/marketing`)
      .set(H(s.admin.token))
      .send({ key: "ads" })
      .expect(400);
    await request(app)
      .patch(`/api/v1/organizations/${s.orgId}/consent-purposes/marketing`)
      .set(H(s.admin.token))
      .send({ status: "archived" })
      .expect(204);
    const actions = (
      await request(app).get(`/api/v1/organizations/${s.orgId}/audit-logs?limit=50`).set(H(s.admin.token))
    ).body.data.map((r: { action: string }) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining(["website.created", "consent_purpose.created", "consent_purpose.updated"]),
    );
    expect(
      (await request(app).get(`/public/v1/w/${s.key}/config`)).body.purposes.map((p: { key: string }) => p.key),
    ).not.toContain("marketing");
  });

  it("analytics count decisions per action and current state per purpose", async () => {
    const s = await setup();
    for (let i = 0; i < 3; i++)
      await pub(s.key, {
        subjectRef: visitorId(),
        decisions: [{ purpose: "analytics", action: i < 2 ? "grant" : "deny" }],
      }).expect(201);
    const a = (
      await request(app)
        .get(`/api/v1/organizations/${s.orgId}/consent-analytics?websiteId=${s.websiteId}`)
        .set(H(s.admin.token))
        .expect(200)
    ).body;
    expect(a.events).toEqual({ grant: 2, deny: 1, withdraw: 0 });
    expect(a.byPurpose.find((p: { purpose: string }) => p.purpose === "analytics")).toMatchObject({
      granted: 2,
      denied: 1,
    });
    expect(a.daily.reduce((n: number, d: { count: number }) => n + d.count, 0)).toBe(3);
  });
});

describe("evidence integrity", () => {
  it("25 concurrent submissions produce a gapless, valid chain", async () => {
    const s = await setup();
    const statuses = await Promise.all(
      Array.from({ length: 25 }, () =>
        pub(s.key, { subjectRef: visitorId(), decisions: [{ purpose: "analytics", action: "grant" }] }).then(
          (r) => r.status,
        ),
      ),
    );
    expect(statuses.every((c) => c === 201)).toBe(true);
    const v = (
      await request(app)
        .get(`/api/v1/organizations/${s.orgId}/websites/${s.websiteId}/consent-chain/verify`)
        .set(H(s.admin.token))
        .expect(200)
    ).body;
    expect(v).toEqual({ valid: true, checked: 25, headSeq: "25" });
  });

  it("the app cannot edit consent evidence or texts; a superuser rewrite is detected and located", async () => {
    const s = await setup();
    for (const action of ["grant", "withdraw", "grant"])
      await request(app)
        .post(`/api/v1/organizations/${s.orgId}/consents`)
        .set(H(s.admin.token))
        .send({ websiteId: s.websiteId, subjectRef: "crm-9", decisions: [{ purpose: "marketing", action }] })
        .expect(201);
    await expect(
      withTenant(
        db,
        { organizationId: s.orgId, userId: null },
        (tx) => tx.$executeRaw`UPDATE consent_events SET action = 'grant'`,
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      withTenant(
        db,
        { organizationId: s.orgId, userId: null },
        (tx) => tx.$executeRaw`UPDATE consent_versions SET text = 'changed'`,
      ),
    ).rejects.toThrow(/permission denied/);
    const su = new pg.Client({ connectionString: requireEnv("DATABASE_SUPERUSER_URL") });
    await su.connect();
    try {
      await su.query("SET session_replication_role = replica");
      await su.query("UPDATE consent_events SET action = 'grant' WHERE website_id = $1 AND seq = 2", [s.websiteId]); // hide the withdrawal
    } finally {
      await su.end();
    }
    const v = (
      await request(app)
        .get(`/api/v1/organizations/${s.orgId}/websites/${s.websiteId}/consent-chain/verify`)
        .set(H(s.admin.token))
    ).body;
    expect(v).toMatchObject({ valid: false, brokenAtSeq: "2", reason: "hash_mismatch" });
  });

  it("raw identifiers are never stored or logged", async () => {
    const s = await setup();
    const marker = `crm-${unique("pii")}`;
    await request(app)
      .post(`/api/v1/organizations/${s.orgId}/consents`)
      .set(H(s.admin.token))
      .send({ websiteId: s.websiteId, subjectRef: marker, decisions: [{ purpose: "analytics", action: "grant" }] })
      .expect(201);
    const su = new pg.Client({ connectionString: requireEnv("DATABASE_SUPERUSER_URL") });
    await su.connect();
    const { rows } = await su.query(
      `SELECT (SELECT count(*) FROM data_subjects WHERE encode(subject_ref_hmac, 'escape') LIKE $1) +
              (SELECT count(*) FROM consent_events WHERE row_to_json(consent_events)::text LIKE $1) +
              (SELECT count(*) FROM audit_logs WHERE row_to_json(audit_logs)::text LIKE $1) +
              (SELECT count(*) FROM outbox_events WHERE payload::text LIKE $1) AS n`,
      [`%${marker}%`],
    );
    await su.end();
    expect(Number(rows[0].n)).toBe(0);
    expect(logs.raw()).not.toContain(marker);
  });
});

describe("access control", () => {
  it("non-members get 404 on every consent route; viewers can read but not record", async () => {
    const s = await setup();
    const outsider = await user();
    const o = `/api/v1/organizations/${s.orgId}`;
    const routes: [string, string, object?][] = [
      ["get", `${o}/websites`],
      ["post", `${o}/websites`, { name: "X", origins: [SHOP] }],
      ["patch", `${o}/websites/${s.websiteId}`, { name: "Pwned" }],
      ["post", `${o}/websites/${s.websiteId}/rotate-key`],
      ["get", `${o}/websites/${s.websiteId}/consent-chain/verify`],
      ["get", `${o}/consent-purposes`],
      [
        "post",
        `${o}/consent-purposes`,
        { key: "x_x", name: "X", description: "X", legalBasis: "consent", text: "Long enough text." },
      ],
      ["patch", `${o}/consent-purposes/analytics`, { name: "Pwned" }],
      ["get", `${o}/consent-purposes/analytics/versions`],
      ["post", `${o}/consent-purposes/analytics/versions`, { text: "Different text here." }],
      [
        "post",
        `${o}/consents`,
        { websiteId: s.websiteId, subjectRef: "x", decisions: [{ purpose: "analytics", action: "grant" }] },
      ],
      ["post", `${o}/consents/lookup`, { subjectRef: "x" }],
      ["post", `${o}/consents/withdraw`, { websiteId: s.websiteId, subjectRef: "x" }],
      ["post", `${o}/consents/receipt`, { subjectRef: "x" }],
      ["get", `${o}/consent-analytics`],
    ];
    for (const [method, path, body] of routes) {
      const req = (request(app) as unknown as Record<string, (p: string) => request.Test>)[method]!(path).set(
        H(outsider.token),
      );
      expect((body ? await req.send(body) : await req).status, `${method} ${path}`).toBe(404);
    }
    // viewer
    const viewer = await user();
    await request(app)
      .post(`${o}/invitations`)
      .set(H(s.admin.token))
      .send({ email: viewer.address, roleKey: "viewer" })
      .expect(201);
    await settle();
    const tok = new URL(
      (email.lastTo(viewer.address, "organization_invitation")!.data as { link: string }).link,
    ).hash.slice(7);
    await request(app).post("/api/v1/invitations/accept").set(H(viewer.token)).send({ token: tok }).expect(200);
    await request(app).get(`${o}/consent-purposes`).set(H(viewer.token)).expect(200);
    await request(app).post(`${o}/consents/lookup`).set(H(viewer.token)).send({ subjectRef: "x" }).expect(200);
    await request(app)
      .post(`${o}/consents`)
      .set(H(viewer.token))
      .send({ websiteId: s.websiteId, subjectRef: "x", decisions: [{ purpose: "analytics", action: "grant" }] })
      .expect(403);
    await request(app)
      .post(`${o}/websites`)
      .set(H(viewer.token))
      .send({ name: "X", origins: [SHOP] })
      .expect(403);
  });

  it("an organization's website key cannot record consent into another organization", async () => {
    const a = await setup();
    const b = await setup();
    const v = visitorId();
    await pub(a.key, { subjectRef: v, decisions: [{ purpose: "analytics", action: "grant" }] }).expect(201);
    expect((await lookup(b, v, "visitor")).body).toEqual({ found: false });
    expect(
      (await request(app).get(`/api/v1/organizations/${b.orgId}/consent-analytics`).set(H(b.admin.token))).body.events
        .grant,
    ).toBe(0);
  });
});
