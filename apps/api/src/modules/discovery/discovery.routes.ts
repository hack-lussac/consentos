import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { SCHEDULES, SOURCE_TYPES, type Actor, type DiscoveryService, type SourceInput } from "./discovery.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const s = (max: number) => z.string().trim().max(max).optional();
const sourceBody = z.strictObject({
  type: z.enum(SOURCE_TYPES), name: s(80), owner: z.string().uuid().nullable().optional(), schedule: z.enum(SCHEDULES).optional(),
  connectionString: z.string().max(2000).optional(), host: s(253), port: z.number().int().min(1).max(65535).optional(), database: s(128), user: s(128), password: z.string().max(500).optional(),
  ssl: z.enum(["require", "verify", "off"]).optional(), schemas: z.array(z.string().trim().max(63)).max(20).optional(), sample: z.number().int().min(0).max(1000).optional(),
  endpoint: s(300), region: s(40), bucket: s(63), prefix: s(300), accessKeyId: s(128), secretKey: z.string().max(500).optional(), maxObjects: z.number().int().min(50).max(2000).optional(),
  fileName: s(160), content: z.string().max(62_000).optional(), urls: z.array(z.string().trim().max(300)).max(10).optional(), follow: z.boolean().optional(), connectionId: z.string().uuid().optional(),
});
const patchBody = sourceBody.omit({ type: true }).partial();
const reviewBody = z.strictObject({ ids: z.array(z.string().uuid()).min(1).max(200), status: z.enum(["NEW", "CONFIRMED", "DISMISSED"]), note: z.string().trim().max(1000).nullable().optional() });
const findingsQuery = z.object({
  sourceId: z.string().uuid().optional(), status: z.enum(["open", "all", "NEW", "CONFIRMED", "DISMISSED", "RESOLVED"]).optional(), sensitivity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
  fix: z.enum(["open", "overdue", "DONE", "NONE"]).optional(), category: z.string().max(30).optional(), kind: z.string().max(40).optional(), q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).max(10_000).optional(),
});

/**
 * Data discovery under /organizations/:orgId/discovery. Reading needs compliance:read; adding sources, scanning, reviewing and
 * changing settings need compliance:manage; searching for one person needs privacy_ops:manage.
 */
export function discoveryRouter(d: { service: DiscoveryService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const person = [d.authenticate, inOrg, requirePermission("privacy_ops:manage")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const base = "/organizations/:orgId/discovery";
  const h = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => {
    try { res.status(status).json(await fn(req)); } catch (e) { next(e); }
  };
  const p = (req: Request) => req.params as { orgId: string; id: string };

  r.get(`${base}/overview`, ...read, validate({ params: orgParams }), h((req) => d.service.overview(req.org!, actor(req))));
  r.get(`${base}/sources`, ...read, validate({ params: orgParams }), h(async (req) => ({ data: await d.service.listSources(req.org!, actor(req)) })));
  r.post(`${base}/sources`, ...manage, validate({ params: orgParams, body: sourceBody }), h((req) => d.service.createSource(req.org!, actor(req), req.body as SourceInput), 201));
  r.patch(`${base}/sources/:id`, ...manage, validate({ params: idParams, body: patchBody }), h((req) => d.service.updateSource(req.org!, actor(req), p(req).id, req.body as SourceInput)));
  r.delete(`${base}/sources/:id`, ...manage, validate({ params: idParams }), async (req, res, next) => {
    try { await d.service.deleteSource(req.org!, actor(req), p(req).id); res.status(204).end(); } catch (e) { next(e); }
  });
  r.post(`${base}/sources/:id/test`, ...manage, validate({ params: idParams }), h((req) => d.service.testSource(req.org!, actor(req), p(req).id)));
  r.post(`${base}/sources/:id/scan`, ...manage, validate({ params: idParams, body: z.strictObject({ content: z.string().max(62_000).optional(), fileName: z.string().trim().max(160).optional() }) }),
    h((req) => d.service.startScan(req.org!, actor(req), p(req).id, req.body as { content?: string; fileName?: string }), 202));
  r.post(`${base}/sources/:id/draft-entry`, ...manage, validate({ params: idParams }), h((req) => d.service.draftActivity(req.org!, actor(req), p(req).id), 201));
  r.get(`${base}/scans`, ...read, validate({ params: orgParams, query: z.object({ sourceId: z.string().uuid().optional() }) }),
    h(async (req) => ({ data: await d.service.scans(req.org!, actor(req), (req.query as { sourceId?: string }).sourceId ?? null) })));

  r.get(`${base}/findings`, ...read, validate({ params: orgParams, query: findingsQuery }), h((req) => d.service.findings(req.org!, actor(req), req.query as never)));
  r.post(`${base}/findings/review`, ...manage, validate({ params: orgParams, body: reviewBody }),
    h((req) => d.service.review(req.org!, actor(req), req.body.ids, req.body.status, req.body.note ?? null)));
  r.post(`${base}/findings/tasks`, ...manage, validate({ params: orgParams, body: z.strictObject({
    ids: z.array(z.string().uuid()).min(1).max(200), status: z.enum(["OPEN", "DONE", "NONE"]), owner: z.string().uuid().nullable().optional(),
    dueAt: z.string().max(40).nullable().optional(), action: z.string().trim().max(500).nullable().optional() }) }),
  h((req) => d.service.setTasks(req.org!, actor(req), req.body)));
  r.get(`${base}/settings`, ...read, validate({ params: orgParams }), h((req) => d.service.settings(req.org!, actor(req))));
  r.put(`${base}/settings`, ...manage, validate({ params: orgParams, body: z.strictObject({ emailAlerts: z.enum(["ALL", "HIGH", "NONE"]) }) }), h((req) => d.service.updateSettings(req.org!, actor(req), req.body.emailAlerts)));
  r.get(`${base}/findings.csv`, ...read, validate({ params: orgParams }), async (req, res, next) => {
    try {
      const csv = await d.service.findingsCsv(req.org!, actor(req));
      res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="personal-data-findings.csv"', "Cache-Control": "no-store" }).send(String.fromCharCode(0xfeff) + csv);
    } catch (e) { next(e); }
  });
  r.get(`${base}/inventory`, ...read, validate({ params: orgParams }), h((req) => d.service.inventory(req.org!, actor(req))));
  r.get(`${base}/inventory.csv`, ...read, validate({ params: orgParams }), async (req, res, next) => {
    try {
      const csv = await d.service.inventoryCsv(req.org!, actor(req));
      res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="personal-data-inventory.csv"', "Cache-Control": "no-store" }).send(String.fromCharCode(0xfeff) + csv);
    } catch (e) { next(e); }
  });
  r.post(`${base}/find-person`, ...person, validate({ params: orgParams, body: z.strictObject({ email: z.string().trim().min(5).max(254) }) }),
    h((req) => d.service.findPerson(req.org!, actor(req), req.body.email)));

  r.get(`${base}/keywords`, ...read, validate({ params: orgParams }), h((req) => d.service.keywords(req.org!, actor(req))));
  r.post(`${base}/keywords`, ...manage, validate({ params: orgParams, body: z.strictObject({ word: z.string().trim().min(2).max(40), kind: z.string().max(40) }) }),
    h((req) => d.service.addKeyword(req.org!, actor(req), req.body.word, req.body.kind), 201));
  r.delete(`${base}/keywords/:id`, ...manage, validate({ params: idParams }), async (req, res, next) => {
    try { await d.service.removeKeyword(req.org!, actor(req), p(req).id); res.status(204).end(); } catch (e) { next(e); }
  });
  return r;
}
