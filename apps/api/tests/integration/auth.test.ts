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
import { baseEnv, captureLogs, TEST_ORIGIN } from "../helpers/app.js";
import { requireEnv } from "../helpers/env.js";
import { unique } from "../helpers/fixtures.js";

const PASSWORD = "tangerine-bicycle-77"; // gitleaks:allow -- test fixture, not a credential
const NEW_PASSWORD = "marmalade-skyline-42"; // gitleaks:allow -- test fixture, not a credential

let db: Db;
let redis: Redis;
const toClose: (() => Promise<unknown>)[] = [];

beforeAll(() => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 5 });
  redis = new Redis(requireEnv("REDIS_URL"));
});
afterAll(async () => {
  await Promise.allSettled(toClose.map((f) => f()));
  await db.$disconnect();
  await redis.quit();
});

function makeAuthApp(env: Record<string, string> = {}) {
  const logs = captureLogs();
  const config = loadConfig({
    ...baseEnv,
    DATABASE_URL: requireEnv("DATABASE_URL"),
    REDIS_URL: requireEnv("REDIS_URL"),
    RATE_LIMIT_PREFIX: `t:${unique("rl").toLowerCase()}`,
    ...env,
  });
  const logger = createLogger({ level: "info", destination: logs.stream });
  const email = new CapturingEmailSender();
  const api = buildApi({ config, logger, db, redis, email });
  const app = createApp({ config, logger, healthChecks: [], apiRouter: api.router });
  return { app, email, logs };
}

const tokenFrom = (link: string) => new URL(link).hash.replace("#token=", "");
const settle = () => new Promise((r) => setTimeout(r, 30)); // emails are delivered asynchronously

function refreshCookie(res: request.Response): string | undefined {
  const raw = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith("__Host-cos_rt="));
  if (!raw) return undefined;
  const value = raw.split(";")[0]!.split("=")[1]!;
  return value === "" ? undefined : value;
}
const cookieHeader = (rt: string) => `__Host-cos_rt=${rt}`;
const csrf = { Origin: TEST_ORIGIN, "X-CSRF-Intent": "1" };

/** Register + verify + login. */
async function signUp(app: Express, email: CapturingEmailSender, password = PASSWORD) {
  const address = `${unique("person")}@test.consentos.invalid`;
  await request(app)
    .post("/api/v1/auth/register")
    .send({ email: address, password, displayName: "Test Person" })
    .expect(202);
  await settle();
  const verify = email.lastTo(address, "verify_email");
  await request(app)
    .post("/api/v1/auth/verify-email")
    .send({ token: tokenFrom((verify!.data as { link: string }).link) })
    .expect(204);
  const login = await request(app).post("/api/v1/auth/login").send({ email: address, password }).expect(200);
  return {
    address,
    accessToken: login.body.accessToken as string,
    refresh: refreshCookie(login)!,
    userId: login.body.user.id as string,
  };
}

