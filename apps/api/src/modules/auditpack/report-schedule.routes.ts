import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Actor } from "./auditpack.service.js";
import { FREQUENCIES, PERIODS } from "./report-schedule.js";
import type { ReportScheduleService } from "./report-schedule.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const runParams = orgParams.extend({ runId: z.string().uuid() });
const body = z.strictObject({
  name: z.string().trim().min(2).max(120), frequency: z.enum(FREQUENCIES), runDay: z.number().int().min(0).max(28), period: z.enum(PERIODS),
  recipientUsers: z.array(z.string().uuid()).max(25).default([]), extraEmails: z.array(z.string().trim().toLowerCase().max(254)).max(5).default([]), enabled: z.boolean().default(true),
});

/** Scheduled reports under /organizations/:orgId. Seeing them and the saved PDFs needs compliance:read; changing or sending needs compliance:manage. */
export function reportScheduleRouter(d: { service: ReportScheduleService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const read = [d.authenticate, orgContext(d.resolver), requirePermission("compliance:read")] as const;
  const write = [d.authenticate, orgContext(d.resolver), requirePermission("compliance:manage")] as const;
  const base = "/organizations/:orgId";
  r.get(`${base}/report-schedules`, ...read, validate({ params: orgParams }), async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json({ data: await d.service.list(req.org!.orgId, actor(req)) }); } catch (e) { next(e); }
  });
  r.post(`${base}/report-schedules`, ...write, validate({ params: orgParams, body }), async (req, res, next) => {
    try { res.status(201).json(await d.service.save(req.org!.orgId, actor(req), null, req.body)); } catch (e) { next(e); }
  });
  r.put(`${base}/report-schedules/:id`, ...write, validate({ params: idParams, body }), async (req, res, next) => {
    try { res.json(await d.service.save(req.org!.orgId, actor(req), String(req.params.id), req.body)); } catch (e) { next(e); }
  });
  r.delete(`${base}/report-schedules/:id`, ...write, validate({ params: idParams }), async (req, res, next) => {
    try { await d.service.remove(req.org!.orgId, actor(req), String(req.params.id)); res.status(204).end(); } catch (e) { next(e); }
  });
  r.post(`${base}/report-schedules/:id/run`, ...write, validate({ params: idParams }), async (req, res, next) => {
    try { res.json(await d.service.runNow(req.org!.orgId, actor(req), String(req.params.id))); } catch (e) { next(e); }
  });
  r.get(`${base}/report-runs`, ...read, validate({ params: orgParams, query: z.object({ scheduleId: z.string().uuid().optional() }) }), async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json({ data: await d.service.runs(req.org!.orgId, actor(req), (req.query as { scheduleId?: string }).scheduleId) }); } catch (e) { next(e); }
  });
  r.get(`${base}/report-runs/:runId/pdf`, ...read, validate({ params: runParams }), async (req, res, next) => {
    try {
      const f = await d.service.pdf(req.org!.orgId, actor(req), String(req.params.runId));
      res.status(200).set({ "content-type": "application/pdf", "content-disposition": `attachment; filename="${f.fileName.replace(/[^A-Za-z0-9._-]/g, "_")}"`, "x-content-type-options": "nosniff", "cache-control": "no-store" }).send(f.pdf);
    } catch (e) { next(e); }
  });
  return r;
}
