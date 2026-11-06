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
import { base32Decode, totp } from "../../src/modules/auth/totp.js";
import { baseEnv, captureLogs, TEST_ORIGIN } from "../helpers/app.js";
import { requireEnv } from "../helpers/env.js";
import { unique } from "../helpers/fixtures.js";

const PASSWORD = "tangerine-bicycle-77"; // gitleaks:allow -- test fixture, not a credential

let db: Db;
let redis: Redis;
beforeAll(() => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 5 });
  redis = new Redis(requireEnv("REDIS_URL"));
});
afterAll(async () => {
  await db.$disconnect();
  await redis.quit();
});

function makeApp(now?: () => Date) {
  const logs = captureLogs();
  const config = loadConfig({
    ...baseEnv,
    DATABASE_URL: requireEnv("DATABASE_URL"),
    REDIS_URL: requireEnv("REDIS_URL"),
    RATE_LIMIT_PREFIX: `t:${unique("m").toLowerCase()}`,
  });
  const logger = createLogger({ level: "info", destination: logs.stream });
  const email = new CapturingEmailSender();
  const api = buildApi({ config, logger, db, redis, email, ...(now ? { now } : {}) });
  return { app: createApp({ config, logger, healthChecks: [], apiRouter: api.router }), email, logs };
}

const settle = () => new Promise((r) => setTimeout(r, 30));
const tokenFrom = (link: string) => new URL(link).hash.replace("#token=", "");
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const hasRefreshCookie = (res: request.Response) =>
  ([] as string[]).concat(res.headers["set-cookie"] ?? []).some((c) => /^__Host-cos_rt=[A-Za-z0-9_-]{43};/.test(c));

async function signUp(app: Express, email: CapturingEmailSender) {
  const address = `${unique("mfa")}@test.consentos.invalid`;
  await request(app)
    .post("/api/v1/auth/register")
    .send({ email: address, password: PASSWORD, displayName: "MFA User" })
    .expect(202);
  await settle();
  const link = (email.lastTo(address, "verify_email")!.data as { link: string }).link;
  await request(app)
    .post("/api/v1/auth/verify-email")
    .send({ token: tokenFrom(link) })
    .expect(204);
  const login = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(200);
  return { address, accessToken: login.body.accessToken as string, userId: login.body.user.id as string };
}

/** Enrols MFA. Returns the raw secret (what the authenticator app stores) and the recovery codes. */
async function enrol(app: Express, accessToken: string) {
  const setup = await request(app)
    .post("/api/v1/auth/mfa/setup")
    .set(bearer(accessToken))
    .send({ password: PASSWORD })
    .expect(200);
  const secret = base32Decode(setup.body.secret);
  const confirm = await request(app)
    .post("/api/v1/auth/mfa/setup/confirm")
    .set(bearer(accessToken))
    .send({ code: totp(secret, Date.now()) })
    .expect(200);
  return { secret, recoveryCodes: confirm.body.recoveryCodes as string[], setup: setup.body };
}

async function challenge(app: Express, address: string): Promise<string> {
  const r = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(200);
  expect(r.body.mfaRequired).toBe(true);
  return r.body.challengeToken;
}

/** A code for a fresh time step, so the replay guard does not reject it. */
const nextStepCode = (secret: Buffer) => totp(secret, Date.now() + 30_000);