describe("registration & email verification", () => {
  it("registers, emails a fragment-based verification link, and blocks login until verified", async () => {
    const { app, email } = makeAuthApp();
    const address = `${unique("new")}@test.consentos.invalid`;
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: address, password: PASSWORD, displayName: "New" });
    expect(res.status).toBe(202);
    await settle();
    const link = (email.lastTo(address, "verify_email")!.data as { link: string }).link;
    expect(link).toMatch(/^http:\/\/localhost:5173\/verify-email#token=[A-Za-z0-9_-]{43}$/); // fragment: never sent to servers

    const early = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD });
    expect(early.status).toBe(403);
    expect(early.body.code).toBe("email_not_verified");

    await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: tokenFrom(link) })
      .expect(204);
    await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(200);
  });

  it("verification links are single-use", async () => {
    const { app, email } = makeAuthApp();
    const address = `${unique("once")}@test.consentos.invalid`;
    await request(app).post("/api/v1/auth/register").send({ email: address, password: PASSWORD, displayName: "Once" });
    await settle();
    const token = tokenFrom((email.lastTo(address, "verify_email")!.data as { link: string }).link);
    await request(app).post("/api/v1/auth/verify-email").send({ token }).expect(204);
    const again = await request(app).post("/api/v1/auth/verify-email").send({ token });
    expect(again.status).toBe(400);
    expect(again.body.detail).toBe("This link is invalid or has expired.");
  });

  it("concurrent redemptions of one token: exactly one succeeds", async () => {
    const { app, email } = makeAuthApp();
    const address = `${unique("race")}@test.consentos.invalid`;
    await request(app).post("/api/v1/auth/register").send({ email: address, password: PASSWORD, displayName: "Race" });
    await settle();
    const token = tokenFrom((email.lastTo(address, "verify_email")!.data as { link: string }).link);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post("/api/v1/auth/verify-email").send({ token })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([204, 400, 400, 400, 400]);
  });

  it("expired verification links are rejected", async () => {
    const { app, email } = makeAuthApp();
    const address = `${unique("exp")}@test.consentos.invalid`;
    await request(app).post("/api/v1/auth/register").send({ email: address, password: PASSWORD, displayName: "Exp" });
    await settle();
    const token = tokenFrom((email.lastTo(address, "verify_email")!.data as { link: string }).link);
    await db.authToken.updateMany({
      where: { user: { email: address } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await request(app).post("/api/v1/auth/verify-email").send({ token }).expect(400);
  });

  it("does not reveal existing accounts: same response, and the real owner is notified instead", async () => {
    const { app, email } = makeAuthApp();
    const { address } = await signUp(app, email);
    const before = await db.user.count({ where: { email: address } });
    const dup = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: address.toUpperCase(), password: NEW_PASSWORD, displayName: "Impostor" });
    const fresh = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: `${unique("x")}@test.consentos.invalid`, password: NEW_PASSWORD, displayName: "X" });
    expect(dup.status).toBe(fresh.status);
    expect(dup.body).toEqual(fresh.body);
    await settle();
    expect(email.lastTo(address, "account_exists")).toBeDefined();
    expect(await db.user.count({ where: { email: address } })).toBe(before);
  });

  it("rejects invalid input and mass-assignment attempts", async () => {
    const { app } = makeAuthApp();
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "bad", password: "short", displayName: "" });
    expect(res.status).toBe(400);
    expect(res.body.errors.map((e: { path: string }) => e.path).sort()).toEqual([
      "body.displayName",
      "body.email",
      "body.password",
    ]);
    const escalate = await request(app)
      .post("/api/v1/auth/register")
      .send({
        email: `${unique("esc")}@test.consentos.invalid`,
        password: PASSWORD,
        displayName: "E",
        platformRole: "super_admin",
      });
    expect(escalate.status).toBe(400);
  });

  it("stores only an Argon2id hash", async () => {
    const { app, email } = makeAuthApp();
    const { address } = await signUp(app, email);
    const u = await db.user.findUniqueOrThrow({ where: { email: address } });
    expect(u.passwordHash).toMatch(/^\$argon2id\$/);
    expect(u.passwordHash).not.toContain(PASSWORD);
  });
});

