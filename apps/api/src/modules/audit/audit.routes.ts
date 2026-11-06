import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { paginationQuerySchema } from "@consentos/validation";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { AuditService } from "./audit.service.js";

export const auditFilters = z.object({
  action: z
    .string()
    .regex(/^[a-z_]+\.[a-z_.]+$/)
    .max(80)
    .optional(),
  actorUserId: z.string().uuid().optional(),
  resourceType: z
    .string()
    .regex(/^[a-z_]+$/)
    .max(40)
    .optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export function auditRouter(d: {
  svc: AuditService;
  authenticate: RequestHandler;
  resolver: PermissionResolver;
}): Router {
  const r = Router();
  r.use("/organizations/:orgId/audit-logs", d.authenticate, orgContext(d.resolver));
  r.get(
    "/organizations/:orgId/audit-logs",
    requirePermission("audit_log:read"),
    validate({ query: paginationQuerySchema.merge(auditFilters) }),
    async (req, res) => {
      res.json(await d.svc.list(req.org!.orgId, req.auth!.userId, res.locals.query));
    },
  );
  r.get("/organizations/:orgId/audit-logs/verify", requirePermission("audit_log:read"), async (req, res) => {
    res.json(await d.svc.verify(req.org!.orgId, req.auth!.userId));
  });
  r.get(
    "/organizations/:orgId/audit-logs/export",
    requirePermission("audit_log:export"),
    validate({ query: auditFilters }),
    async (req, res) => {
      const csv = await d.svc.exportCsv(req.org!.orgId, req.auth!.userId, res.locals.query);
      res
        .type("text/csv; charset=utf-8")
        .set("Content-Disposition", `attachment; filename="audit-log-${req.org!.orgId}.csv"`)
        .set("X-Content-Type-Options", "nosniff")
        .send(csv);
    },
  );
  return r;
}
