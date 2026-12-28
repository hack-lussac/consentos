import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Actor, AutomationService } from "./automation.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const alertBody = z.strictObject({ emails: z.array(z.string().max(254)).max(10) });
const testBody = z.strictObject({ email: z.string().max(254) });
const settingsBody = z.strictObject({
  weeklySummary: z.boolean().optional(), summaryDay: z.number().int().min(0).max(6).optional(), autopilot: z.boolean().optional(),
  autoRequests: z.boolean().optional(), autoVendors: z.boolean().optional(), autoTasks: z.boolean().optional(), monthlyReport: z.boolean().optional(),
});

/**
 * PUT  /organizations/:orgId/automation/alert-emails  the extra alert addresses (organization:update)
 * POST /organizations/:orgId/automation/alert-emails/test  one test message to a saved address (organization:update)
 * GET  /organizations/:orgId/automation          settings, recent automatic actions, system health (compliance:read)
 * PUT  /organizations/:orgId/automation          change settings (compliance:manage)
 * POST /organizations/:orgId/automation/send-summary   emails the summary to the person asking (compliance:manage)
 * GET  /health/background                        no sign-in: 200 while the background worker is running, 503 when it stopped (for an uptime monitor)
 */
export function automationRouter(d: { service: AutomationService; authenticate: RequestHandler; resolver: PermissionResolver; findUser: (userId: string) => Promise<{ email: string; name: string } | null> }): Router {
  const r = Router();
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const base = "/organizations/:orgId/automation";
  const inOrg = orgContext(d.resolver);
  r.get(base, d.authenticate, inOrg, requirePermission("compliance:read"), validate({ params: orgParams }), async (req, res, next) => {
    try {
      const orgId = req.org!.orgId, a = actor(req);
      const [settings, log, health] = await Promise.all([d.service.settings(orgId, a), d.service.log(orgId, a), d.service.health()]);
      res.set("Cache-Control", "no-store").json({ settings, log, health });
    } catch (e) { next(e); }
  });
  r.put(base, d.authenticate, inOrg, requirePermission("compliance:manage"), validate({ params: orgParams, body: settingsBody }), async (req, res, next) => {
    try { res.json(await d.service.saveSettings(req.org!.orgId, actor(req), req.body)); } catch (e) { next(e); }
  });
  r.put(`${base}/alert-emails`, d.authenticate, inOrg, requirePermission("organization:update"), validate({ params: orgParams, body: alertBody }), async (req, res, next) => {
    try { res.json({ alertEmails: await d.service.saveAlertEmails(req.org!.orgId, actor(req), req.body.emails) }); } catch (e) { next(e); }
  });
  r.post(`${base}/alert-emails/test`, d.authenticate, inOrg, requirePermission("organization:update"), validate({ params: orgParams, body: testBody }), async (req, res, next) => {
    try { res.json(await d.service.testAlertEmail(req.org!.orgId, actor(req), req.body.email)); } catch (e) { next(e); }
  });
  r.post(`${base}/send-summary`, d.authenticate, inOrg, requirePermission("compliance:manage"), validate({ params: orgParams }), async (req, res, next) => {
    try {
      const me = await d.findUser(req.auth!.userId);
      if (!me) { res.status(404).json({ message: "Your account was not found." }); return; }
      res.json(await d.service.sendSummary(req.org!.orgId, new Date(), me));
    } catch (e) { next(e); }
  });
  r.post(`${base}/send-report`, d.authenticate, inOrg, requirePermission("compliance:manage"), validate({ params: orgParams }), async (req, res, next) => {
    try {
      const me = await d.findUser(req.auth!.userId);
      if (!me) { res.status(404).json({ message: "Your account was not found." }); return; }
      res.json(await d.service.sendReport(req.org!.orgId, new Date(), me));
    } catch (e) { next(e); }
  });
  r.get("/health/background", async (_req, res) => {
    try {
      const h = await d.service.health();
      const worker = h.checks.find((c) => c.key === "worker");
      const ok = worker?.level === "OK";
      res.status(ok ? 200 : 503).set("Cache-Control", "no-store").json({ ok, workerLastRunAt: h.workerAt });
    } catch { res.status(503).json({ ok: false, workerLastRunAt: null }); }
  });
  return r;
}