describe("login", () => {
  it("returns a short-lived access token and a hardened refresh cookie", async () => {
    const { app, email } = makeAuthApp();
    const { address } = await signUp(app, email);
    const res = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD });
    expect(res.body).toMatchObject({ tokenType: "Bearer", expiresIn: 900, user: { email: address } });
    const raw = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith("__Host-cos_rt="))!;
    expect(raw).toMatch(/; Path=\//);
    expect(raw).toMatch(/; HttpOnly/);
    expect(raw).toMatch(/; Secure/);
    expect(raw).toMatch(/; SameSite=Strict/);
    expect(raw).not.toMatch(/Domain=/i);
    expect(JSON.stringify(res.body)).not.toContain(refreshCookie(res)!); // refresh token never in the body
  });

  it("wrong password and unknown email are indistinguishable", async () => {
    const { app, email } = makeAuthApp();
    const { address } = await signUp(app, email);
    const wrong = await request(app).post("/api/v1/auth/login").send({ email: address, password: "not-the-password" });
    const unknown = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: `${unique("ghost")}@test.consentos.invalid`, password: "not-the-password" });
    expect(wrong.status).toBe(401);
    const strip = (b: Record<string, unknown>) => ({ ...b, instance: undefined });
    expect(strip(wrong.body)).toEqual(strip(unknown.body));
  });

  it("progressive lockout: after the threshold even the correct password gets the generic error", async () => {
    const { app, email } = makeAuthApp({ LOCKOUT_THRESHOLD: "3", TRUST_PROXY_HOPS: "1" });
    // The person signs up and signs in from their own network (the test client's address).
    const { address, userId } = await signUp(app, email);
    // Someone else, on another network, guesses the password.
    const elsewhere = { "X-Forwarded-For": "203.0.113.7" };
    for (let i = 0; i < 3; i++)
      await request(app).post("/api/v1/auth/login").set(elsewhere).send({ email: address, password: "nope-nope-nope" }).expect(401);
    const locked = await request(app).post("/api/v1/auth/login").set(elsewhere).send({ email: address, password: PASSWORD });
    expect(locked.status).toBe(401);
    expect(locked.body.detail).toBe("Invalid email or password.");
    await settle();
    expect(email.lastTo(address, "security_alert")).toBeDefined();
    // Platform-level security events: invisible to the app role, readable by the platform reader role only.
    expect(await db.securityEvent.count({ where: { userId, type: "account_locked" } })).toBe(0);
    const reader = new pg.Client({ connectionString: requireEnv("DATABASE_PLATFORM_READER_URL") });
    await reader.connect();
    const { rows } = await reader.query(
      "SELECT count(*)::int AS n FROM security_events WHERE user_id = $1 AND type = 'account_locked'",
      [userId],
    );
    await reader.end();
    expect(rows[0].n).toBe(1);
    const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(u.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    // ...after the lock expires, the correct password works and the counter resets
    await db.user.update({ where: { id: userId }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).failedLoginCount).toBe(0);
  });

  it("lockout does not keep the real user out: the correct password works from a network they have signed in from", async () => {
    const { app, email } = makeAuthApp({ LOCKOUT_THRESHOLD: "3", TRUST_PROXY_HOPS: "1" });
    const { address } = await signUp(app, email);
    const elsewhere = { "X-Forwarded-For": "203.0.113.9" };
    for (let i = 0; i < 3; i++)
      await request(app).post("/api/v1/auth/login").set(elsewhere).send({ email: address, password: "nope-nope-nope" }).expect(401);
    await request(app).post("/api/v1/auth/login").set(elsewhere).send({ email: address, password: PASSWORD }).expect(401);
    await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(200);
  });

  it("rate limits per email with Retry-After", async () => {
    const { app, email } = makeAuthApp({ LOGIN_MAX_ATTEMPTS_PER_EMAIL: "2", LOCKOUT_THRESHOLD: "10" });
    const { address } = await signUp(app, email); // the successful login reset the counter
    await request(app).post("/api/v1/auth/login").send({ email: address, password: "x-wrong-1" }).expect(401);
    await request(app).post("/api/v1/auth/login").send({ email: address, password: "x-wrong-2" }).expect(401);
    const limited = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("suspended accounts cannot log in or refresh", async () => {
    const { app, email } = makeAuthApp();
    const { address, refresh, userId } = await signUp(app, email);
    await db.user.update({ where: { id: userId }, data: { status: "suspended" } });
    const res = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("account_unavailable");
    await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(refresh)).expect(401);
  });

  it("accounts with MFA enabled get a challenge instead of a session: no cookie, no access token", async () => {
    const { app, email } = makeAuthApp();
    const { address, userId } = await signUp(app, email);
    await db.user.update({ where: { id: userId }, data: { mfaEnabledAt: new Date() } });
    const res = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mfaRequired: true, expiresIn: 300 });
    expect(res.body.challengeToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.body).not.toHaveProperty("accessToken");
    expect(refreshCookie(res)).toBeUndefined();
  });
});

describe("authenticated requests", () => {
  it("/me works with a valid token and rejects missing, malformed and tampered tokens", async () => {
    const { app, email } = makeAuthApp();
    const { accessToken, address } = await signUp(app, email);
    const me = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${accessToken}`).expect(200);
    expect(me.body.email).toBe(address);
    expect(me.body).not.toHaveProperty("passwordHash");
    await request(app).get("/api/v1/auth/me").expect(401);
    await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer abc").expect(401);
    await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${accessToken.slice(0, -2)}xx`)
      .expect(401);
  });
});

