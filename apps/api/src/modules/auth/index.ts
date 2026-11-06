// Public API of the auth module (ADR-0001). Other modules and the composition root import only from here.
import type { RequestHandler, Router } from "express";
import type { Logger } from "pino";
import type { Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import { AccessTokenService } from "./access-tokens.js";
import { AuthService, type AuthSettings } from "./auth.service.js";
import { authRouter } from "./auth.routes.js";
import { authenticate } from "./authenticate.js";
import { PasswordHasher } from "./crypto.js";
import { MfaService } from "./mfa.service.js";
import type { RateLimiter } from "./rate-limiter.js";
import { SecretBox } from "./secret-box.js";

export { AccessTokenService, InvalidAccessTokenError } from "./access-tokens.js";
export { AuthService } from "./auth.service.js";
export { MfaService } from "./mfa.service.js";
export { RedisRateLimiter, MemoryRateLimiter, rateKey, type RateLimiter } from "./rate-limiter.js";
export { REFRESH_COOKIE } from "./cookies.js";
export { generateOpaqueToken, hashToken } from "./crypto.js";
export { truncateIp } from "./client-info.js";
export { authOperations } from "./openapi.js";

export interface AuthModuleDeps {
  db: Db;
  logger: Logger;
  email: EmailSender;
  limiter: RateLimiter;
  signingKeyPem: string;
  keyId: string;
  accessTokenTtlSeconds: number;
  passwordPepper: Buffer;
  mfaEncryptionKey: Buffer;
  mfaIssuer: string;
  settings: AuthSettings;
  corsOrigins: readonly string[];
  now?: () => Date;
}

export interface AuthModule {
  router: Router;
  /** Middleware for any authenticated route in other modules. Sets req.auth. */
  authenticate: RequestHandler;
  service: AuthService;
  mfa: MfaService;
  accessTokens: AccessTokenService;
}

export function createAuthModule(d: AuthModuleDeps): AuthModule {
  const accessTokens = new AccessTokenService(d.signingKeyPem, d.keyId, d.accessTokenTtlSeconds);
  const passwords = new PasswordHasher(d.passwordPepper);
  const mfa = new MfaService(
    d.db,
    passwords,
    new SecretBox(d.mfaEncryptionKey),
    d.passwordPepper,
    d.limiter,
    d.email,
    d.logger,
    d.mfaIssuer,
    d.settings.rateWindowSeconds,
    d.now,
  );
  const service = new AuthService(d.db, passwords, accessTokens, d.limiter, d.email, d.logger, d.settings, mfa, d.now);
  const auth = authenticate(accessTokens, service);
  return {
    router: authRouter({ auth: service, mfa, authenticate: auth, corsOrigins: d.corsOrigins }),
    authenticate: auth,
    service,
    mfa,
    accessTokens,
  };
}
