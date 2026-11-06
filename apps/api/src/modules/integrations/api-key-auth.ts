import { createHash } from "node:crypto";
import type { Request, RequestHandler } from "express";
import { withTenant, type Db } from "../../database/index.js";
import { rateKey, type RateLimiter } from "../auth/index.js";
import { OrganizationSuspendedError } from "../permissions/index.js";

export type ApiKeyPrincipal = { organizationId: string; apiKeyId: string; scopes: string[] };
export type ApiKeyRequest = Request & {
  apiKeyPrincipal?: ApiKeyPrincipal;
};

type Lookup = { id: string; organization_id: string; scopes: string[]; expires_at: Date | null; revoked_at: Date | null };

/** Bearer API-key authentication for machine-to-machine routes. */
export function apiKeyAuthentication(db: Db, requiredScope?: string, limiter?: RateLimiter): RequestHandler {
  return async (req, res, next) => {
    try {
      if (limiter) {
        const ipLimit = await limiter.hit(rateKey("machine-api-ip", req.ip ?? "unknown"), 1200, 60);
        if (!ipLimit.allowed) { res.set("Retry-After", String(ipLimit.retryAfterSeconds)); return res.status(429).json({ error: { code: "rate_limited", message: "Machine API rate limit exceeded." } }); }
      }
      const match = /^Bearer (cos_live_[A-Za-z0-9_-]{32,})$/.exec(req.header("authorization") ?? "");
      if (!match) return res.status(401).json({ error: { code: "invalid_api_key", message: "A valid API key is required." } });
      const digest = createHash("sha256").update(match[1]!).digest("hex");
      const rows = await db.$queryRaw<Lookup[]>`SELECT * FROM lookup_api_key(${digest})`;
      const key = rows[0];
      if (!key || key.revoked_at || (key.expires_at && key.expires_at <= new Date())) return res.status(401).json({ error: { code: "invalid_api_key", message: "The API key is invalid, expired or revoked." } });
      if (requiredScope && !key.scopes.includes(requiredScope)) return res.status(403).json({ error: { code: "insufficient_scope", message: `Missing required scope: ${requiredScope}` } });
      if (limiter) {
        const limit = await limiter.hit(rateKey("machine-api", key.id), 600, 60);
        if (!limit.allowed) { res.set("Retry-After", String(limit.retryAfterSeconds)); return res.status(429).json({ error: { code: "rate_limited", message: "API key rate limit exceeded." } }); }
      }
      await withTenant(db, { organizationId: key.organization_id, userId: null }, async tx => {
        const organization = await tx.organization.findUnique({
          where: { id: key.organization_id },
          select: { status: true },
        });

        if (organization?.status !== "active") {
          throw new OrganizationSuspendedError();
        }

        await tx.apiKey.update({
          where: { id: key.id },
          data: { lastUsedAt: new Date() },
        });
      });
      (req as ApiKeyRequest).apiKeyPrincipal = { organizationId: key.organization_id, apiKeyId: key.id, scopes: key.scopes };
      return next();
    } catch (error) { return next(error); }
  };
}
