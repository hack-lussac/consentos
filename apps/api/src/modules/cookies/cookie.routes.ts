import { Router, type RequestHandler } from "express";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { CookieService } from "./cookie.service.js";
import { CookieScheduleService } from "./cookie-schedule.service.js";
import { acceptSuggestionsBody, alertIdParams, alertListQuery, cookieIdParams, createScanBody, orgOnlyParams, scanChangesParams, scanParams, scheduleBody, updateCookieBody } from "./cookie.schemas.js";
import type { Db } from "../../database/index.js";

export function cookieRouter(d: { db: Db; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const svc = new CookieService(d.db);
  const schedules = new CookieScheduleService(d.db);
  const base = "/organizations/:orgId/websites/:websiteId";
  r.use(`${base}/cookie-scans`, d.authenticate);
  r.use(`${base}/cookies`, d.authenticate);
  r.use(`${base}/trackers`, d.authenticate);
  r.use(`${base}/cookie-schedule`, d.authenticate);
  r.use("/organizations/:orgId/cookie-alerts", d.authenticate);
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
  r.get(`${base}/trackers`, ...read, validate({ params: scanParams }), async (req, res) => {
    res.json({ data: await svc.listTrackers(req.org!.orgId, req.auth!.userId, req.params.websiteId as string) });
  });
  r.post(`${base}/cookies/accept-suggestions`, ...manage, validate({ params: scanParams, body: acceptSuggestionsBody }), async (req, res) => {
    res.json(await svc.acceptSuggestions(req.org!.orgId, req.auth!.userId, req.params.websiteId as string, req.body.ids));
  });
  r.post(`${base}/cookies/archive-stale`, ...manage, validate({ params: scanParams }), async (req, res) => {
    res.json(await svc.archiveStale(req.org!.orgId, req.auth!.userId, req.params.websiteId as string));
  });
  r.get("/organizations/:orgId/cookie-scanner", d.authenticate, ...read, validate({ params: orgOnlyParams }), async (_req, res) => {
    res.json(await svc.scannerInfo());
  });
  r.get(`${base}/cookie-scans/:scanId/changes`, ...read, validate({ params: scanChangesParams }), async (req, res) => {
    res.json(await schedules.scanChanges(req.org!.orgId, req.auth!.userId, req.params.websiteId as string, req.params.scanId as string));
  });
  r.get(`${base}/cookie-schedule`, ...read, validate({ params: scanParams }), async (req, res) => {
    res.json({ data: await schedules.getSchedule(req.org!.orgId, req.auth!.userId, req.params.websiteId as string) });
  });
  r.put(`${base}/cookie-schedule`, ...manage, validate({ params: scanParams, body: scheduleBody }), async (req, res) => {
    res.json({ data: await schedules.saveSchedule(req.org!.orgId, req.auth!.userId, req.params.websiteId as string, { ...req.body, notifyEmails: req.body.notifyEmails ?? true }) });
  });
  r.get("/organizations/:orgId/cookie-alerts", ...read, validate({ params: orgOnlyParams, query: alertListQuery }), async (req, res) => {
    const q = (res.locals.query ?? req.query) as { websiteId?: string; includeAcknowledged?: string };
    res.json({ data: await schedules.listAlerts(req.org!.orgId, req.auth!.userId, q.websiteId ?? null, q.includeAcknowledged === "true") });
  });
  r.post("/organizations/:orgId/cookie-alerts/:alertId/acknowledge", ...manage, validate({ params: alertIdParams }), async (req, res) => {
    await schedules.acknowledgeAlert(req.org!.orgId, req.auth!.userId, req.params.alertId as string);
    res.status(204).end();
  });
  r.patch("/organizations/:orgId/cookies/:cookieId", d.authenticate, ...manage, validate({ params: cookieIdParams, body: updateCookieBody }), async (req, res) => {
    const result = await svc.updateCookie(req.org!.orgId, req.auth!.userId, req.params.cookieId as string, req.body);
    if ("pendingReview" in result)
      return void res.status(202).json({ ...result, message: "Saved for review: another person who manages websites must approve it (Cookie policy > Reviews)." });
    res.status(204).end();
  });
  return r;
}