describe("enrolment", () => {
  it("requires the password, returns a valid otpauth URI, and stores the secret only encrypted", async () => {
    const { app, email } = makeApp();
    const { accessToken, address, userId } = await signUp(app, email);
    await request(app)
      .post("/api/v1/auth/mfa/setup")
      .set(bearer(accessToken))
      .send({ password: "wrong-password!" })
      .expect(401);
    const setup = await request(app)
      .post("/api/v1/auth/mfa/setup")
      .set(bearer(accessToken))
      .send({ password: PASSWORD })
      .expect(200);
    expect(setup.body.otpauthUri).toMatch(
      new RegExp(
        `^otpauth://totp/ConsentOS:${encodeURIComponent(address)}\\?secret=${setup.body.secret}&issuer=ConsentOS`,
      ),
    );
    expect(setup.headers["cache-control"]).toBe("no-store");
    const row = await db.user.findUniqueOrThrow({ where: { id: userId } });
    const raw = base32Decode(setup.body.secret);
    expect(row.mfaSecretEnc).not.toBeNull();
    expect(Buffer.from(row.mfaSecretEnc!).includes(raw)).toBe(false);
    expect(Buffer.from(row.mfaSecretEnc!).toString("latin1")).not.toContain(setup.body.secret);
    expect(row.mfaEnabledAt).toBeNull(); // pending until confirmed
  });

  it("a pending (unconfirmed) secret does not change sign-in", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    await request(app).post("/api/v1/auth/mfa/setup").set(bearer(accessToken)).send({ password: PASSWORD }).expect(200);
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: address, password: PASSWORD })
      .expect(200);
    expect(login.body.accessToken).toBeDefined();
  });

  it("confirmation rejects a wrong code, then activates and returns 10 recovery codes exactly once", async () => {
    const { app, email } = makeApp();
    const { accessToken, address, userId } = await signUp(app, email);
    const setup = await request(app)
      .post("/api/v1/auth/mfa/setup")
      .set(bearer(accessToken))
      .send({ password: PASSWORD });
    const secret = base32Decode(setup.body.secret);
    const wrong = String((Number(totp(secret, Date.now())) + 1) % 1_000_000).padStart(6, "0");
    await request(app)
      .post("/api/v1/auth/mfa/setup/confirm")
      .set(bearer(accessToken))
      .send({ code: wrong })
      .expect(401);
    const ok = await request(app)
      .post("/api/v1/auth/mfa/setup/confirm")
      .set(bearer(accessToken))
      .send({ code: totp(secret, Date.now()) })
      .expect(200);
    expect(ok.body.recoveryCodes).toHaveLength(10);
    expect(new Set(ok.body.recoveryCodes).size).toBe(10);
    // codes are stored hashed only
    const stored = await db.mfaRecoveryCode.findMany({ where: { userId } });
    for (const c of ok.body.recoveryCodes) expect(stored.some((s) => s.codeHash.includes(c))).toBe(false);
    // cannot be confirmed again, and setup cannot restart while enabled
    await request(app)
      .post("/api/v1/auth/mfa/setup/confirm")
      .set(bearer(accessToken))
      .send({ code: nextStepCode(secret) })
      .expect(409);
    await request(app).post("/api/v1/auth/mfa/setup").set(bearer(accessToken)).send({ password: PASSWORD }).expect(409);
    const status = await request(app).get("/api/v1/auth/mfa").set(bearer(accessToken)).expect(200);
    expect(status.body).toEqual({ enabled: true, recoveryCodesRemaining: 10 });
    await settle();
    expect(email.lastTo(address, "mfa_enabled")).toBeDefined();
  });
});

