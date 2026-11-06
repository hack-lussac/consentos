import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ConflictError, RateLimitedError } from "../../src/common/errors.js";
import { validate } from "../../src/middleware/validate.js";
import { makeTestApp, TEST_ORIGIN } from "../helpers/app.js";

function testRouter() {
  const r = Router();
  r.get("/boom", () => {
    throw new Error("db password=hunter2 at 10.0.3.7:5432");
  });
  r.get("/boom-async", async () => {
    await Promise.resolve();
    throw new TypeError("Cannot read properties of undefined (reading 'tenant')");
  });
  r.get("/conflict", () => {
    throw new ConflictError("This slug is already taken.");
  });
  r.get("/limited", () => {
    throw new RateLimitedError(42);
  });
  r.post(
    "/echo",
    validate({ body: z.strictObject({ email: z.string().email(), age: z.number().int().min(18) }) }),
    (req, res) => res.json({ received: req.body }),
  );
  r.post("/login-like", (req, res) => {
    req.log.info({ body: req.body }, "handler log");
    res.json({ ok: true });
  });
  return r;
}

const PROBLEM_CT = /application\/problem\+json/;

describe("error handling (RFC 9457)", () => {
  it("unexpected sync errors -> generic 500, no message or stack leaked", async () => {
    const { app, logs } = makeTestApp({ router: testRouter() });
    const res = await request(app).get("/api/v1/boom");
    expect(res.status).toBe(500);
    expect(res.headers["content-type"]).toMatch(PROBLEM_CT);
    expect(res.body).toMatchObject({ status: 500, code: "internal_error", detail: "An unexpected error occurred." });
    expect(res.body.instance).toBe(res.headers["x-request-id"]);
    expect(res.text).not.toMatch(/hunter2|10\.0\.3\.7|at |Error:/);
    // ...but the full error IS logged server-side for operators
    const logged = logs.lines.find((l) => l.msg === "request failed");
    expect(JSON.stringify(logged)).toContain("hunter2");
  });

  it("async errors are caught (Express 5) and masked", async () => {
    const { app } = makeTestApp({ router: testRouter() });
    const res = await request(app).get("/api/v1/boom-async");
    expect(res.status).toBe(500);
    expect(res.text).not.toContain("tenant");
  });

  it("AppError subclasses surface their safe message and status", async () => {
    const { app } = makeTestApp({ router: testRouter() });
    const res = await request(app).get("/api/v1/conflict");
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ title: "Conflict", code: "conflict", detail: "This slug is already taken." });
  });

  it("rate limit errors set Retry-After", async () => {
    const { app } = makeTestApp({ router: testRouter() });
    const res = await request(app).get("/api/v1/limited");
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("42");
  });

  it("unknown routes -> 404 problem", async () => {
    const { app } = makeTestApp();
    const res = await request(app).get("/api/v1/nope");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(PROBLEM_CT);
  });
});

describe("request validation", () => {
  it("returns field paths and messages but never the submitted values", async () => {
    const { app } = makeTestApp({ router: testRouter() });
    const res = await request(app).post("/api/v1/echo").send({ email: "secret-person@x", age: 12 });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("validation_failed");
    expect(res.body.errors.map((e: { path: string }) => e.path).sort()).toEqual(["body.age", "body.email"]);
    expect(res.text).not.toContain("secret-person");
  });

  it("rejects unknown fields (mass assignment)", async () => {
    const { app } = makeTestApp({ router: testRouter() });
    const res = await request(app).post("/api/v1/echo").send({ email: "a@b.co", age: 30, isAdmin: true });
    expect(res.status).toBe(400);
  });

  it("passes parsed body through on success", async () => {
    const { app } = makeTestApp({ router: testRouter() });
    const res = await request(app).post("/api/v1/echo").send({ email: "a@b.co", age: 30 });
    expect(res.status).toBe(200);
    expect(res.body.received).toEqual({ email: "a@b.co", age: 30 });
  });
});

