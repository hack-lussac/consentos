import express, { Router, type RequestHandler } from "express";
import { z } from "zod";
import { RateLimitedError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { rateKey, truncateIp, type RateLimiter } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { purposeKey } from "./schemas.js";
import type { ConsentQrService } from "./qr.service.js";

const text = (max: number) => z.string().trim().max(max).refine((v) => !v.includes("\0"), "Text contains an invalid character.");
const orgP = z.object({ orgId: z.string().uuid() });
const idP = orgP.extend({ id: z.string().uuid() });
const createBody = z.strictObject({ websiteId: z.string().uuid(), name: text(80).pipe(z.string().min(1, "Give the code a name")), place: text(80).default(""), intro: text(300).default("") });
const updateBody = z.strictObject({ name: text(80).pipe(z.string().min(1)).optional(), place: text(80).optional(), intro: text(300).optional(), status: z.enum(["active", "revoked"]).optional() })
  .refine((b) => Object.keys(b).length > 0, "Nothing to change.");
const codeP = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{20,40}$/) });
const answerBody = z.strictObject({
  decisions: z.array(z.strictObject({ purpose: purposeKey, action: z.enum(["grant", "deny", "withdraw"]) })).min(1).max(30),
  contact: text(120).refine((v) => v === "" || v.length >= 3, "Enter at least 3 characters, or leave it empty.").optional(),
  visitorId: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/).optional(),
});

/** Staff side: create, rename and switch off QR codes. */
export function consentQrRouter(d: { svc: ConsentQrService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const a = (req: Parameters<RequestHandler>[0]) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const guard = (p: Parameters<typeof requirePermission>[0]) => [d.authenticate, orgContext(d.resolver), requirePermission(p)];
  const base = "/organizations/:orgId/consent-qr";
  r.get(base, ...guard("website:read"), validate({ params: orgP }), async (req, res) => { res.json(await d.svc.list(req.org!, a(req))); });
  r.post(base, ...guard("website:manage"), validate({ params: orgP, body: createBody }), async (req, res) => { res.status(201).json(await d.svc.create(req.org!, a(req), req.body)); });
  r.patch(`${base}/:id`, ...guard("website:manage"), validate({ params: idP, body: updateBody }), async (req, res) => { res.json(await d.svc.update(req.org!, a(req), req.params.id as string, req.body)); });
  return r;
}

/** Public side (mounted at /public/v1): the scan page reads and answers. Rate limited per code and per address. */
export function consentQrPublicRouter(d: { svc: ConsentQrService; limiter: RateLimiter }): Router {
  const r = Router();
  const limit = (bucket: string, max: number): RequestHandler => async (req, _res, next) => {
    try {
      const res = await d.limiter.hit(rateKey("public", bucket, String(req.params.code), truncateIp(req.ip) ?? "?"), max, 60);
      if (!res.allowed) return next(new RateLimitedError(res.retryAfterSeconds));
      next();
    } catch (err) { next(err); }
  };
  r.get("/qr/:code", limit("qr-page", 60), validate({ params: codeP }), async (req, res) => {
    res.set("Cache-Control", "no-store").json(await d.svc.page(req.params.code as string));
  });
  r.post("/qr/:code/consents", express.json({ limit: "8kb", strict: true }), limit("qr-answer", 20), validate({ params: codeP, body: answerBody }), async (req, res) => {
    const b = req.body as z.infer<typeof answerBody>;
    res.set("Cache-Control", "no-store").status(201).json(await d.svc.answer(req.params.code as string, { decisions: b.decisions, contact: b.contact || undefined, visitorId: b.visitorId }, { requestId: req.requestId, ip: truncateIp(req.ip) }));
  });
  return r;
}
