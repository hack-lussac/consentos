import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import type { AuditService } from "../audit/audit.service.js";
import type { ConsentService } from "../consent/index.js";
import { CookieGovernanceService } from "./cookie-governance.service.js";

const org = z.object({ orgId: z.string().uuid() });
const site = org.extend({ websiteId: z.string().uuid() });
const ver = site.extend({ version: z.coerce.number().int().min(1).max(100000) });
const reqId = org.extend({ requestId: z.string().uuid() });
const category = z.enum(["FUNCTIONAL", "ANALYTICS", "ADVERTISING"]);

export function cookieGovernanceRouter(d: { db: Db; audit: AuditService; consent: ConsentService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const svc = new CookieGovernanceService(d.db, d.audit, d.consent);
  for (const p of ["/organizations/:orgId/websites/:websiteId/cookie-policy", "/organizations/:orgId/cookie-reviews", "/organizations/:orgId/cookie-review-settings", "/organizations/:orgId/cookie-vendors"])
    r.use(p, d.authenticate);
  const inOrg = orgContext(d.resolver);
  const read = [inOrg, requirePermission("website:read")];
  const manage = [inOrg, requirePermission("website:manage")];
  const a = (req: Request) => ({ userId: req.auth!.userId, requestId: (req as { requestId?: string }).requestId ?? null });
  const P = (req: Request) => req.params as Record<string, string>;
  const base = "/organizations/:orgId/websites/:websiteId/cookie-policy";

  r.get(base, ...read, validate({ params: site }), async (req, res) => { res.json(await svc.policy(P(req).orgId!, a(req), P(req).websiteId!)); });
  r.post(`${base}/publish`, ...manage, validate({ params: site, body: z.strictObject({ note: z.string().max(2000).optional(), reconsent: z.array(category).max(3).default([]) }) }),
    async (req, res) => { res.json(await svc.publish(P(req).orgId!, a(req), P(req).websiteId!, req.body)); });
  r.get(`${base}/text`, ...read, validate({ params: site }), async (req, res) => { res.set("Cache-Control", "no-store").json(await svc.policyText(P(req).orgId!, a(req), P(req).websiteId!)); });
  r.get(`${base}/health`, ...read, validate({ params: site }), async (req, res) => { res.set("Cache-Control", "no-store").json(await svc.health(P(req).orgId!, a(req), P(req).websiteId!)); });
  r.get(`${base}/versions/:version`, ...read, validate({ params: ver }), async (req, res) => { res.json(await svc.version(P(req).orgId!, a(req), P(req).websiteId!, Number(P(req).version))); });
  r.get(`${base}/versions/:version/export.csv`, ...read, validate({ params: ver }), async (req, res) => {
    const body = await svc.exportCsv(P(req).orgId!, a(req), P(req).websiteId!, Number(P(req).version));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="cookie-policy-v${Number(P(req).version)}.csv"`);
    res.send(body);
  });

  r.get("/organizations/:orgId/cookie-review-settings", ...read, validate({ params: org }), async (req, res) => { res.json(await svc.reviewSetting(P(req).orgId!, a(req))); });
  r.put("/organizations/:orgId/cookie-review-settings", ...manage, validate({ params: org, body: z.strictObject({ requireReview: z.boolean() }) }),
    async (req, res) => { res.json(await svc.setReviewSetting(P(req).orgId!, a(req), req.body.requireReview)); });
  r.get("/organizations/:orgId/cookie-reviews", ...read, validate({ params: org, query: z.object({ status: z.enum(["PENDING", "APPROVED", "REJECTED", "ALL"]).default("PENDING") }) }),
    async (req, res) => { const q = (res.locals.query ?? { status: "PENDING" }) as { status: string }; res.json({ data: await svc.listRequests(P(req).orgId!, a(req), q.status) }); });
  for (const [path, approve] of [["approve", true], ["reject", false]] as const)
    r.post(`/organizations/:orgId/cookie-reviews/:requestId/${path}`, ...manage, validate({ params: reqId, body: z.strictObject({ note: z.string().max(1000).default("") }) }),
      async (req, res) => { res.json(await svc.decide(P(req).orgId!, a(req), P(req).requestId!, approve, req.body.note ?? "")); });

  r.get("/organizations/:orgId/cookie-vendors", ...read,
    validate({ params: org, query: z.object({ q: z.string().max(100).optional(), category: z.enum(["NECESSARY", "FUNCTIONAL", "ANALYTICS", "ADVERTISING"]).optional(), seen: z.enum(["1", "0"]).optional() }) }),
    async (req, res) => {
      const q = (res.locals.query ?? {}) as { q?: string; category?: string; seen?: string };
      res.json(await svc.vendors(P(req).orgId!, a(req), { search: q.q, category: q.category, seenOnly: q.seen === "1" }));
    });
  return r;
}
