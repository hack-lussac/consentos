import path from "node:path";
import { z } from "zod";

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;

const postgresUrl = z
  .string()
  .url()
  .refine((u) => /^postgres(ql)?:\/\//.test(u), "must be a postgres:// or postgresql:// URL");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
    /** Comma-separated list of exact origins allowed for CORS (scheme://host[:port]). */
    WEB_ORIGIN: z.string().min(1),
    /** Number of trusted reverse-proxy hops (ALB = 1). 0 = do not trust X-Forwarded-*. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    DATABASE_URL: postgresUrl,
    REDIS_URL: z
      .string()
      .url()
      .refine((u) => /^rediss?:\/\//.test(u), "must be a redis:// or rediss:// URL"),
    /** "true" when REDIS_URL is a private-network address with no TLS (e.g. Render Key Value's internal URL). */
    REDIS_PRIVATE_NETWORK: z.enum(["true", "false"]).default("false"),
    JSON_BODY_LIMIT: z
      .string()
      .regex(/^\d+(kb|mb)$/)
      .default("100kb"),
    /** Public URL of the web app, used to build links in emails. */
    PUBLIC_WEB_URL: z.string().url(),
    /** Ed25519 private key, PKCS#8 PEM, base64-encoded (ADR-0003). */
    JWT_SIGNING_KEY: z.string().min(40, "must be a base64-encoded PKCS#8 PEM key"),
    JWT_KEY_ID: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,64}$/)
      .default("k1"),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    SESSION_ABSOLUTE_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    /** Window in which a just-rotated refresh token is treated as a concurrent request, not reuse. */
    REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(30).default(10),
    /** Server-side secret mixed into Argon2id (base64, >= 32 bytes decoded). */
    PASSWORD_PEPPER: z
      .string()
      .refine((v) => Buffer.from(v, "base64").length >= 32, "must decode to at least 32 bytes"),
    EMAIL_TRANSPORT: z.enum(["console", "capture", "resend"]).default("console"),
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.string().email().default("no-reply@consentos.local"),
    // Where "Upgrade" and "Talk to us" on the pricing and Plan pages send people (optional).
    SALES_EMAIL: z.string().email().optional(),
    RAZORPAY_KEY_ID: z.string().regex(/^rzp_(test|live)_[A-Za-z0-9]+$/, "RAZORPAY_KEY_ID must look like rzp_test_xxxx or rzp_live_xxxx").optional(),
    RAZORPAY_KEY_SECRET: z.string().min(8).optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().min(8).optional(),
    LOGIN_MAX_ATTEMPTS_PER_EMAIL: z.coerce.number().int().min(1).default(10),
    LOGIN_MAX_ATTEMPTS_PER_IP: z.coerce.number().int().min(1).default(50),
    AUTH_RATE_WINDOW_SECONDS: z.coerce.number().int().min(1).default(900),
    LOCKOUT_THRESHOLD: z.coerce.number().int().min(3).max(20).default(5),
    RATE_LIMIT_PREFIX: z
      .string()
      .regex(/^[a-z0-9:_-]{1,40}$/)
      .default("rl"),
    /** AES-256 key (base64, exactly 32 bytes) for TOTP secrets at rest. In AWS: a KMS data key. */
    MFA_ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, "base64").length === 32, "must decode to exactly 32 bytes"),
    MFA_ISSUER: z.string().min(1).max(40).default("ANTIMORA"),
    /** Server secret (base64, 32 bytes) from which per-organization keys for pseudonymous subject IDs are derived. */
    SUBJECT_REF_KEY: z
      .string()
      .refine((v) => Buffer.from(v, "base64").length === 32, "must decode to exactly 32 bytes"),
    DSR_EVIDENCE_DIR: z.string().min(1).refine(
      (v) => path.isAbsolute(v),
      "must be an absolute filesystem path",
    ),
    DSR_EVIDENCE_KEY: z.string().refine(
      (v) => Buffer.from(v, "base64").length === 32,
      "must decode to exactly 32 bytes",
    ),
  })
  .superRefine((env, ctx) => {
    const origins = env.WEB_ORIGIN.split(",").map((o) => o.trim());
    for (const o of origins) {
      let parsed: URL;
      try {
        parsed = new URL(o);
      } catch {
        ctx.addIssue({ code: "custom", path: ["WEB_ORIGIN"], message: "contains an invalid URL" });
        continue;
      }
      if (parsed.origin !== o) {
        ctx.addIssue({
          code: "custom",
          path: ["WEB_ORIGIN"],
          message: "entries must be bare origins (no path or trailing slash)",
        });
      }
      if (env.NODE_ENV === "production" && parsed.protocol !== "https:") {
        ctx.addIssue({ code: "custom", path: ["WEB_ORIGIN"], message: "must use https in production" });
      }
    }
    if (env.EMAIL_TRANSPORT === "resend" && !env.RESEND_API_KEY) {
      ctx.addIssue({ code: "custom", path: ["RESEND_API_KEY"], message: "is required when EMAIL_TRANSPORT=resend" });
    }
    if (env.NODE_ENV === "production" && (env.EMAIL_TRANSPORT === "console" || env.EMAIL_TRANSPORT === "capture")) {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_TRANSPORT"],
        message: "console/capture transports are not allowed in production",
      });
    }
    if (env.NODE_ENV === "production" && !env.PUBLIC_WEB_URL.startsWith("https://")) {
      ctx.addIssue({ code: "custom", path: ["PUBLIC_WEB_URL"], message: "must use https in production" });
    }
    const redisPrivate = env.REDIS_PRIVATE_NETWORK === "true" && (() => {
      try { return !new URL(env.REDIS_URL).hostname.includes("."); } catch { return false; }
    })();
    if (env.NODE_ENV === "production" && env.REDIS_URL.startsWith("redis://") && !redisPrivate) {
      ctx.addIssue({ code: "custom", path: ["REDIS_URL"], message: "must use TLS (rediss://) in production" });
    }
  });

