import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import { breachReport } from "./breach-report.js";

export function breachReportRouter(d: { db: Db; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  r.get("/organizations/:orgId/breaches/:breachId/report", d.authenticate, orgContext(d.resolver), requirePermission("compliance:read"),
    validate({ params: z.object({ orgId: z.string().uuid(), breachId: z.string().uuid() }) }), async (req, res, next) => {
      try { res.json(await breachReport(d.db, req.org!.orgId, req.auth!.userId, req.params.breachId as string)); } catch (e) { next(e); }
    });
  return r;
}
