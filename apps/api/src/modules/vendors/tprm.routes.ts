import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { CONTRACT_KINDS, CRITICALITY, FINDING_STATUS, SEVERITIES, type VendorTprmService } from "./tprm.service.js";
import type { Actor } from "./vendor.service.js";

const org = z.object({ orgId: z.string().uuid() });
const one = org.extend({ id: z.string().uuid() });
const sub = (k: string) => one.extend({ [k]: z.string().uuid() });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();
const finding = z.strictObject({ title: z.string().trim().min(1).max(200), severity: z.enum(SEVERITIES), rootCause: z.string().max(1000).optional(), actionPlan: z.string().max(2000).optional(), owner: z.string().uuid().nullable().optional(), targetDate: date });
const findingPatch = z.strictObject({ title: z.string().trim().min(1).max(200).optional(), severity: z.enum(SEVERITIES).optional(), status: z.enum(FINDING_STATUS).optional(), rootCause: z.string().max(1000).optional(), actionPlan: z.string().max(2000).optional(), owner: z.string().uuid().nullable().optional(), targetDate: date, closureNote: z.string().max(1000).optional(), acceptedReason: z.string().max(1000).optional() });
const contract = z.strictObject({
  kind: z.enum(CONTRACT_KINDS), title: z.string().trim().min(1).max(200), version: z.string().max(30).optional(), signedAt: date, expiresAt: date, autoRenews: z.boolean().optional(), status: z.enum(["DRAFT", "ACTIVE", "TERMINATED"]).optional(),
  hasDataClause: z.boolean().optional(), hasAuditRight: z.boolean().optional(), hasTerminationClause: z.boolean().optional(), breachNoticeHours: z.number().int().min(1).max(8760).nullable().optional(), documentUrl: z.string().max(500).optional(), notes: z.string().max(1000).optional(),
});

/** Vendor risk management routes. Reading needs compliance:read; changing needs compliance:manage. */
export function vendorTprmRouter(d: { service: VendorTprmService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const p = (req: Request) => req.params as Record<string, string>;
  const h = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => { try { res.status(status).json(await fn(req)); } catch (e) { next(e); } };
  const v = "/organizations/:orgId/vendors/:id";
  const s = d.service;

  r.get("/organizations/:orgId/vendor-risk/dashboard", ...read, validate({ params: org }), h((req) => s.dashboard(req.org!, actor(req))));
  r.get("/organizations/:orgId/vendor-risk/:what.csv", ...read, validate({ params: org.extend({ what: z.enum(["findings", "contracts", "subprocessors", "register"]) }) }), async (req, res, next) => {
    try {
      const what = p(req).what as "findings" | "contracts" | "subprocessors" | "register";
      res.set({ "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="vendor-${what}.csv"`, "cache-control": "no-store" }).send(await s.csv(req.org!, actor(req), what));
    } catch (e) { next(e); }
  });
  r.get(`${v}/profile`, ...read, validate({ params: one }), h((req) => s.profile(req.org!, actor(req), p(req).id!)));
  r.put(`${v}/criticality`, ...manage, validate({ params: one, body: z.strictObject({ criticality: z.enum(CRITICALITY) }) }), h((req) => s.setCriticality(req.org!, actor(req), p(req).id!, req.body.criticality)));

  r.post(`${v}/findings`, ...manage, validate({ params: one, body: finding }), h((req) => s.addFinding(req.org!, actor(req), p(req).id!, req.body), 201));
  r.patch(`${v}/findings/:fid`, ...manage, validate({ params: sub("fid"), body: findingPatch }), h((req) => s.updateFinding(req.org!, actor(req), p(req).id!, p(req).fid!, req.body)));
  r.delete(`${v}/findings/:fid`, ...manage, validate({ params: sub("fid") }), async (req, res, next) => { try { await s.deleteFinding(req.org!, actor(req), p(req).id!, p(req).fid!); res.status(204).end(); } catch (e) { next(e); } });

  r.post(`${v}/contracts`, ...manage, validate({ params: one, body: contract }), h((req) => s.saveContract(req.org!, actor(req), p(req).id!, null, req.body), 201));
  r.put(`${v}/contracts/:cid`, ...manage, validate({ params: sub("cid"), body: contract }), h((req) => s.saveContract(req.org!, actor(req), p(req).id!, p(req).cid!, req.body)));
  r.delete(`${v}/contracts/:cid`, ...manage, validate({ params: sub("cid") }), async (req, res, next) => { try { await s.deleteContract(req.org!, actor(req), p(req).id!, p(req).cid!); res.status(204).end(); } catch (e) { next(e); } });

  r.post(`${v}/subprocessors`, ...manage, validate({ params: one, body: z.strictObject({ name: z.string().trim().min(1).max(120), service: z.string().max(300).optional(), country: z.string().max(60).optional(), dataAccess: z.string().max(300).optional() }) }), h((req) => s.addSub(req.org!, actor(req), p(req).id!, req.body), 201));
  r.post(`${v}/subprocessors/:sid/decision`, ...manage, validate({ params: sub("sid"), body: z.strictObject({ status: z.enum(["APPROVED", "REJECTED", "PENDING"]) }) }), h(async (req) => { await s.decideSub(req.org!, actor(req), p(req).id!, p(req).sid!, req.body.status); return { ok: true }; }));
  r.delete(`${v}/subprocessors/:sid`, ...manage, validate({ params: sub("sid") }), async (req, res, next) => { try { await s.deleteSub(req.org!, actor(req), p(req).id!, p(req).sid!); res.status(204).end(); } catch (e) { next(e); } });

  r.post(`${v}/approvals`, ...manage, validate({ params: one }), h((req) => s.startApproval(req.org!, actor(req), p(req).id!), 201));
  r.post(`${v}/approvals/:aid/decision`, ...read, validate({ params: sub("aid"), body: z.strictObject({ decision: z.enum(["APPROVED", "REJECTED"]), comment: z.string().max(1000).optional() }) }), h((req) => s.decide(req.org!, actor(req), p(req).id!, p(req).aid!, req.body)));
  r.put(`${v}/offboarding`, ...manage, validate({ params: one, body: z.record(z.string(), z.boolean()) }), h((req) => s.offboard(req.org!, actor(req), p(req).id!, req.body)));
  return r;
}
