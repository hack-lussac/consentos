import { Router, type RequestHandler } from "express";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { PlanService } from "./plans.service.js";

/** Public: GET /plans (the pricing page). */
export function plansPublicRouter(svc: PlanService): Router {
  const r = Router();
  r.get("/plans", async (_req, res, next) => {
    try { res.set("Cache-Control", "public, max-age=300").json(await svc.catalog()); } catch (e) { next(e); }
  });
  return r;
}

/** Signed in: GET /organizations/:orgId/plan (the Plan page). */
export function plansRouter(d: { svc: PlanService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  r.get("/organizations/:orgId/plan", d.authenticate, orgContext(d.resolver), requirePermission("organization:read"), async (req, res, next) => {
    try { res.json(await d.svc.forOrganization(String(req.params.orgId), req.auth!.userId)); } catch (e) { next(e); }
  });
  return r;
}
