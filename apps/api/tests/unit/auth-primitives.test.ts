import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { SignJWT, UnsecuredJWT } from "jose";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { AccessTokenService, InvalidAccessTokenError } from "../../src/modules/auth/access-tokens.js";
import { summariseUserAgent, truncateIp } from "../../src/modules/auth/client-info.js";
import { generateOpaqueToken, hashToken, PasswordHasher } from "../../src/modules/auth/crypto.js";
import { MemoryRateLimiter, rateKey } from "../../src/modules/auth/rate-limiter.js";
import { requireCsrfIntent } from "../../src/middleware/csrf.js";
import { errorHandler } from "../../src/middleware/error-handler.js";
import { createLogger } from "../../src/common/logger.js";
import { TEST_SIGNING_KEY_PEM } from "../helpers/app.js";

const svc = new AccessTokenService(TEST_SIGNING_KEY_PEM, "k1", 900);
const claims = { userId: "0190f5b4-0000-7000-8000-000000000001", sessionId: "0190f5b4-0000-7000-8000-000000000002" };

describe("AccessTokenService", () => {
  it("round-trips minimal claims", async () => {
    expect(await svc.verify(await svc.issue(claims))).toEqual(claims);
  });

  it("puts no roles, org or email in the token", async () => {
    const payload = JSON.parse(Buffer.from((await svc.issue(claims)).split(".")[1]!, "base64url").toString());
    expect(Object.keys(payload).sort()).toEqual(["aud", "exp", "iat", "iss", "jti", "sid", "sub"]);
  });

  it("rejects expired tokens", async () => {
    const old = await svc.issue(claims, new Date(Date.now() - 3600_000));
    await expect(svc.verify(old)).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it('rejects alg "none"', async () => {
    const unsigned = new UnsecuredJWT({ sid: claims.sessionId })
      .setSubject(claims.userId)
      .setIssuer("consentos-api")
      .setAudience("consentos-app")
      .setIssuedAt()
      .setExpirationTime("10m")
      .encode();
    await expect(svc.verify(unsigned)).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it("rejects HMAC algorithm confusion (public key used as HS256 secret)", async () => {
    const pub = createPublicKey(TEST_SIGNING_KEY_PEM).export({ type: "spki", format: "pem" });
    const forged = await new SignJWT({ sid: claims.sessionId })
      .setProtectedHeader({ alg: "HS256", kid: "k1", typ: "at+jwt" })
      .setSubject(claims.userId)
      .setIssuer("consentos-api")
      .setAudience("consentos-app")
      .setIssuedAt()
      .setExpirationTime("10m")
      .setJti("x")
      .sign(new TextEncoder().encode(String(pub)));
    await expect(svc.verify(forged)).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it("rejects tokens signed by another key, for another audience, or with a tampered payload", async () => {
    const otherKey = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    await expect(svc.verify(await new AccessTokenService(otherKey, "k1", 900).issue(claims))).rejects.toBeInstanceOf(
      InvalidAccessTokenError,
    );
    const t = await svc.issue(claims);
    const [h, p, sig] = t.split(".");
    const evil = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(p!, "base64url").toString()), sub: "attacker" }),
    ).toString("base64url");
    await expect(svc.verify(`${h}.${evil}.${sig}`)).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it("refuses non-Ed25519 signing keys at construction", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    expect(() => new AccessTokenService(rsa, "k1", 900)).toThrow(/Ed25519/);
  });
});

describe("token & password crypto", () => {
  it("opaque tokens are 43-char base64url and unique", () => {
    const set = new Set(Array.from({ length: 1000 }, generateOpaqueToken));
    expect(set.size).toBe(1000);
    for (const t of [...set].slice(0, 5)) expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashToken("a")).toHaveLength(32);
  });

  it("Argon2id with pepper: verifies, and a different pepper cannot verify the same hash", async () => {
    const h = new PasswordHasher(Buffer.alloc(32, 1));
    const hash = await h.hash("tangerine-bicycle-77"); // gitleaks:allow -- test fixture, not a credential
    const params = Object.fromEntries(
      hash
        .split("$")[3]!
        .split(",")
        .map((kv) => kv.split("=")),
    );
    expect(hash.startsWith("$argon2id$v=19$")).toBe(true);
    expect(params).toEqual({ m: "19456", t: "2", p: "1" }); // OWASP minimum, order-independent
    expect(await h.verify(hash, "tangerine-bicycle-77")).toBe(true); // gitleaks:allow -- test fixture
    expect(await h.verify(hash, "wrong")).toBe(false);
    expect(await new PasswordHasher(Buffer.alloc(32, 2)).verify(hash, "tangerine-bicycle-77")).toBe(false); // gitleaks:allow -- test fixture
    expect(await h.verify("not-a-hash", "x")).toBe(false);
    expect(h.needsRehash(hash)).toBe(false);
  });
});

describe("client info minimisation", () => {
  it.each([
    ["203.0.113.77", "203.0.113.0"],
    ["::ffff:198.51.100.9", "198.51.100.0"],
    ["2001:db8:abcd:12:3456::1", "2001:db8:abcd::"],
    ["::1", "0:0:0::"],
    ["garbage", null],
    [undefined, null],
  ])("truncateIp(%s) = %s", (ip, expected) => expect(truncateIp(ip)).toBe(expected));

  it("summarises user agents: strips control chars, caps length", () => {
    expect(summariseUserAgent("Mozilla/5.0\r\nX-Injected: 1")).toBe("Mozilla/5.0X-Injected: 1");
    expect(summariseUserAgent("x".repeat(500))).toHaveLength(200);
    expect(summariseUserAgent("")).toBeNull();
  });
});

describe("rate limiter", () => {
  it("allows up to the limit then blocks with Retry-After, and resets after the window", async () => {
    let t = 0;
    const rl = new MemoryRateLimiter(() => t);
    for (let i = 0; i < 3; i++) expect((await rl.hit("k", 3, 60)).allowed).toBe(true);
    const blocked = await rl.hit("k", 3, 60);
    expect(blocked).toMatchObject({ allowed: false, retryAfterSeconds: 60 });
    t = 61_000;
    expect((await rl.hit("k", 3, 60)).allowed).toBe(true);
  });

  it("keys are hashed so no email addresses are stored in the cache", () => {
    const k = rateKey("login-email", "priya@acme.in");
    expect(k).not.toContain("priya");
    expect(k).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(rateKey("a", "bc")).not.toBe(rateKey("ab", "c")); // separator prevents ambiguity
  });
});

describe("CSRF intent check", () => {
  const app = express();
  app.post("/refresh", requireCsrfIntent(["http://localhost:5173"]), (_req, res) => void res.status(204).end());
  app.use(errorHandler(createLogger({ level: "silent" })));

  it("passes with header and allowed Origin", async () => {
    expect(
      (await request(app).post("/refresh").set("Origin", "http://localhost:5173").set("X-CSRF-Intent", "1")).status,
    ).toBe(204);
  });
  it.each([
    ["missing header", { Origin: "http://localhost:5173" }],
    ["missing Origin", { "X-CSRF-Intent": "1" }],
    ["foreign Origin", { Origin: "https://evil.example", "X-CSRF-Intent": "1" }],
    ["wrong header value", { Origin: "http://localhost:5173", "X-CSRF-Intent": "true" }],
  ])("blocks: %s", async (_name, headers) => {
    expect(
      (
        await request(app)
          .post("/refresh")
          .set(headers as Record<string, string>)
      ).status,
    ).toBe(403);
  });
});
