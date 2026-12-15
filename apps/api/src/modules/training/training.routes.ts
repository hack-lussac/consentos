import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { KINDS, type Actor, type ItemInput, type TrainingService } from "./training.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const quiz = z.array(z.strictObject({ q: z.string().max(300), options: z.array(z.string().max(200)).min(2).max(5), correct: z.number().int().min(0).max(4), why: z.string().max(300).optional() })).max(20);
const itemBody = z.strictObject({
  kind: z.enum(KINDS).optional(), title: z.string().trim().max(160).optional(), summary: z.string().max(500).optional(), body: z.string().max(40_000).optional(), linkUrl: z.string().max(500).optional(),
  quiz: quiz.optional(), passMark: z.number().int().min(1).max(100).optional(), recurrenceMonths: z.number().int().min(1).max(60).nullable().optional(), dueDays: z.number().int().min(1).max(180).optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(), newVersion: z.boolean().optional(),
});

/**
 * Policies and training under /organizations/:orgId/training. Every member can see and sign their own list ("mine").
 * Reading the whole picture needs compliance:read; creating items, reminding and exports need compliance:manage.
 */
export function trainingRouter(d: { service: TrainingService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const member = [d.authenticate, inOrg];
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const base = "/organizations/:orgId/training";
  const h = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => { try { res.status(status).json(await fn(req)); } catch (e) { next(e); } };
  const id = (req: Request) => (req.params as { id: string }).id;

  r.get(`${base}/mine`, ...member, validate({ params: orgParams }), h((req) => d.service.mine(req.org!, actor(req))));
  r.post(`${base}/mine/:id/complete`, ...member, validate({ params: idParams, body: z.strictObject({ confirm: z.boolean(), answers: z.array(z.number().int().min(0).max(4)).max(20).optional() }) }),
    h((req) => d.service.complete(req.org!, actor(req), id(req), req.body)));

  r.get(`${base}/items`, ...read, validate({ params: orgParams }), h((req) => d.service.items(req.org!, actor(req))));
  r.post(`${base}/items`, ...manage, validate({ params: orgParams, body: itemBody }), h((req) => d.service.create(req.org!, actor(req), req.body as ItemInput), 201));
  r.post(`${base}/starter`, ...manage, validate({ params: orgParams }), h((req) => d.service.addStarters(req.org!, actor(req)), 201));
  r.patch(`${base}/items/:id`, ...manage, validate({ params: idParams, body: itemBody }), h((req) => d.service.update(req.org!, actor(req), id(req), req.body as ItemInput)));
  r.delete(`${base}/items/:id`, ...manage, validate({ params: idParams }), async (req, res, next) => { try { await d.service.remove(req.org!, actor(req), id(req)); res.status(204).end(); } catch (e) { next(e); } });
  r.get(`${base}/items/:id/people`, ...read, validate({ params: idParams }), h((req) => d.service.people(req.org!, actor(req), id(req))));
  r.post(`${base}/items/:id/remind`, ...manage, validate({ params: idParams }), h((req) => d.service.remindNow(req.org!, actor(req), id(req))));
  r.get(`${base}/log.csv`, ...read, validate({ params: orgParams }), async (req, res, next) => {
    try {
      const csv = await d.service.logCsv(req.org!, actor(req));
      res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="sign-off-log.csv"', "Cache-Control": "no-store" }).send(String.fromCharCode(0xfeff) + csv);
    } catch (e) { next(e); }
  });
  return r;
}