describe("sign-in with MFA", () => {
  it("password alone yields only a challenge; the challenge cannot authenticate API requests", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    await enrol(app, accessToken);
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: address, password: PASSWORD })
      .expect(200);
    expect(login.body).toMatchObject({ mfaRequired: true });
    expect(login.body).not.toHaveProperty("accessToken");
    expect(hasRefreshCookie(login)).toBe(false);
    await request(app).get("/api/v1/auth/me").set(bearer(login.body.challengeToken)).expect(401);
  });

  it("a valid TOTP completes sign-in with a session", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret } = await enrol(app, accessToken);
    const ch = await challenge(app, address);
    const done = await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: ch, code: nextStepCode(secret) })
      .expect(200);
    expect(hasRefreshCookie(done)).toBe(true);
    await request(app).get("/api/v1/auth/me").set(bearer(done.body.accessToken)).expect(200);
  });

  it("REPLAY: a code that was already accepted is rejected, even on a fresh challenge", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret } = await enrol(app, accessToken);
    const code = nextStepCode(secret);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), code })
      .expect(200);
    const replay = await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), code });
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe("mfa_invalid");
  });

  it("REPLAY under concurrency: the same code on two challenges at once yields exactly one session", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret } = await enrol(app, accessToken);
    const [c1, c2] = [await challenge(app, address), await challenge(app, address)];
    const code = nextStepCode(secret);
    const results = await Promise.all(
      [c1, c2].map((c) => request(app).post("/api/v1/auth/mfa/verify").send({ challengeToken: c, code })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it("a challenge is single-use: reuse with another VALID proof is refused", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret, recoveryCodes } = await enrol(app, accessToken);
    const ch = await challenge(app, address);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: ch, code: nextStepCode(secret) })
      .expect(200);
    const again = await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: ch, recoveryCode: recoveryCodes[0] }); // valid, unused
    expect(again.status).toBe(401);
    expect(again.body.detail).toMatch(/expired/);
  });

  it("RACE: two different valid proofs on ONE challenge at once mint exactly one session", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { recoveryCodes } = await enrol(app, accessToken);
    const ch = await challenge(app, address);
    const results = await Promise.all(
      recoveryCodes
        .slice(0, 4)
        .map((rc) => request(app).post("/api/v1/auth/mfa/verify").send({ challengeToken: ch, recoveryCode: rc })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it("BRUTE FORCE: a challenge is destroyed after 5 wrong codes, even if the 6th is correct", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret } = await enrol(app, accessToken);
    const ch = await challenge(app, address);
    const good = nextStepCode(secret);
    const bad = String((Number(good) + 500_000) % 1_000_000).padStart(6, "0");
    for (let i = 0; i < 5; i++)
      await request(app).post("/api/v1/auth/mfa/verify").send({ challengeToken: ch, code: bad }).expect(401);
    const sixth = await request(app).post("/api/v1/auth/mfa/verify").send({ challengeToken: ch, code: good });
    expect(sixth.status).toBe(401);
    expect(sixth.body.detail).toMatch(/expired/);
    // A new challenge (password again) works with the still-unused code.
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), code: good })
      .expect(200);
  });

  it("expired challenges are rejected", async () => {
    const { app, email } = makeApp();
    const { accessToken, address, userId } = await signUp(app, email);
    const { secret } = await enrol(app, accessToken);
    const ch = await challenge(app, address);
    await db.authToken.updateMany({
      where: { userId, purpose: "mfa_challenge" },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: ch, code: nextStepCode(secret) })
      .expect(401);
  });

  it("codes from outside the drift window are rejected", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret } = await enrol(app, accessToken);
    const stale = totp(secret, Date.now() - 120_000);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), code: stale })
      .expect(401);
  });

  it("recovery codes work exactly once and are counted down", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { recoveryCodes } = await enrol(app, accessToken);
    const rc = recoveryCodes[0]!;
    const done = await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), recoveryCode: rc })
      .expect(200);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), recoveryCode: rc })
      .expect(401);
    const status = await request(app).get("/api/v1/auth/mfa").set(bearer(done.body.accessToken)).expect(200);
    expect(status.body.recoveryCodesRemaining).toBe(9);
  });

  it("another user's recovery code does not work", async () => {
    const { app, email } = makeApp();
    const a = await signUp(app, email);
    const b = await signUp(app, email);
    await enrol(app, a.accessToken);
    const { recoveryCodes: bCodes } = await enrol(app, b.accessToken);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, a.address), recoveryCode: bCodes[0] })
      .expect(401);
  });

  it("rejects ambiguous proofs (both or neither of code and recoveryCode)", async () => {
    const { app } = makeApp();
    const ch = "A".repeat(43);
    await request(app).post("/api/v1/auth/mfa/verify").send({ challengeToken: ch }).expect(400);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: ch, code: "123456", recoveryCode: "ABCDE-FGHJK" })
      .expect(400);
  });

  it("a password reset invalidates challenges already in flight", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret } = await enrol(app, accessToken);
    const ch = await challenge(app, address); // attacker who knows the old password
    await request(app).post("/api/v1/auth/forgot-password").send({ email: address });
    await settle();
    const t = tokenFrom((email.lastTo(address, "password_reset")!.data as { link: string }).link);
    await request(app)
      .post("/api/v1/auth/reset-password")
      .send({ token: t, password: "marmalade-skyline-42" })
      .expect(204); // gitleaks:allow -- test fixture
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: ch, code: nextStepCode(secret) })
      .expect(401);
  });

  it("a password reset does NOT disable MFA (mailbox access alone is not enough)", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    await enrol(app, accessToken);
    await request(app).post("/api/v1/auth/forgot-password").send({ email: address });
    await settle();
    const t = tokenFrom((email.lastTo(address, "password_reset")!.data as { link: string }).link);
    await request(app)
      .post("/api/v1/auth/reset-password")
      .send({ token: t, password: "marmalade-skyline-42" })
      .expect(204); // gitleaks:allow -- test fixture
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: address, password: "marmalade-skyline-42" }); // gitleaks:allow -- test fixture
    expect(login.body.mfaRequired).toBe(true);
  });

  it("failed second factors appear in login history", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret } = await enrol(app, accessToken);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), code: "000000" });
    const done = await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), code: nextStepCode(secret) })
      .expect(200);
    const h = await request(app).get("/api/v1/auth/login-history").set(bearer(done.body.accessToken)).expect(200);
    expect(h.body.data.map((e: { result: string }) => e.result)).toEqual(
      expect.arrayContaining(["mfa_required", "success"]),
    );
  });
});

