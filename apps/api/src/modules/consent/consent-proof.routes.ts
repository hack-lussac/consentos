import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import type { AuditService } from "../audit/audit.service.js";
import type { ConsentService } from "./consent.service.js";
import { ConsentProofService } from "./consent-proof.js";
import { BannerPlusService } from "../banner/banner-plus.service.js";

const org = z.object({ orgId: z.string().uuid() });
const site = org.extend({ websiteId: z.string().uuid() });
const ver = site.extend({ version: z.coerce.number().int().min(1) });
const range = z.object({ websiteId: z.string().uuid().optional(), from: z.coerce.date(), to: z.coerce.date() }).refine((q) => q.to > q.from && q.to.getTime() - q.from.getTime() <= 400 * 86_400_000, "Choose a period of up to 400 days.");

/** Consent proof report and export, plus banner history, restore, health check and ending an A/B test. */
export function consentBannerPlusRouter(d: { db: Db; audit: AuditService; consent: ConsentService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const proof = new ConsentProofService(d.db, d.consent);
  const banner = new BannerPlusService(d.db, d.audit);
  const inOrg = orgContext(d.resolver);
  const readConsent = [d.authenticate, inOrg, requirePermission("consent:read")];
  const readSite = [d.authenticate, inOrg, requirePermission("website:read")];
  const manageSite = [d.authenticate, inOrg, requirePermission("website:manage")];
  r.get("/organizations/:orgId/consent-proof/report", ...readConsent, validate({ params: org, query: z.object({ days: z.enum(["30", "90", "365"]).default("90") }) }), async (req, res) => {
    res.json(await proof.report(req.org!.orgId, req.auth!.userId, Number((res.locals.query as { days: string }).days)));
  });
  r.get("/organizations/:orgId/consent-proof/export.csv", ...readConsent, validate({ params: org, query: range }), async (req, res) => {
    const out = await proof.eventsCsv(req.org!.orgId, req.auth!.userId, res.locals.query as { websiteId?: string; from: Date; to: Date });
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("content-disposition", 'attachment; filename="consent-decisions.csv"');
    if (out.truncated) res.setHeader("x-truncated", "true");
    res.send(out.body);
  });
  const path = "/organizations/:orgId/websites/:websiteId/banner";
  r.get(`${path}/check`, ...readSite, validate({ params: site }), async (req, res) => { res.json(await banner.check(req.org!.orgId, req.auth!.userId, req.params.websiteId as string)); });
  r.get(`${path}/versions`, ...readSite, validate({ params: site }), async (req, res) => { res.json(await banner.versions(req.org!.orgId, req.auth!.userId, req.params.websiteId as string)); });
  r.post(`${path}/versions/:version/restore`, ...manageSite, validate({ params: ver }), async (req, res) => {
    res.json(await banner.restore(req.org!.orgId, req.auth!.userId, req.params.websiteId as string, Number(req.params.version), (req as { requestId?: string }).requestId ?? null));
  });
  r.post(`${path}/end-test`, ...manageSite, validate({ params: site, body: z.strictObject({ keep: z.enum(["A", "B"]) }) }), async (req, res) => {
    res.json(await banner.endTest(req.org!.orgId, req.auth!.userId, req.params.websiteId as string, req.body.keep));
  });
  return r;
}