export type Config = Readonly<{
  nodeEnv: "development" | "test" | "production";
  isProduction: boolean;
  port: number;
  logLevel: (typeof LOG_LEVELS)[number];
  corsOrigins: readonly string[];
  trustProxyHops: number;
  databaseUrl: string;
  redisUrl: string;
  jsonBodyLimit: string;
  publicWebUrl: string;
  auth: Readonly<{
    jwtSigningKeyPem: string;
    jwtKeyId: string;
    accessTokenTtlSeconds: number;
    refreshTokenTtlDays: number;
    sessionAbsoluteDays: number;
    refreshReuseGraceSeconds: number;
    passwordPepper: Buffer;
    loginMaxPerEmail: number;
    loginMaxPerIp: number;
    rateWindowSeconds: number;
    lockoutThreshold: number;
  }>;
  email: Readonly<{ transport: "console" | "capture" | "resend"; from: string; resendApiKey: string | null }>;
  salesEmail: string | null;
  razorpay: { keyId: string; keySecret: string; webhookSecret: string | null } | null;
  rateLimitPrefix: string;
  mfa: Readonly<{ encryptionKey: Buffer; issuer: string }>;
  consent: Readonly<{ subjectRefKey: Buffer }>;
  dsrEvidence: Readonly<{
    directory: string;
    encryptionKeyBase64: string;
  }>;
}>;

export class ConfigError extends Error {
  constructor(public readonly problems: readonly string[]) {
    super(`Invalid configuration:\n  - ${problems.join("\n  - ")}`);
    this.name = "ConfigError";
  }
}

/**
 * Validate environment variables. Fails fast at startup.
 * Error messages name the variable and the rule, never the value (values may be secrets).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ConfigError(problems);
  }
  const e = result.data;
  return Object.freeze({
    nodeEnv: e.NODE_ENV,
    isProduction: e.NODE_ENV === "production",
    port: e.API_PORT,
    logLevel: e.LOG_LEVEL,
    corsOrigins: Object.freeze(e.WEB_ORIGIN.split(",").map((o) => o.trim())),
    trustProxyHops: e.TRUST_PROXY_HOPS,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    jsonBodyLimit: e.JSON_BODY_LIMIT,
    publicWebUrl: e.PUBLIC_WEB_URL.replace(/\/+$/, ""),
    auth: Object.freeze({
      jwtSigningKeyPem: Buffer.from(e.JWT_SIGNING_KEY, "base64").toString("utf8"),
      jwtKeyId: e.JWT_KEY_ID,
      accessTokenTtlSeconds: e.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlDays: e.REFRESH_TOKEN_TTL_DAYS,
      sessionAbsoluteDays: e.SESSION_ABSOLUTE_DAYS,
      refreshReuseGraceSeconds: e.REFRESH_REUSE_GRACE_SECONDS,
      passwordPepper: Buffer.from(e.PASSWORD_PEPPER, "base64"),
      loginMaxPerEmail: e.LOGIN_MAX_ATTEMPTS_PER_EMAIL,
      loginMaxPerIp: e.LOGIN_MAX_ATTEMPTS_PER_IP,
      rateWindowSeconds: e.AUTH_RATE_WINDOW_SECONDS,
      lockoutThreshold: e.LOCKOUT_THRESHOLD,
    }),
    email: Object.freeze({ transport: e.EMAIL_TRANSPORT, from: e.EMAIL_FROM, resendApiKey: e.RESEND_API_KEY ?? null }),
    salesEmail: e.SALES_EMAIL ?? null,
    razorpay: e.RAZORPAY_KEY_ID && e.RAZORPAY_KEY_SECRET ? { keyId: e.RAZORPAY_KEY_ID, keySecret: e.RAZORPAY_KEY_SECRET, webhookSecret: e.RAZORPAY_WEBHOOK_SECRET ?? null } : null,
    rateLimitPrefix: e.RATE_LIMIT_PREFIX,
    mfa: Object.freeze({ encryptionKey: Buffer.from(e.MFA_ENCRYPTION_KEY, "base64"), issuer: e.MFA_ISSUER }),
    consent: Object.freeze({ subjectRefKey: Buffer.from(e.SUBJECT_REF_KEY, "base64") }),
    dsrEvidence: Object.freeze({
      directory: path.resolve(e.DSR_EVIDENCE_DIR),
      encryptionKeyBase64: e.DSR_EVIDENCE_KEY,
    }),
  });
}