describe("body handling", () => {
  it("oversized body -> 413", async () => {
    const { app } = makeTestApp({ router: testRouter(), env: { JSON_BODY_LIMIT: "1kb" } });
    const res = await request(app)
      .post("/api/v1/echo")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ email: "x".repeat(5000) }));
    expect(res.status).toBe(413);
    expect(res.body.code).toBe("payload_too_large");
  });

  it("malformed JSON -> 400 without echoing parser internals", async () => {
    const { app } = makeTestApp({ router: testRouter() });
    const res = await request(app).post("/api/v1/echo").set("Content-Type", "application/json").send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.detail).toBe("The request body is not valid JSON.");
    expect(res.text).not.toMatch(/Unexpected|position/);
  });

  it("non-JSON bodies -> 415 (blocks preflight-free cross-site text/plain & form posts)", async () => {
    const { app } = makeTestApp({ router: testRouter() });
    for (const ct of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"]) {
      const res = await request(app).post("/api/v1/echo").set("Content-Type", ct).send("email=a@b.co");
      expect(res.status, ct).toBe(415);
    }
  });

  it("JSON primitives at top level are rejected (strict mode)", async () => {
    const { app } = makeTestApp({ router: testRouter() });
    const res = await request(app).post("/api/v1/echo").set("Content-Type", "application/json").send('"just a string"');
    expect(res.status).toBe(400);
  });
});

describe("CORS", () => {
  it("allowed origin gets credentials-enabled CORS headers", async () => {
    const { app } = makeTestApp();
    const res = await request(app)
      .options("/api/v1/anything")
      .set("Origin", TEST_ORIGIN)
      .set("Access-Control-Request-Method", "POST");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(TEST_ORIGIN);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("disallowed origin preflight -> 403 and no CORS headers", async () => {
    const { app } = makeTestApp();
    const res = await request(app)
      .options("/api/v1/anything")
      .set("Origin", "https://evil.example")
      .set("Access-Control-Request-Method", "POST");
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("disallowed origin on simple request -> no ACAO header (browser blocks reading)", async () => {
    const { app } = makeTestApp();
    const res = await request(app).get("/api/v1/nope").set("Origin", "https://evil.example");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("does not reflect lookalike origins", async () => {
    const { app } = makeTestApp();
    for (const o of ["http://localhost:5173.evil.example", "http://evil-localhost:5173", "null"]) {
      const res = await request(app).get("/api/v1/nope").set("Origin", o);
      expect(res.headers["access-control-allow-origin"], o).toBeUndefined();
    }
  });
});

describe("security headers", () => {
  it("sets hardening headers and hides framework", async () => {
    const { app } = makeTestApp();
    const res = await request(app).get("/api/v1/nope");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toBe("default-src 'none';frame-ancestors 'none'");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["strict-transport-security"]).toBeUndefined(); // dev/test only
  });

  it("sends HSTS in production", async () => {
    const { app } = makeTestApp({ production: true });
    const res = await request(app).get("/health/live");
    expect(res.headers["strict-transport-security"]).toContain("max-age=63072000");
  });
});

describe("request id", () => {
  it("generates one when absent", async () => {
    const { app } = makeTestApp();
    const res = await request(app).get("/health/live");
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
  it("propagates a safe upstream id", async () => {
    const { app } = makeTestApp();
    const res = await request(app).get("/health/live").set("X-Request-Id", "gw-7f3a_9B.21");
    expect(res.headers["x-request-id"]).toBe("gw-7f3a_9B.21");
  });
  it("replaces unsafe or oversized upstream ids (log injection)", async () => {
    const { app } = makeTestApp();
    for (const bad of [
      "a b c d e f g h",
      "Root=1-abc",
      "id\\r\\nX-Injected: 1",
      "x".repeat(65),
      "<script>alert(1)</script>",
      "short",
    ]) {
      const res = await request(app).get("/health/live").set("X-Request-Id", bad);
      expect(res.headers["x-request-id"], bad).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});

describe("logging hygiene", () => {
  it("never logs headers, cookies, query strings or request bodies", async () => {
    const { app, logs } = makeTestApp({ router: testRouter() });
    await request(app)
      .post("/api/v1/login-like?token=RESET_TOKEN_123")
      .set("Authorization", "Bearer eyJ.ACCESS.TOKEN")
      .set("Cookie", "__Host-cos_rt=REFRESH_COOKIE")
      .send({ email: "a@b.co", password: "Hunter2Hunter2!" });
    const all = logs.raw();
    for (const s of ["RESET_TOKEN_123", "eyJ.ACCESS.TOKEN", "REFRESH_COOKIE", "Hunter2Hunter2!"])
      expect(all).not.toContain(s);
    expect(all).toContain("[REDACTED]"); // explicit handler log of body.password was redacted
    const access = logs.lines.find((l) => l.msg === "request completed") as { req: { path: string } } | undefined;
    expect(access?.req.path).toBe("/api/v1/login-like");
  });
});
