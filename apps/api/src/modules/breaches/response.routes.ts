import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import type { Actor } from "./breach.service.js";
import { ACTION_KINDS, ACTION_STATUSES, VENDOR_ROLES, type BreachResponseService } from "./response.service.js";
import { breachReport } from "./breach-report.js";
import { breachPdf } from "./response.pdf.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ breachId: z.string().uuid() });
const iso = z.string().trim().min(10).max(40);
const addBody = z.strictObject({
  kind: z.enum(ACTION_KINDS), title: z.string().trim().min(3).max(200), detail: z.string().max(2000).optional(),
  ownerUserId: z.string().uuid().nullable().optional(), dueAt: iso.nullable().optional(),
});
const editBody = z.strictObject({
  title: z.string().trim().min(3).max(200).optional(), detail: z.string().max(2000).optional(), ownerUserId: z.string().uuid().nullable().optional(),
  dueAt: iso.nullable().optional(), status: z.enum(ACTION_STATUSES).optional(), doneNote: z.string().max(2000).optional(),
});
const vendorBody = z.strictObject({ vendorId: z.string().uuid(), role: z.enum(VENDOR_ROLES), note: z.string().max(1000).optional() });

/** Response plan and vendors for a breach: reading needs compliance:read, changing needs compliance:manage. */
export function breachResponseRouter(d: { service: BreachResponseService; db: Db; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const b = "/organizations/:orgId/breaches/:breachId";
  const h = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => {
    try { const out = await fn(req); if (status === 204) res.status(204).end(); else res.status(status).json(out); } catch (e) { next(e); }
  };
  const p = (req: Request) => req.params as { orgId: string; breachId: string; actionId?: string; vendorId?: string };

  r.get(`${b}/actions`, ...read, validate({ params: idParams }), h((req) => d.service.actions(p(req).orgId, actor(req), p(req).breachId)));
  r.post(`${b}/actions`, ...manage, validate({ params: idParams, body: addBody }), h((req) => d.service.addAction(p(req).orgId, actor(req), p(req).breachId, req.body), 201));
  r.patch(`${b}/actions/:actionId`, ...manage, validate({ params: idParams.extend({ actionId: z.string().uuid() }), body: editBody }), h((req) => d.service.updateAction(p(req).orgId, actor(req), p(req).breachId, p(req).actionId!, req.body)));
  r.delete(`${b}/actions/:actionId`, ...manage, validate({ params: idParams.extend({ actionId: z.string().uuid() }) }), h((req) => d.service.deleteAction(p(req).orgId, actor(req), p(req).breachId, p(req).actionId!), 204));
  r.get(`${b}/vendors`, ...read, validate({ params: idParams }), h((req) => d.service.vendors(p(req).orgId, actor(req), p(req).breachId)));
  r.post(`${b}/vendors`, ...manage, validate({ params: idParams, body: vendorBody }), h((req) => d.service.linkVendor(p(req).orgId, actor(req), p(req).breachId, req.body), 201));
  r.delete(`${b}/vendors/:vendorId`, ...manage, validate({ params: idParams.extend({ vendorId: z.string().uuid() }) }), h((req) => d.service.unlinkVendor(p(req).orgId, actor(req), p(req).breachId, p(req).vendorId!), 204));
  r.get("/organizations/:orgId/vendors/:vendorId/breaches", ...read, validate({ params: orgParams.extend({ vendorId: z.string().uuid() }) }), h((req) => d.service.forVendor(p(req).orgId, actor(req), p(req).vendorId!)));
  r.get(`${b}/report.pdf`, ...read, validate({ params: idParams }), async (req, res, next) => {
    try {
      const rep = await breachReport(d.db, p(req).orgId, req.auth!.userId, p(req).breachId);
      const name = `${rep.breach.reference}`.replace(/[^A-Za-z0-9_-]/g, "") || "breach";
      res.status(200).set({ "content-type": "application/pdf", "content-disposition": `attachment; filename="breach-${name}.pdf"`, "x-content-type-options": "nosniff", "cache-control": "no-store" }).send(breachPdf(rep));
    } catch (e) { next(e); }
  });
  return r;
}
