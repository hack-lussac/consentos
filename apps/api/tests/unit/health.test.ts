import request from "supertest";
import { describe, expect, it } from "vitest";
import { makeTestApp } from "../helpers/app.js";

const ok = (name: string) => ({ name, check: async () => {} });
const failing = (name: string) => ({
  name,
  check: async () => {
    throw new Error("ECONNREFUSED 10.0.5.12:5432 password authentication failed for user consentos_app");
  },
});
const hanging = (name: string) => ({ name, check: () => new Promise<void>(() => {}) });

describe("health endpoints", () => {
  it("live is always 200 and not cached", async () => {
    const { app } = makeTestApp({ checks: [failing("postgres")] });
    const res = await request(app).get("/health/live");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("ready is 200 when all checks pass", async () => {
    const { app } = makeTestApp({ checks: [ok("postgres"), ok("redis")] });
    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", checks: { postgres: "ok", redis: "ok" } });
  });

  it("ready is 503 naming the failed dependency without leaking error details", async () => {
    const { app } = makeTestApp({ checks: [failing("postgres"), ok("redis")] });
    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.body.checks).toEqual({ postgres: "failed", redis: "ok" });
    expect(res.text).not.toMatch(/ECONNREFUSED|10\.0\.5\.12|consentos_app/);
  });

  it("a hanging dependency times out instead of hanging the probe", async () => {
    const { app } = makeTestApp({ checks: [hanging("redis")] });
    const started = Date.now();
    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.body.checks.redis).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(3500);
  });

  it("health endpoints are reachable without an allowed Origin (ALB probes)", async () => {
    const { app } = makeTestApp({ checks: [ok("postgres")] });
    const res = await request(app).get("/health/ready").set("Origin", "https://evil.example");
    expect(res.status).toBe(200);
  });
});
