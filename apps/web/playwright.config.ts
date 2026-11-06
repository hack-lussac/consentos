import { generateKeyPairSync, randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";

/**
 * Full-stack E2E: real Chromium -> built web app (vite preview) -> compiled API -> PostgreSQL + Redis.
 * Emails use the console transport; the API's stderr is written to E2E_EMAIL_LOG and tests read links from it.
 * Browser: CHROMIUM_PATH when set (offline sandboxes), otherwise Playwright's own (`npx playwright install chromium`).
 */
const API_PORT = 4300;
const EMAIL_LOG = process.env.E2E_EMAIL_LOG ?? "/tmp/consentos-e2e-api.err";
const keyPem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`E2E requires ${k}`);
  return v;
};

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    launchOptions: process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-dev-shm-usage"] }
      : {},
  },
  webServer: [
    {
      command: `node ../api/dist/server.js 2> ${EMAIL_LOG}`,
      url: `http://localhost:${API_PORT}/health/ready`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        NODE_ENV: "development",
        API_PORT: String(API_PORT),
        LOG_LEVEL: "warn",
        WEB_ORIGIN: "http://localhost:5173",
        PUBLIC_WEB_URL: "http://localhost:5173",
        DATABASE_URL: need("DATABASE_URL"),
        REDIS_URL: need("REDIS_URL"),
        JWT_SIGNING_KEY: Buffer.from(keyPem).toString("base64"),
        PASSWORD_PEPPER: randomBytes(32).toString("base64"),
        MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        SUBJECT_REF_KEY: randomBytes(32).toString("base64"),
        DSR_EVIDENCE_DIR: process.env.E2E_DSR_EVIDENCE_DIR ?? "/tmp/consentos-e2e-dsr-evidence",
        DSR_EVIDENCE_KEY: randomBytes(32).toString("base64"),
        EMAIL_TRANSPORT: "console",
        RATE_LIMIT_PREFIX: `e2e${Date.now()}`,
      },
    },
    {
      command: "pnpm exec vite preview --port 5173 --strictPort",
      url: "http://localhost:5173/login",
      reuseExistingServer: false,
      timeout: 30_000,
      env: { API_URL: `http://localhost:${API_PORT}` },
    },
  ],
});
