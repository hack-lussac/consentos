import { Router, type Request, type RequestHandler } from "express";
import { scannerStatus } from "../../common/scan.js";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { STEPS, type VendorControlsService } from "./controls.service.js";
import type { Actor } from "./vendor.service.js";

const org = z.object({ orgId: z.string().uuid() });
const one = org.extend({ id: z.string().uuid() });

/** Approvers, links to the records of processing, and PDF reports. */
export function vendorControlsRouter(d: { service: VendorControlsService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const roles = [d.authenticate, inOrg, requirePermission("role:manage")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const p = (req: Request) => req.params as Record<string, string>;
  const h = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => { try { res.status(status).json(await fn(req)); } catch (e) { next(e); } };
  const done = (fn: (req: Request) => Promise<unknown>): RequestHandler => async (req, res, next) => { try { await fn(req); res.status(204).end(); } catch (e) { next(e); } };
  const pdf = (name: (req: Request) => string, make: (req: Request) => Promise<Buffer>): RequestHandler => async (req, res, next) => {
    try { res.set({ "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name(req)}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).send(await make(req)); } catch (e) { next(e); }
  };
  const s = d.service, v = "/organizations/:orgId/vendors/:id";
  r.get("/organizations/:orgId/vendor-risk/approvers", ...read, validate({ params: org }), h((req) => s.approvers(req.org!, actor(req))));
  r.get("/organizations/:orgId/vendor-risk/scanner", ...read, validate({ params: org }), h(() => scannerStatus()));
  r.put("/organizations/:orgId/vendor-risk/approvers/:step", ...roles, validate({ params: org.extend({ step: z.enum(STEPS) }), body: z.strictObject({ userIds: z.array(z.string().uuid()).max(20) }) }), h((req) => s.setApprovers(req.org!, actor(req), p(req).step!, req.body.userIds)));
  r.put("/organizations/:orgId/vendor-risk/separation", ...roles, validate({ params: org, body: z.strictObject({ on: z.boolean() }) }), h((req) => s.setSeparation(req.org!, actor(req), req.body.on)));
  r.get("/organizations/:orgId/vendor-risk/unregistered", ...read, validate({ params: org }), h((req) => s.unregistered(req.org!, actor(req))));
  r.get(`${v}/data-links`, ...read, validate({ params: one }), h((req) => s.dataLinks(req.org!, actor(req), p(req).id!)));
  r.post(`${v}/data-links`, ...manage, validate({ params: one, body: z.strictObject({ activityId: z.string().uuid() }) }), done((req) => s.link(req.org!, actor(req), p(req).id!, req.body.activityId)));
  r.delete(`${v}/data-links/:aid`, ...manage, validate({ params: one.extend({ aid: z.string().uuid() }) }), done((req) => s.unlink(req.org!, actor(req), p(req).id!, p(req).aid!)));
  r.get("/organizations/:orgId/vendor-risk/report.pdf", ...read, validate({ params: org }), pdf(() => "vendor-risk-report.pdf", (req) => s.orgPdf(req.org!, actor(req))));
  r.get(`${v}/report.pdf`, ...read, validate({ params: one }), pdf((req) => `vendor-${p(req).id!.slice(0, 8)}.pdf`, (req) => s.vendorPdf(req.org!, actor(req), p(req).id!)));
  return r;
}
