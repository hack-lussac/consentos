import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { orgContext, type PermissionResolver } from "../permissions/index.js";
import { PERIODS, type Access, type AnalyticsService, type Period } from "./analytics.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const reportQuery = z.strictObject({
  days: z.coerce.number().int().refine((d) => (PERIODS as readonly number[]).includes(d), "Choose 7, 30, 90 or 365 days.").default(30),
  websiteId: z.string().uuid().optional(),
});

/**
 * Dashboard analytics under /organizations/:orgId/analytics. Any member can call these; each section of the
 * answer is only filled in for the areas the member's role can already read.
 */
export function analyticsRouter(d: { service: AnalyticsService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const member = [d.authenticate, orgContext(d.resolver)];
  const access = (req: Request): Access => {
    const p = req.org!.permissions as ReadonlySet<string>;
    return {
      consent: p.has("consent:read"), website: p.has("website:read"), requests: p.has("privacy_ops:read"),
      compliance: p.has("compliance:read"), members: p.has("member:read"),
    };
  };
  const b = "/organizations/:orgId/analytics";

  r.get(`${b}/report`, ...member, validate({ params: orgParams, query: reportQuery }), async (req, res, next) => {
    try {
      const q = res.locals.query as { days: Period; websiteId?: string };
      res.set("Cache-Control", "no-store");
      res.json(await d.service.report(req.params.orgId as string, { userId: req.auth!.userId }, access(req), q.days, q.websiteId ?? null));
    } catch (e) { next(e); }
  });
  r.get(`${b}/overview`, ...member, validate({ params: orgParams }), async (req, res, next) => {
    try {
      res.set("Cache-Control", "no-store");
      res.json(await d.service.overview(req.params.orgId as string, { userId: req.auth!.userId }, access(req)));
    } catch (e) { next(e); }
  });
  return r;
}
