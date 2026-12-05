import express, { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ForbiddenError, RateLimitedError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { rateKey, truncateIp, type RateLimiter } from "../auth/index.js";
import { WebsiteUnavailableError, type ConsentService } from "./consent.service.js";
import { publicConsentBody } from "./schemas.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's official augmentation point
  namespace Express {
    interface Request {
      site?: { organizationId: string; websiteId: string; name: string; origins: Set<string> };
    }
  }
}

/**
 * Public consent collection API, called by websites (the SDK in Phase 3).
 *  - The website key in the path is public; it identifies a website and grants NOTHING else.
 *  - CORS is per website: only its registered origins may call it from a browser.
 *  - Writes require an allowed Origin; IDs written here live in the "visitor" namespace only.
 *  - Rate limited per key + client IP before any database work.
 */
export function publicConsentRouter(d: { svc: ConsentService; limiter: RateLimiter }): Router {
  const r = Router();
  const keyParam = z.object({ publicKey: z.string().max(120) });

  const limit =
    (bucket: string, max: number): RequestHandler =>
    async (req, _res, next) => {
      try {
        const res = await d.limiter.hit(
          rateKey("public", bucket, String(req.params.publicKey), truncateIp(req.ip) ?? "?"),
          max,
          60,
        );
        if (!res.allowed) return next(new RateLimitedError(res.retryAfterSeconds));
        next();
      } catch (err) {
        next(err);
      }
    };
  const resolve: RequestHandler = async (req, _res, next) => {
    try {
      const site = await d.svc.resolvePublicKey(String(req.params.publicKey));
      if (!site) return next(new WebsiteUnavailableError());
      req.site = site;
      next();
    } catch (err) {
      next(err);
    }
  };
  /** Echo the Origin only if registered for this website; never "*", never credentials. */
  const cors: RequestHandler = (req, res, next) => {
    const origin = req.get("origin");
    res.vary("Origin");
    if (origin && req.site!.origins.has(origin)) {
      res.set({
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "600",
      });
    }
    if (req.method === "OPTIONS")
      return origin && req.site!.origins.has(origin)
        ? void res.status(204).end()
        : next(new ForbiddenError("Origin not allowed for this website."));
    next();
  };
  const requireAllowedOrigin: RequestHandler = (req, _res, next) => {
    const origin = req.get("origin");
    next(
      origin && req.site!.origins.has(origin) ? undefined : new ForbiddenError("Origin not allowed for this website."),
    );
  };

  r.get("/receipt-keys", async (_req, res) => {
    res.set("Cache-Control", "public, max-age=3600").json(await d.svc.jwks());
  });
  r.options(
    "/w/:publicKey/:rest",
    validate({ params: keyParam.extend({ rest: z.string() }) }),
    limit("preflight", 120),
    resolve,
    cors,
  );
  r.get(
    "/w/:publicKey/config",
    validate({ params: keyParam }),
    limit("config", 120),
    resolve,
    cors,
    async (req, res) => {
      res
        .set("Cache-Control", "public, max-age=60")
        .json(await d.svc.publicConfig(req.site!.organizationId, req.site!.websiteId));
    },
  );
  /** The website's cookie list (from the cookie scanner), for cookie policies and SDK cookie cleanup. */
  r.get(
    "/w/:publicKey/cookies",
    validate({ params: keyParam }),
    limit("cookies", 60),
    resolve,
    cors,
    async (req, res) => {
      res
        .set("Cache-Control", "public, max-age=300")
        .json({
          website: { name: req.site!.name },
          cookies: await d.svc.publicCookies(req.site!.organizationId, req.site!.websiteId),
        });
    },
  );
  r.post(
    "/w/:publicKey/consents",
    express.json({ limit: "16kb", strict: true }),
    validate({ params: keyParam }),
    limit("consent", 30),
    resolve,
    cors,
    requireAllowedOrigin,
    validate({ body: publicConsentBody }),
    async (req: Request, res) => {
      const b = req.body;
      const result = await d.svc.record(
        req.site!.organizationId,
        { userId: null, requestId: req.requestId, ip: null },
        {
          websiteId: req.site!.websiteId,
          subjectKind: "visitor",
          subjectRef: b.subjectRef,
          decisions: b.decisions,
          method: b.method,
          jurisdiction: b.jurisdiction ?? null,
          sdkVersion: b.sdkVersion ?? null,
          clientIp: truncateIp(req.ip),
        },
      );
      res.status(201).json({
        recorded: result.recorded.map(({ purpose, action, eventId }) => ({ purpose, action, eventId })),
        receipt: result.receipt,
      });
    },
  );
  return r;
}
