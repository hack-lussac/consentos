import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { RateLimitedError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { rateKey, truncateIp, type RateLimiter } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { TrustCenterService } from "./trust.service.js";

const text = (max: number) => z.string().trim().max(max).refine((v) => !v.includes("\0"), "Text contains an invalid character.");
const orgP = z.object({ orgId: z.string().uuid() });
const body = z.strictObject({
  enabled: z.boolean(), headline: text(120).default(""), about: text(1500).default(""),
  contactEmail: text(254).refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email address.").default(""),
  officerName: text(120).default(""), rightsWebsiteId: z.string().uuid().nullable().default(null),
  vendorIds: z.array(z.string().uuid()).max(500).default([]), documentIds: z.array(z.string().uuid()).max(500).default([]),
});
const slugP = z.object({ slug: z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9-]+$/) });

/** Staff side: set up what the Trust Center shows. */
export function trustRouter(d: { svc: TrustCenterService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const a = (req: Parameters<RequestHandler>[0]) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const guard = (p: Parameters<typeof requirePermission>[0]) => [d.authenticate, orgContext(d.resolver), requirePermission(p)];
  r.get("/organizations/:orgId/trust-center", ...guard("compliance:read"), validate({ params: orgP }), async (req, res) => { res.json(await d.svc.get(req.org!, a(req))); });
  r.put("/organizations/:orgId/trust-center", ...guard("compliance:manage"), validate({ params: orgP, body }), async (req, res) => { res.json(await d.svc.save(req.org!, a(req), req.body)); });
  return r;
}

/** Public side (mounted at /public/v1): anyone can read a published page. Rate limited, never cached by shared caches for long. */
export function trustPublicRouter(d: { svc: TrustCenterService; limiter: RateLimiter }): Router {
  const r = Router();
  const limit = (bucket: string, max: number): RequestHandler => async (req, _res, next) => {
    try {
      const res = await d.limiter.hit(rateKey("public", bucket, truncateIp(req.ip) ?? "?"), max, 60);
      if (!res.allowed) return next(new RateLimitedError(res.retryAfterSeconds));
      next();
    } catch (err) { next(err); }
  };
  r.get("/trust/:slug", limit("trust-page", 120), validate({ params: slugP }), async (req, res) => {
    res.set("Cache-Control", "public, max-age=60");
    res.json(await d.svc.page(req.params.slug as string));
  });
  r.get("/trust/:slug/documents/:id", limit("trust-download", 30), validate({ params: slugP.extend({ id: z.string().uuid() }) }), async (req, res) => {
    const f = await d.svc.download(req.params.slug as string, req.params.id as string);
    res.set({ "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${f.fileName.replace(/[^A-Za-z0-9._ -]/g, "_")}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" }).send(f.content);
  });
  return r;
}
