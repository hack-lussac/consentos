import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Actor } from "./auditpack.service.js";
import type { AuditProgrammeService } from "./audit-programme.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const iso = z.string().datetime({ offset: true }).nullable();
const planBody = z.strictObject({
  title: z.string().trim().min(3).max(200), scope: z.string().trim().max(3000).default(""), auditor: z.string().trim().max(200).default(""),
  plannedFor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null), status: z.enum(["PLANNED", "IN_PROGRESS", "DONE", "CANCELLED"]).default("PLANNED"), summary: z.string().trim().max(3000).default(""),
});
const findingBody = z.strictObject({
  planId: z.string().uuid().nullable().default(null), title: z.string().trim().min(3).max(200), detail: z.string().trim().max(3000).default(""), area: z.string().trim().max(120).default(""),
  severity: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"), owner: z.string().uuid().nullable().default(null), dueAt: iso.default(null),
  status: z.enum(["OPEN", "IN_PROGRESS", "FIXED", "VERIFIED", "WAIVED"]).default("OPEN"), correctiveAction: z.string().trim().max(3000).default(""), verificationNote: z.string().trim().max(2000).default(""),
});
const findingQuery = z.object({ planId: z.string().uuid().optional() });

/** Audit plans and findings under /organizations/:orgId/audit-programme. Reading needs compliance:read, changing needs compliance:manage. */
export function auditProgrammeRouter(d: { service: AuditProgrammeService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const read = [d.authenticate, orgContext(d.resolver), requirePermission("compliance:read")] as const;
  const write = [d.authenticate, orgContext(d.resolver), requirePermission("compliance:manage")] as const;
  const base = "/organizations/:orgId/audit-programme";
  r.get(`${base}/plans`, ...read, validate({ params: orgParams }), async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json({ data: await d.service.listPlans(req.org!.orgId, actor(req)) }); } catch (e) { next(e); }
  });
  r.post(`${base}/plans`, ...write, validate({ params: orgParams, body: planBody }), async (req, res, next) => {
    try { res.status(201).json(await d.service.savePlan(req.org!.orgId, actor(req), null, req.body)); } catch (e) { next(e); }
  });
  r.put(`${base}/plans/:id`, ...write, validate({ params: idParams, body: planBody }), async (req, res, next) => {
    try { res.json(await d.service.savePlan(req.org!.orgId, actor(req), String(req.params.id), req.body)); } catch (e) { next(e); }
  });
  r.get(`${base}/findings`, ...read, validate({ params: orgParams, query: findingQuery }), async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json(await d.service.listFindings(req.org!.orgId, actor(req), (req.query as { planId?: string }).planId)); } catch (e) { next(e); }
  });
  r.post(`${base}/findings`, ...write, validate({ params: orgParams, body: findingBody }), async (req, res, next) => {
    try { res.status(201).json(await d.service.saveFinding(req.org!.orgId, actor(req), null, req.body)); } catch (e) { next(e); }
  });
  r.put(`${base}/findings/:id`, ...write, validate({ params: idParams, body: findingBody }), async (req, res, next) => {
    try { res.json(await d.service.saveFinding(req.org!.orgId, actor(req), String(req.params.id), req.body)); } catch (e) { next(e); }
  });
  return r;
}
