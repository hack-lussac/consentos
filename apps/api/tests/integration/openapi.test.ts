import SwaggerParser from "@apidevtools/swagger-parser";
import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createLogger } from "../../src/common/logger.js";
import { createDb, type Db } from "../../src/database/index.js";
import { buildApi, type Api } from "../../src/routes/api.js";
import { CapturingEmailSender } from "../../src/modules/notifications/index.js";
import { baseEnv, captureLogs } from "../helpers/app.js";
import { requireEnv } from "../helpers/env.js";

let db: Db;
let redis: Redis;
let api: Api;
const logger = createLogger({ level: "silent", destination: captureLogs().stream });
const config = loadConfig({ ...baseEnv, DATABASE_URL: requireEnv("DATABASE_URL"), REDIS_URL: requireEnv("REDIS_URL") });

beforeAll(() => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 2 });
  redis = new Redis(requireEnv("REDIS_URL"));
  api = buildApi({ config, logger, db, redis, email: new CapturingEmailSender() });
});
afterAll(async () => {
  await db.$disconnect();
  await redis.quit();
});

/** Every route actually registered in Express, as "METHOD /path/{param}". */
function registeredRoutes(a: Api): string[] {
  const out: string[] = [];
  for (const { prefix, router } of a.routeTable) {
    for (const layer of (
      router as unknown as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] }
    ).stack) {
      if (!layer.route) continue;
      const path = `${prefix}${layer.route.path}`.replace(/:([A-Za-z]+)/g, "{$1}");
      for (const m of Object.keys(layer.route.methods)) out.push(`${m.toUpperCase()} ${path}`);
    }
  }
  return out.sort();
}

describe("OpenAPI contract", () => {
  it("documents every registered route, and documents nothing that does not exist", () => {
    const documented = api.operations.map((o) => `${o.method.toUpperCase()} ${o.path}`).sort();
    const registered = registeredRoutes(api);
    // DSR staff workflow routes; the documented/registered equality below covers every other module.
    expect(registered.filter((r) => r.includes("/privacy-workflow/"))).toHaveLength(45);
    expect(
      registered.filter((r) => !documented.includes(r)),
      "undocumented routes",
    ).toEqual([]);
    expect(
      documented.filter((d) => !registered.includes(d)),
      "documented but not implemented",
    ).toEqual([]);
    expect(new Set(documented).size).toBe(documented.length);
  });

  it("is a valid OpenAPI 3.1 document", async () => {
    const res = await request(createApp({ config, logger, healthChecks: [], apiRouter: api.router }))
      .get("/api/v1/openapi.json")
      .expect(200);
    expect(res.body.openapi).toBe("3.1.0");
    await expect(SwaggerParser.validate(structuredClone(res.body))).resolves.toBeTruthy();
  });

  it("documents auth and permissions on every protected operation", async () => {
    const res = await request(createApp({ config, logger, healthChecks: [], apiRouter: api.router })).get(
      "/api/v1/openapi.json",
    );
    for (const [path, ops] of Object.entries(
      res.body.paths as Record<string, Record<string, { security: unknown[]; "x-permission"?: string }>>,
    )) {
      for (const [method, op] of Object.entries(ops)) {
        if (path.includes("{orgId}")) {
          expect(op.security, `${method} ${path}`).toEqual([{ bearerAuth: [] }]);
          expect(op["x-permission"], `${method} ${path}`).toMatch(/^[a-z_]+:[a-z_]+$/); // catalogue includes e.g. dsr:sla_manage
        }
      }
    }
    // request schemas are the real validation schemas: strict objects reject unknown fields
    const reg = res.body.paths["/auth/register"].post.requestBody.content["application/json"].schema;
    expect(reg.additionalProperties).toBe(false);
    expect(reg.required.sort()).toEqual(["displayName", "email", "password"]);
  });

  it("documents API-key authentication on machine-to-machine endpoints", async () => {
    const res = await request(createApp({ config, logger, healthChecks: [], apiRouter: api.router }))
      .get("/api/v1/openapi.json")
      .expect(200);

    const paths = res.body.paths as Record<string, Record<string, { security: unknown[] }>>;
    const expected: Array<["get" | "post", string]> = [
      ["get", "/integrations/machine/whoami"],
      ["post", "/integrations/machine/consents/lookup"],
      ["post", "/integrations/machine/consents/receipt"],
      ["post", "/integrations/machine/consents"],
      ["post", "/integrations/machine/consents/withdraw"],
      ["get", "/integrations/machine/privacy/requests"],
    ];

    for (const [method, path] of expected) {
      expect(paths[path]?.[method]?.security, `${method} ${path}`).toEqual([{ apiKeyBearer: [] }]);
    }

    expect(res.body.components.securitySchemes.apiKeyBearer).toMatchObject({
      type: "http",
      scheme: "bearer",
    });
  });

  it("is not exposed in production", async () => {
    const prodApi = buildApi({
      config: { ...config, isProduction: true, nodeEnv: "production" },
      logger,
      db,
      redis,
      email: new CapturingEmailSender(),
    });
    await request(createApp({ config, logger, healthChecks: [], apiRouter: prodApi.router }))
      .get("/api/v1/openapi.json")
      .expect(404);
  });
});
