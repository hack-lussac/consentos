import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import { CookieAuditService } from "./cookie-audit.service.js";

const siteParams = z.object({ orgId: z.string().uuid(), websiteId: z.string().uuid() });
const auditParams = z.object({ orgId: z.string().uuid(), auditId: z.string().uuid() });
const startBody = z.strictObject({
  origin: z.string().url().max(500),
  maxPages: z.number().int().min(1).max(50).optional(),
  reject: z.boolean().optional(),
  gpc: z.boolean().optional(),
  accept: z.boolean().optional(),
});
const findingsQuery = z.object({
  severity: z.enum(["VIOLATION", "WARNING", "INFO"]).optional(),
  kind: z.enum(["COOKIE", "STORAGE", "REQUEST", "PIXEL", "FINGERPRINT", "BANNER", "COOKIE_RISK"]).optional(),
  phase: z.enum(["NO_ACTION", "REJECT", "GPC", "ACCEPT"]).optional(),
});

export function cookieAuditRouter(d: { db: Db; authenticate: RequestHandler; resolver: PermissionResolver; service?: CookieAuditService }): Router {
  const r = Router();
  const svc = d.service ?? new CookieAuditService(d.db);
  r.use("/organizations/:orgId/websites/:websiteId/cookie-audits", d.authenticate);
  r.use("/organizations/:orgId/cookie-audits", d.authenticate);
  const inOrg = orgContext(d.resolver);
  const read = [inOrg, requirePermission("website:read")];
  const manage = [inOrg, requirePermission("website:manage")];
  const org = (req: Request) => req.org!.orgId;
  const user = (req: Request) => req.auth!.userId;

  r.post("/organizations/:orgId/websites/:websiteId/cookie-audits", ...manage, validate({ params: siteParams, body: startBody }), async (req, res) => {
    res.status(202).json(await svc.start(org(req), user(req), req.params.websiteId as string, req.body));
  });
  r.get("/organizations/:orgId/websites/:websiteId/cookie-audits", ...read, validate({ params: siteParams }), async (req, res) => {
    res.json({ data: await svc.list(org(req), user(req), req.params.websiteId as string) });
  });
  r.get("/organizations/:orgId/cookie-audits/:auditId", ...read, validate({ params: auditParams }), async (req, res) => {
    res.json(await svc.get(org(req), user(req), req.params.auditId as string));
  });
  r.get("/organizations/:orgId/cookie-audits/:auditId/findings", ...read, validate({ params: auditParams, query: findingsQuery }), async (req, res) => {
    const q = (res.locals.query ?? {}) as z.infer<typeof findingsQuery>;
    res.json({ data: await svc.findings(org(req), user(req), req.params.auditId as string, q) });
  });
  r.get("/organizations/:orgId/cookie-audits/:auditId/export.csv", ...read, validate({ params: auditParams }), async (req, res) => {
    const { fileName, body } = await svc.exportCsv(org(req), user(req), req.params.auditId as string);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.send(body);
  });
  return r;
}
