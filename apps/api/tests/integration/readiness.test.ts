import pg from "pg";
import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import type { HealthCheck } from "../../src/common/health.js";
import { makeTestApp } from "../helpers/app.js";
import { requireEnv } from "../helpers/env.js";

const DATABASE_URL = requireEnv("DATABASE_URL");
const REDIS_URL = requireEnv("REDIS_URL");

const pools: pg.Pool[] = [];
const redises: Redis[] = [];
afterAll(async () => {
  await Promise.allSettled([...pools.map((p) => p.end()), ...redises.map((r) => r.quit().catch(() => r.disconnect()))]);
});

function pgCheck(url: string): HealthCheck {
  const pool = new pg.Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 1000 });
  pool.on("error", () => {});
  pools.push(pool);
  return { name: "postgres", check: async () => void (await pool.query("SELECT 1")) };
}
function redisCheck(url: string): HealthCheck {
  const r = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  r.on("error", () => {});
  redises.push(r);
  return {
    name: "redis",
    check: async () => {
      if (r.status === "wait" || r.status === "end") await r.connect();
      await r.ping();
    },
  };
}

describe("readiness against real dependencies", () => {
  it("is ready when PostgreSQL (as app role) and Redis are reachable", async () => {
    const { app } = makeTestApp({ checks: [pgCheck(DATABASE_URL), redisCheck(REDIS_URL)] });
    const res = await request(app).get("/health/ready");
    expect(res.body).toEqual({ status: "ok", checks: { postgres: "ok", redis: "ok" } });
    expect(res.status).toBe(200);
  });

  it("is not ready when PostgreSQL is unreachable", async () => {
    const { app } = makeTestApp({
      checks: [pgCheck("postgresql://consentos_app:x@127.0.0.1:1/consentos"), redisCheck(REDIS_URL)],
    });
    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.body.checks).toMatchObject({ postgres: "failed", redis: "ok" });
  });

  it("is not ready when PostgreSQL rejects credentials, without leaking the reason", async () => {
    const bad = DATABASE_URL.replace(/:\/\/([^:]+):[^@]*@/, "://$1:wrong-password@");
    const { app } = makeTestApp({ checks: [pgCheck(bad)] });
    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.text).not.toMatch(/password|authentication/i);
  });

  it("is not ready when Redis is unreachable", async () => {
    const { app } = makeTestApp({ checks: [pgCheck(DATABASE_URL), redisCheck("redis://127.0.0.1:1")] });
    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.body.checks).toMatchObject({ postgres: "ok", redis: "failed" });
  });

  it("the API's database role cannot bypass RLS (guards ADR-0002 at runtime)", async () => {
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    pools.push(pool);
    const { rows } = await pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user",
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });
});
