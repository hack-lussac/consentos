import { generateKeyPairSync, randomBytes } from "node:crypto";
import { Writable } from "node:stream";
import { Router } from "express";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createLogger } from "../../src/common/logger.js";
import type { HealthCheck } from "../../src/common/health.js";

export const TEST_ORIGIN = "http://localhost:5173";

/** Generated per test run: no signing keys or peppers are ever committed. */
const { privateKey } = generateKeyPairSync("ed25519");
export const TEST_SIGNING_KEY_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

export const baseEnv = {
  NODE_ENV: "test",
  PUBLIC_WEB_URL: "http://localhost:5173",
  JWT_SIGNING_KEY: Buffer.from(TEST_SIGNING_KEY_PEM).toString("base64"),
  PASSWORD_PEPPER: randomBytes(32).toString("base64"),
  MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  SUBJECT_REF_KEY: randomBytes(32).toString("base64"),
  DSR_EVIDENCE_DIR: "/tmp/consentos-test-dsr-evidence",
  DSR_EVIDENCE_KEY: randomBytes(32).toString("base64"),
  EMAIL_TRANSPORT: "capture",
  WEB_ORIGIN: TEST_ORIGIN,
  DATABASE_URL: "postgresql://consentos_app:x@localhost:5432/consentos",
  REDIS_URL: "redis://localhost:6379",
  LOG_LEVEL: "info",
} as const;

/** Captures every log line as parsed JSON so tests can assert on what was (not) logged. */
export function captureLogs() {
  const lines: Record<string, unknown>[] = [];
  const raw: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      for (const l of String(chunk).split("\n").filter(Boolean)) {
        raw.push(l);
        lines.push(JSON.parse(l) as Record<string, unknown>);
      }
      cb();
    },
  });
  return { stream, lines, raw: () => raw.join("\n") };
}

export function makeTestApp(
  opts: { checks?: HealthCheck[]; router?: Router; env?: Record<string, string>; production?: boolean } = {},
) {
  const logs = captureLogs();
  const loaded = loadConfig({ ...baseEnv, ...opts.env });
  // Production config cannot be loaded without a real email transport (fail closed); flip the flag for header tests.
  const config = opts.production ? { ...loaded, nodeEnv: "production" as const, isProduction: true } : loaded;
  const logger = createLogger({ level: "info", destination: logs.stream });
  const app = createApp({ config, logger, healthChecks: opts.checks ?? [], apiRouter: opts.router });
  return { app, logs, logger };
}
