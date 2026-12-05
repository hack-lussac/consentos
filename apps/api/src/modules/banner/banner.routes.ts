import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import type { AuditService } from "../audit/audit.service.js";
import { BannerService } from "./banner.service.js";
import { bannerSettings } from "./banner.schemas.js";
import { bannerAnalytics } from "./banner.events.js";

const params = z.object({ orgId: z.string().uuid(), websiteId: z.string().uuid() });
const analyticsQuery = z.object({ days: z.enum(["7", "30", "90"]).default("30"), test: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional() });

export function bannerRouter(d: { db: Db; audit: AuditService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const svc = new BannerService(d.db, d.audit);
  const path = "/organizations/:orgId/websites/:websiteId/banner";
  r.use(path, d.authenticate);
  const inOrg = orgContext(d.resolver);
  const read = [inOrg, requirePermission("website:read")];
  const manage = [inOrg, requirePermission("website:manage")];
  const actor = (req: Request) => ({ userId: req.auth!.userId, requestId: (req as { requestId?: string }).requestId ?? null });
  const p = (req: Request) => req.params as { orgId: string; websiteId: string };

  r.get(path, ...read, validate({ params }), async (req, res) => { res.json(await svc.get(p(req).orgId, actor(req), p(req).websiteId)); });
  r.put(path, ...manage, validate({ params, body: bannerSettings }), async (req, res) => { res.json(await svc.saveDraft(p(req).orgId, actor(req), p(req).websiteId, req.body)); });
  r.get(`${path}/analytics`, ...read, validate({ params, query: analyticsQuery }), async (req, res) => {
    const q = (res.locals.query ?? { days: "30" }) as z.infer<typeof analyticsQuery>;
    res.json(await bannerAnalytics(d.db, p(req).orgId, req.auth!.userId, p(req).websiteId, Number(q.days), q.test));
  });
  r.post(`${path}/publish`, ...manage, validate({ params }), async (req, res) => { res.json(await svc.publish(p(req).orgId, actor(req), p(req).websiteId)); });
  return r;
}
