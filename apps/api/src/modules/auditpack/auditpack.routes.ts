import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Actor, AuditPackService } from "./auditpack.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const query = z.object({ period: z.enum(["3m", "6m", "12m"]).optional() });

/** GET /organizations/:orgId/audit-pack?period=3m|6m|12m: the evidence summary (needs compliance:read). */
export function auditPackRouter(d: { service: AuditPackService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  r.get("/organizations/:orgId/audit-pack", d.authenticate, orgContext(d.resolver), requirePermission("compliance:read"), validate({ params: orgParams, query }), async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json(await d.service.build(req.org!, actor(req), (req.query as { period?: "3m" | "6m" | "12m" }).period ?? "12m")); } catch (e) { next(e); }
  });
  return r;
}
