import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { RateLimitedError } from "../../common/errors.js";
import { rateKey, truncateIp, type RateLimiter } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import type { Actor, VendorService } from "./vendor.service.js";
import { VendorQuestionnaireService } from "./vendor-questionnaire.js";

const org = z.object({ orgId: z.string().uuid() });
const one = org.extend({ id: z.string().uuid() });
const tokenP = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{40,50}$/) });

export function vendorPlusRouter(d: { db: Db; vendors: VendorService; email?: EmailSender; publicWebUrl?: string; limiter: RateLimiter; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const svc = new VendorQuestionnaireService(d.db, d.vendors, { ...(d.email ? { email: d.email } : {}), ...(d.publicWebUrl ? { publicWebUrl: d.publicWebUrl } : {}) });
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const wrap = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => { try { res.status(status).json(await fn(req)); } catch (e) { next(e); } };
  const base = "/organizations/:orgId/vendors";
  r.get(`${base}-risk-report`, ...read, validate({ params: org }), wrap((req) => svc.report(req.org!, actor(req))));
  r.get(`${base}/:id/questionnaires`, ...read, validate({ params: one }), wrap(async (req) => ({ data: await svc.list(req.org!, actor(req), (req.params as { id: string }).id) })));
  r.post(`${base}/:id/questionnaires`, ...manage, validate({ params: one, body: z.strictObject({ to: z.string().max(254), days: z.number().int().min(3).max(60).default(21) }) }),
    wrap((req) => svc.send(req.org!, actor(req), (req.params as { id: string }).id, req.body.to, req.body.days), 201));
  r.delete(`${base}/:id/questionnaires/:qid`, ...manage, validate({ params: one.extend({ qid: z.string().uuid() }) }), async (req, res, next) => { try { await svc.revoke(req.org!, actor(req), (req.params as { qid: string }).qid); res.status(204).end(); } catch (e) { next(e); } });

  // Public: the vendor's own page. No account; the private link is the credential. Limited per address.
  const limit = (bucket: string, max: number): RequestHandler => async (req, _res, next) => {
    try { const x = await d.limiter.hit(rateKey("vq", bucket, truncateIp(req.ip) ?? "?"), max, 600); next(x.allowed ? undefined : new RateLimitedError(x.retryAfterSeconds)); } catch (e) { next(e); }
  };
  r.get("/public/vendor-questionnaire/:token", limit("open", 60), validate({ params: tokenP }), wrap((req) => svc.open((req.params as { token: string }).token)));
  r.post("/public/vendor-questionnaire/:token", limit("submit", 20), validate({ params: tokenP, body: z.object({ answers: z.record(z.string(), z.unknown()), by: z.string().max(120) }) }),
    wrap((req) => svc.submit((req.params as { token: string }).token, req.body.answers, req.body.by)));
  return r;
}