describe("refresh token rotation", () => {
  it("rotates on every refresh and the new token works", async () => {
    const { app, email } = makeAuthApp();
    const { refresh } = await signUp(app, email);
    const r1 = await request(app)
      .post("/api/v1/auth/refresh")
      .set(csrf)
      .set("Cookie", cookieHeader(refresh))
      .expect(200);
    const next = refreshCookie(r1)!;
    expect(next).toBeDefined();
    expect(next).not.toBe(refresh);
    await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${r1.body.accessToken}`).expect(200);
    await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(next)).expect(200);
  });

  it("REUSE of a rotated token (after grace) revokes the whole family and session, and alerts the user", async () => {
    const { app, email } = makeAuthApp({ REFRESH_REUSE_GRACE_SECONDS: "0" });
    const { refresh, accessToken, address, userId } = await signUp(app, email);
    const r1 = await request(app)
      .post("/api/v1/auth/refresh")
      .set(csrf)
      .set("Cookie", cookieHeader(refresh))
      .expect(200);
    const legit = refreshCookie(r1)!;
    await new Promise((r) => setTimeout(r, 20));
    // attacker replays the stolen, already-rotated token
    await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(refresh)).expect(401);
    // the legitimate successor is now dead too, and so is the access token's session
    await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(legit)).expect(401);
    await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${accessToken}`).expect(401);
    await settle();
    expect((email.lastTo(address, "security_alert")!.data as { reason: string }).reason).toBe("refresh_token_reuse");
    const s = await db.session.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } });
    expect(s.revokedReason).toBe("refresh_token_reuse");
  });

  it("concurrent refreshes with the same token inside the grace window all succeed; exactly one rotates", async () => {
    const { app, email } = makeAuthApp({ REFRESH_REUSE_GRACE_SECONDS: "10" });
    const { refresh } = await signUp(app, email);
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(refresh)),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const minted = results.map(refreshCookie).filter(Boolean);
    expect(minted).toHaveLength(1);
    await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(minted[0]!)).expect(200); // family intact
  });

  it("refresh is CSRF-protected", async () => {
    const { app, email } = makeAuthApp();
    const { refresh } = await signUp(app, email);
    await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookieHeader(refresh))
      .set("Origin", TEST_ORIGIN)
      .expect(403);
    await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookieHeader(refresh))
      .set({ ...csrf, Origin: "https://evil.example" })
      .expect(403);
  });

  it("expired refresh tokens are rejected and the cookie is cleared", async () => {
    const { app, email } = makeAuthApp();
    const { refresh, userId } = await signUp(app, email);
    await db.refreshToken.updateMany({
      where: { session: { userId } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(refresh));
    expect(res.status).toBe(401);
    expect(([] as string[]).concat(res.headers["set-cookie"] ?? []).some((c) => c.startsWith("__Host-cos_rt=;"))).toBe(
      true,
    );
  });
});

