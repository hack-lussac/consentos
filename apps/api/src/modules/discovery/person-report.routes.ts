import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { PersonReportService } from "./person-report.js";

export function personReportRouter(d: { service: PersonReportService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const guard = [d.authenticate, orgContext(d.resolver), requirePermission("privacy_ops:manage")];
  const actor = (req: Request) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  r.post(
    "/organizations/:orgId/person-report",
    ...guard,
    validate({
      params: z.object({ orgId: z.string().uuid() }),
      body: z.strictObject({ email: z.string().trim().max(254).optional(), phone: z.string().trim().max(30).optional() }).refine((b) => b.email || b.phone, "Enter an email address or a phone number."),
    }),
    async (req, res, next) => {
      try { res.set("Cache-Control", "no-store").json(await d.service.build(req.org!, actor(req), req.body)); } catch (e) { next(e); }
    },
  );
  r.post(
    "/organizations/:orgId/privacy/requests/:requestId/access-package",
    ...guard,
    validate({ params: z.object({ orgId: z.string().uuid(), requestId: z.string().uuid() }) }),
    async (req, res, next) => {
      try { res.set("Cache-Control", "no-store").json(await d.service.accessPackage(req.org!, actor(req), req.params.requestId as string)); } catch (e) { next(e); }
    },
  );
  return r;
}