describe("management", () => {
  it("regenerating recovery codes requires a TOTP code and invalidates the old set", async () => {
    const { app, email } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret, recoveryCodes: oldCodes } = await enrol(app, accessToken);
    await request(app)
      .post("/api/v1/auth/mfa/recovery-codes")
      .set(bearer(accessToken))
      .send({ code: "000000" })
      .expect(401);
    const r = await request(app)
      .post("/api/v1/auth/mfa/recovery-codes")
      .set(bearer(accessToken))
      .send({ code: nextStepCode(secret) })
      .expect(200);
    expect(r.body.recoveryCodes).toHaveLength(10);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), recoveryCode: oldCodes[0] })
      .expect(401);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), recoveryCode: r.body.recoveryCodes[0] })
      .expect(200);
  });

  it("disabling requires BOTH the password and a fresh code, and notifies the user", async () => {
    const { app, email } = makeApp();
    const { accessToken, address, userId } = await signUp(app, email);
    const { secret } = await enrol(app, accessToken);
    await request(app)
      .post("/api/v1/auth/mfa/disable")
      .set(bearer(accessToken))
      .send({ password: "wrong-password!", code: nextStepCode(secret) })
      .expect(401);
    await request(app)
      .post("/api/v1/auth/mfa/disable")
      .set(bearer(accessToken))
      .send({ password: PASSWORD, code: "000000" })
      .expect(401);
    await request(app)
      .post("/api/v1/auth/mfa/disable")
      .set(bearer(accessToken))
      .send({ password: PASSWORD, code: nextStepCode(secret) })
      .expect(204); // +1 step: unused, inside the window
    const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect([u.mfaEnabledAt, u.mfaSecretEnc]).toEqual([null, null]);
    expect(await db.mfaRecoveryCode.count({ where: { userId } })).toBe(0);
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: address, password: PASSWORD })
      .expect(200);
    expect(login.body.accessToken).toBeDefined();
    await settle();
    expect(email.lastTo(address, "mfa_disabled")).toBeDefined();
    const reader = new pg.Client({ connectionString: requireEnv("DATABASE_PLATFORM_READER_URL") });
    await reader.connect();
    const { rows } = await reader.query("SELECT type FROM security_events WHERE user_id = $1 ORDER BY created_at", [
      userId,
    ]);
    await reader.end();
    expect(rows.map((r) => r.type)).toEqual(expect.arrayContaining(["mfa_enabled", "mfa_disabled"]));
  });

  it("management endpoints require authentication", async () => {
    const { app } = makeApp();
    for (const path of [
      "/api/v1/auth/mfa/setup",
      "/api/v1/auth/mfa/setup/confirm",
      "/api/v1/auth/mfa/recovery-codes",
      "/api/v1/auth/mfa/disable",
    ]) {
      expect((await request(app).post(path).send({})).status, path).toBe(401);
    }
    expect((await request(app).get("/api/v1/auth/mfa")).status).toBe(401);
  });
});

describe("secrets never in logs", () => {
  it("TOTP secret, codes and recovery codes are not logged", async () => {
    const { app, email, logs } = makeApp();
    const { accessToken, address } = await signUp(app, email);
    const { secret, recoveryCodes, setup } = await enrol(app, accessToken);
    const code = nextStepCode(secret);
    await request(app)
      .post("/api/v1/auth/mfa/verify")
      .send({ challengeToken: await challenge(app, address), code });
    const all = logs.raw();
    for (const s of [setup.secret, code, ...recoveryCodes]) expect(all).not.toContain(s);
    void TEST_ORIGIN;
  });
});