describe("logout & sessions", () => {
  it("logout revokes the session immediately: access token and refresh token both stop working", async () => {
    const { app, email } = makeAuthApp();
    const { refresh, accessToken } = await signUp(app, email);
    await request(app).post("/api/v1/auth/logout").set(csrf).set("Cookie", cookieHeader(refresh)).expect(204);
    await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${accessToken}`).expect(401);
    await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(refresh)).expect(401);
    await request(app).post("/api/v1/auth/logout").set(csrf).set("Cookie", cookieHeader(refresh)).expect(204); // idempotent
  });

  it("lists own sessions and revokes one; another user's session id is indistinguishable from a missing one", async () => {
    const { app, email } = makeAuthApp();
    const alice = await signUp(app, email);
    const second = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: alice.address, password: PASSWORD })
      .expect(200);
    const bob = await signUp(app, email);
    const list = await request(app)
      .get("/api/v1/auth/sessions")
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .expect(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    const other = list.body.data.find((s: { current: boolean }) => !s.current);
    const bobSessions = await request(app)
      .get("/api/v1/auth/sessions")
      .set("Authorization", `Bearer ${bob.accessToken}`);
    const bobSessionId = bobSessions.body.data[0].id;
    const idor = await request(app)
      .delete(`/api/v1/auth/sessions/${bobSessionId}`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(idor.status).toBe(404);
    await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${bob.accessToken}`).expect(200); // Bob unaffected
    await request(app)
      .delete(`/api/v1/auth/sessions/${other.id}`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .expect(204);
    await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${second.body.accessToken}`).expect(401);
  });

  it("login history shows only the caller's events with minimised client data", async () => {
    const { app, email } = makeAuthApp();
    const { address, accessToken } = await signUp(app, email);
    await request(app).post("/api/v1/auth/login").send({ email: address, password: "wrong-wrong-wrong" });
    const h = await request(app)
      .get("/api/v1/auth/login-history")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    expect(h.body.data.map((e: { result: string }) => e.result)).toEqual(["bad_credentials", "success"]);
    for (const e of h.body.data) expect(e.ipTruncated === null || /\.0$|::$/.test(e.ipTruncated)).toBe(true);
  });
});

describe("password reset", () => {
  it("unknown and known emails get identical responses; only the known one receives a link", async () => {
    const { app, email } = makeAuthApp();
    const { address } = await signUp(app, email);
    const ghost = `${unique("ghost")}@test.consentos.invalid`;
    const a = await request(app).post("/api/v1/auth/forgot-password").send({ email: address });
    const b = await request(app).post("/api/v1/auth/forgot-password").send({ email: ghost });
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(a.body).toEqual(b.body);
    await settle();
    expect(email.lastTo(address, "password_reset")).toBeDefined();
    expect(email.lastTo(ghost)).toBeUndefined();
  });

  it("reset changes the password, revokes every session, is single-use, and notifies the user", async () => {
    const { app, email } = makeAuthApp();
    const { address, accessToken, refresh } = await signUp(app, email);
    await request(app).post("/api/v1/auth/forgot-password").send({ email: address }).expect(202);
    await settle();
    const token = tokenFrom((email.lastTo(address, "password_reset")!.data as { link: string }).link);
    await request(app).post("/api/v1/auth/reset-password").send({ token, password: NEW_PASSWORD }).expect(204);
    await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${accessToken}`).expect(401);
    await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(refresh)).expect(401);
    await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(401);
    await request(app).post("/api/v1/auth/login").send({ email: address, password: NEW_PASSWORD }).expect(200);
    await request(app).post("/api/v1/auth/reset-password").send({ token, password: "another-long-pass-9" }).expect(400);
    await settle();
    expect(email.lastTo(address, "password_changed")).toBeDefined();
  });

  it("only the newest reset link works", async () => {
    const { app, email } = makeAuthApp();
    const { address } = await signUp(app, email);
    await request(app).post("/api/v1/auth/forgot-password").send({ email: address });
    await settle();
    const first = tokenFrom((email.lastTo(address, "password_reset")!.data as { link: string }).link);
    await request(app).post("/api/v1/auth/forgot-password").send({ email: address });
    await settle();
    await request(app).post("/api/v1/auth/reset-password").send({ token: first, password: NEW_PASSWORD }).expect(400);
  });

  it("a verification token cannot be used as a reset token (purpose binding)", async () => {
    const { app, email } = makeAuthApp();
    const address = `${unique("purpose")}@test.consentos.invalid`;
    await request(app).post("/api/v1/auth/register").send({ email: address, password: PASSWORD, displayName: "P" });
    await settle();
    const verifyToken = tokenFrom((email.lastTo(address, "verify_email")!.data as { link: string }).link);
    await request(app)
      .post("/api/v1/auth/reset-password")
      .send({ token: verifyToken, password: NEW_PASSWORD })
      .expect(400);
  });
});

describe("no secrets in logs", () => {
  it("a full auth journey never logs passwords, tokens or cookies", async () => {
    const { app, email, logs } = makeAuthApp();
    const { address, refresh, accessToken } = await signUp(app, email);
    await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(refresh));
    await request(app).post("/api/v1/auth/forgot-password").send({ email: address });
    await settle();
    const resetLink = (email.lastTo(address, "password_reset")!.data as { link: string }).link;
    const all = logs.raw();
    for (const secret of [PASSWORD, refresh, accessToken, tokenFrom(resetLink)]) expect(all).not.toContain(secret);
  });
});

describe("change password while signed in (ASVS V2.1.5)", () => {
  it("requires the current password, keeps this session, signs out all others, and notifies the user", async () => {
    const { app, email } = makeAuthApp();
    const { address, accessToken, refresh } = await signUp(app, email);
    const other = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: address, password: PASSWORD })
      .expect(200);
    await request(app)
      .post("/api/v1/auth/password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: "wrong-wrong-wrong", newPassword: NEW_PASSWORD })
      .expect(401);
    await request(app)
      .post("/api/v1/auth/password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: PASSWORD })
      .expect(400);
    await request(app)
      .post("/api/v1/auth/password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: "short" })
      .expect(400);
    await request(app)
      .post("/api/v1/auth/password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
      .expect(204);
    await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${accessToken}`).expect(200); // this session survives
    await request(app).post("/api/v1/auth/refresh").set(csrf).set("Cookie", cookieHeader(refresh)).expect(200);
    await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${other.body.accessToken}`).expect(401); // others are signed out
    await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(401);
    await request(app).post("/api/v1/auth/login").send({ email: address, password: NEW_PASSWORD }).expect(200);
    await settle();
    expect(email.lastTo(address, "password_changed")).toBeDefined();
  });

  it("requires authentication", async () => {
    const { app } = makeAuthApp();
    await request(app)
      .post("/api/v1/auth/password")
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
      .expect(401);
  });
});
