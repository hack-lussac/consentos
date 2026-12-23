import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { OUTCOMES } from "./grievance.js";
import type { Actor, GrievanceService } from "./grievance.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const body = z.strictObject({
  category: z.string().trim().max(60).default(""), outcome: z.enum(OUTCOMES).default("NONE"), outcomeNote: z.string().trim().max(3000).default(""),
  boardEscalatedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null), boardReference: z.string().trim().max(120).default(""),
});

/** The grievance queue under /organizations/:orgId/privacy/grievances. Reading needs privacy_ops:read, changing needs privacy_ops:manage. */
export function grievanceRouter(d: { service: GrievanceService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const read = [d.authenticate, orgContext(d.resolver), requirePermission("privacy_ops:read")] as const;
  const write = [d.authenticate, orgContext(d.resolver), requirePermission("privacy_ops:manage")] as const;
  const base = "/organizations/:orgId/privacy/grievances";
  r.get(base, ...read, validate({ params: orgParams }), async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json(await d.service.list(req.org!.orgId, actor(req))); } catch (e) { next(e); }
  });
  r.post(`${base}/:id/acknowledge`, ...write, validate({ params: idParams }), async (req, res, next) => {
    try { res.json(await d.service.acknowledge(req.org!.orgId, actor(req), String(req.params.id))); } catch (e) { next(e); }
  });
  r.put(`${base}/:id`, ...write, validate({ params: idParams, body }), async (req, res, next) => {
    try { res.json(await d.service.save(req.org!.orgId, actor(req), String(req.params.id), req.body)); } catch (e) { next(e); }
  });
  return r;
}
