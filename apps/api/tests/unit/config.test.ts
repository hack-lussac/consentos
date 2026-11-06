import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../../src/config/env.js";
import { baseEnv } from "../helpers/app.js";

describe("loadConfig", () => {
  it("parses valid env with defaults", () => {
    const c = loadConfig({ ...baseEnv });
    expect(c.port).toBe(4000);
    expect(c.corsOrigins).toEqual(["http://localhost:5173"]);
    expect(Object.isFrozen(c)).toBe(true);
  });

  it("fails fast naming missing variables, without echoing secret values", () => {
    const secretUrl = "postgresql://consentos_app:SuperSecretPw@db/x";
    try {
      loadConfig({ NODE_ENV: "test", DATABASE_URL: secretUrl, REDIS_URL: "not-a-url" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const msg = (e as Error).message;
      expect(msg).toContain("WEB_ORIGIN");
      expect(msg).toContain("REDIS_URL");
      expect(msg).not.toContain("SuperSecretPw");
      expect(msg).not.toContain("not-a-url");
    }
  });

  it("rejects origins with paths or trailing slashes", () => {
    expect(() => loadConfig({ ...baseEnv, WEB_ORIGIN: "http://localhost:5173/" })).toThrow(/bare origins/);
    expect(() => loadConfig({ ...baseEnv, WEB_ORIGIN: "https://app.example.com/login" })).toThrow(/bare origins/);
  });

  it("production: requires https origins/links and TLS redis, and refuses dev email transports", () => {
    const prod = {
      ...baseEnv,
      NODE_ENV: "production",
      WEB_ORIGIN: "https://app.consentos.io",
      PUBLIC_WEB_URL: "https://app.consentos.io",
      REDIS_URL: "rediss://cache:6379",
    };
    const problems = (env: Record<string, string>) => {
      try {
        loadConfig(env);
        return [];
      } catch (e) {
        return (e as ConfigError).problems;
      }
    };
    expect(problems({ ...prod, WEB_ORIGIN: "http://app.consentos.io" }).join()).toMatch(/WEB_ORIGIN: must use https/);
    expect(problems({ ...prod, PUBLIC_WEB_URL: "http://app.consentos.io" }).join()).toMatch(
      /PUBLIC_WEB_URL: must use https/,
    );
    expect(problems({ ...prod, REDIS_URL: "redis://cache:6379" }).join()).toMatch(/REDIS_URL: must use TLS/);
    expect(problems(prod)).toEqual(["EMAIL_TRANSPORT: console/capture transports are not allowed in production"]);
    expect(problems({ ...prod, EMAIL_TRANSPORT: "resend" })).toEqual(["RESEND_API_KEY: is required when EMAIL_TRANSPORT=resend"]);
    expect(problems({ ...prod, EMAIL_TRANSPORT: "resend", RESEND_API_KEY: "re_test_key" })).toEqual([]);
  });

  it("rejects weak peppers and non-key signing material, without echoing them", () => {
    try {
      loadConfig({
        ...baseEnv,
        PASSWORD_PEPPER: Buffer.from("short-pepper").toString("base64"),
        JWT_SIGNING_KEY: "secretsecret",
      });
      expect.unreachable();
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toMatch(/PASSWORD_PEPPER/);
      expect(msg).toMatch(/JWT_SIGNING_KEY/);
      expect(msg).not.toContain("secretsecret");
    }
  });

  it("supports multiple CORS origins", () => {
    const c = loadConfig({ ...baseEnv, WEB_ORIGIN: "http://localhost:5173, https://app.consentos.io" });
    expect(c.corsOrigins).toEqual(["http://localhost:5173", "https://app.consentos.io"]);
  });
});
