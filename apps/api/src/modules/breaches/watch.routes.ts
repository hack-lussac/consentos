import express, { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { RateLimitedError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { rateKey, truncateIp, type RateLimiter } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Actor } from "./breach.service.js";
import type { BreachWatchService } from "./watch.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const settingsBody = z.strictObject({
  websiteWatch: z.boolean().optional(),
  websiteIntervalHours: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12), z.literal(24)]).optional(),
  accountWatch: z.boolean().optional(),
  exportThreshold: z.number().int().min(5).max(1000).optional(),
  deleteThreshold: z.number().int().min(5).max(1000).optional(),
  leakWatch: z.boolean().optional(),
  leakDomains: z.array(z.string().trim().min(1).max(253)).max(20).optional(),
  emailAlerts: z.enum(["ALL", "HIGH", "NONE"]).optional(),
});

/**
 * Breach alerts under /organizations/:orgId/breach-watch. Reading needs compliance:read; reviewing alerts and
 * changing settings need compliance:manage.
 */
export function breachWatchRouter(d: { service: BreachWatchService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const base = "/organizations/:orgId/breach-watch";
  const h = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => {
    try { res.status(status).json(await fn(req)); } catch (e) { next(e); }
  };
  const p = (req: Request) => req.params as { orgId: string; id: string };

  r.get(`${base}/summary`, ...read, validate({ params: orgParams }), h((req) => d.service.summary(p(req).orgId, actor(req))));
  r.get(`${base}/alerts`, ...read, validate({ params: orgParams, query: z.object({
    status: z.enum(["open", "closed", "all"]).optional(), source: z.enum(["WEBSITE", "ACCOUNT", "SECURITY_TOOL", "LEAK"]).optional() }) }),
  h(async (req) => ({ data: await d.service.list(p(req).orgId, actor(req), req.query as never) })));
  r.post(`${base}/alerts/:id/dismiss`, ...manage, validate({ params: idParams, body: z.strictObject({ note: z.string().trim().min(3).max(2000) }) }),
    h((req) => d.service.dismiss(p(req).orgId, actor(req), p(req).id, req.body.note)));
  r.post(`${base}/alerts/:id/escalate`, ...manage, validate({ params: idParams, body: z.strictObject({ breachId: z.string().uuid().nullable().optional(), note: z.string().max(2000).optional() }) }),
    h((req) => d.service.escalate(p(req).orgId, actor(req), p(req).id, req.body), 201));

  r.get(`${base}/settings`, ...read, validate({ params: orgParams }), h((req) => d.service.settings(p(req).orgId, actor(req))));
  r.put(`${base}/settings`, ...manage, validate({ params: orgParams, body: settingsBody }), h((req) => d.service.updateSettings(p(req).orgId, actor(req), req.body)));
  r.put(`${base}/settings/hibp-key`, ...manage, validate({ params: orgParams, body: z.strictObject({ key: z.string().max(100).nullable() }) }),
    h((req) => d.service.setHibpKey(p(req).orgId, actor(req), req.body.key)));
  r.put(`${base}/settings/leak-emails`, ...manage, validate({ params: orgParams, body: z.strictObject({ emails: z.array(z.string().max(254)).max(25) }) }),
    h((req) => d.service.setLeakEmails(p(req).orgId, actor(req), req.body.emails)));
  r.post(`${base}/pages`, ...manage, validate({ params: orgParams, body: z.strictObject({ url: z.string().trim().min(4).max(2000), label: z.string().max(120).optional(), sensitive: z.boolean().optional() }) }),
    h((req) => d.service.addPage(p(req).orgId, actor(req), req.body), 201));
  r.patch(`${base}/pages/:id`, ...manage, validate({ params: idParams, body: z.strictObject({ label: z.string().max(120).optional(), sensitive: z.boolean().optional(), paused: z.boolean().optional() }) }),
    h((req) => d.service.updatePage(p(req).orgId, actor(req), p(req).id, req.body)));
  r.delete(`${base}/pages/:id`, ...manage, validate({ params: idParams }), h((req) => d.service.removePage(p(req).orgId, actor(req), p(req).id)));
  r.post(`${base}/sources`, ...manage, validate({ params: orgParams, body: z.strictObject({ name: z.string().trim().min(2).max(80) }) }),
    h((req) => d.service.addSource(p(req).orgId, actor(req), req.body.name), 201));
  r.delete(`${base}/sources/:id`, ...manage, validate({ params: idParams }), h((req) => d.service.revokeSource(p(req).orgId, actor(req), p(req).id)));
  r.post(`${base}/run`, ...manage, validate({ params: orgParams, body: z.strictObject({ what: z.enum(["website", "account", "leak", "all"]).default("all") }) }),
    h((req) => d.service.runNow(p(req).orgId, actor(req), req.body.what)));
  return r;
}

/**
 * Public: POST /public/v1/security-alerts — a client's own security tool reports an alert.
 * Authorization: Bearer amsa_… (or X-Antimora-Token). JSON body; see readToolAlerts for the formats understood.
 */
export function breachWatchPublicRouter(d: { service: BreachWatchService; limiter: RateLimiter }): Router {
  const r = Router();
  const raw = express.text({ type: "application/json", limit: "64kb" });
  r.post("/security-alerts", async (req, _res, next) => {
    try {
      const res = await d.limiter.hit(rateKey("public", "breach-tool", truncateIp(req.ip) ?? "?"), 120, 60);
      if (!res.allowed) return next(new RateLimitedError(res.retryAfterSeconds));
      next();
    } catch (err) { next(err); }
  }, raw, async (req, res, next) => {
    try {
      const auth = req.get("authorization") ?? "";
      const token = /^Bearer\s+(\S+)$/i.exec(auth)?.[1] ?? req.get("x-antimora-token") ?? null;
      res.set("Cache-Control", "no-store");
      res.status(202).json(await d.service.receive(token, typeof req.body === "string" ? req.body : "", { requestId: req.requestId, ip: truncateIp(req.ip) ?? null }));
    } catch (e) { next(e); }
  });
  return r;
}
