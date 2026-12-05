import { Router, type RequestHandler } from "express";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { CookieService } from "./cookie.service.js";
import { cookieIdParams, createScanBody, orgOnlyParams, scanParams, updateCookieBody } from "./cookie.schemas.js";
import type { Db } from "../../database/index.js";

export function cookieRouter(d: { db: Db; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const svc = new CookieService(d.db);
  const base = "/organizations/:orgId/websites/:websiteId";
  r.use(`${base}/cookie-scans`, d.authenticate);
  r.use(`${base}/cookies`, d.authenticate);
  const inOrg = orgContext(d.resolver);
  const read = [inOrg, requirePermission("website:read")];
  const manage = [inOrg, requirePermission("website:manage")];

  r.post(`${base}/cookie-scans`, ...manage, validate({ params: scanParams, body: createScanBody }), async (req, res) => {
    const result = await svc.scan(req.org!.orgId, req.auth!.userId, req.params.websiteId as string, req.body.origin, req.body.mode ?? "auto");
    res.status(201).json(result);
  });
  r.get(`${base}/cookie-scans`, ...read, validate({ params: scanParams }), async (req, res) => {
    res.json({ data: await svc.listScans(req.org!.orgId, req.auth!.userId, req.params.websiteId as string) });
  });
  r.get(`${base}/cookies`, ...read, validate({ params: scanParams }), async (req, res) => {
    res.json({ data: await svc.listCookies(req.org!.orgId, req.auth!.userId, req.params.websiteId as string) });
  });
  r.post(`${base}/cookies/auto-classify`, ...manage, validate({ params: scanParams }), async (req, res) => {
    res.json(await svc.autoClassify(req.org!.orgId, req.auth!.userId, req.params.websiteId as string));
  });
  r.get("/organizations/:orgId/cookie-scanner", d.authenticate, ...read, validate({ params: orgOnlyParams }), async (_req, res) => {
    res.json(await svc.scannerInfo());
  });
  r.patch("/organizations/:orgId/cookies/:cookieId", d.authenticate, ...manage, validate({ params: cookieIdParams, body: updateCookieBody }), async (req, res) => {
    await svc.updateCookie(req.org!.orgId, req.auth!.userId, req.params.cookieId as string, req.body);
    res.status(204).end();
  });
  return r;
}
