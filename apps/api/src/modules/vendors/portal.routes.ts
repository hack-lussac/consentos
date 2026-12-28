import { Router, type Request, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { BadRequestError, RateLimitedError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { rateKey, truncateIp, type RateLimiter } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { EVIDENCE_KINDS, type VendorPortalService } from "./portal.service.js";
import type { VendorPortalPublic } from "./portal.public.js";
import type { Actor } from "./vendor.service.js";

const org = z.object({ orgId: z.string().uuid() });
const one = org.extend({ id: z.string().uuid() });
const sub = (k: string) => one.extend({ [k]: z.string().uuid() });
const tokenP = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{40,50}$/) });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 8 } });
const oneFile: RequestHandler = (req, res, next) => upload.single("file")(req, res, (err?: unknown) =>
  next(err ? new BadRequestError(err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE" ? "Files can be at most 10 MB." : "Upload one file in the field named \"file\".") : undefined));
const str = (v: unknown) => (typeof v === "string" ? v : "");
const dateOrNull = (v: unknown) => (str(v).trim() ? str(v).trim() : null);
const questions = z.array(z.record(z.string(), z.unknown())).min(1).max(150);

/** Vendor portal, evidence, assessments, alerts and the Excel report. Staff routes need compliance:read / compliance:manage; the portal routes need only the private link. */
export function vendorPortalRouter(d: { staff: VendorPortalService; vendor: VendorPortalPublic; limiter: RateLimiter; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const assess = [d.authenticate, inOrg, requirePermission("vendor:assess")];
  const portal = [d.authenticate, inOrg, requirePermission("vendor:portal")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const p = (req: Request) => req.params as Record<string, string>;
  const h = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => { try { res.status(status).json(await fn(req)); } catch (e) { next(e); } };
  const gone: RequestHandler = (_req, res) => { res.status(204).end(); };
  const del = (fn: (req: Request) => Promise<unknown>): RequestHandler => async (req, res, next) => { try { await fn(req); gone(req, res, next); } catch (e) { next(e); } };
  const v = "/organizations/:orgId/vendors/:id";
  const s = d.staff;

  // portal links
  r.get(`${v}/portal-links`, ...read, validate({ params: one }), h((req) => s.links(req.org!, actor(req), p(req).id!)));
  r.post(`${v}/portal-links`, ...portal, validate({ params: one, body: z.strictObject({ to: z.string().max(254).default(""), days: z.number().int().min(1).max(90).default(30) }) }), h((req) => s.createLink(req.org!, actor(req), p(req).id!, req.body.to, req.body.days), 201));
  r.delete(`${v}/portal-links/:lid`, ...portal, validate({ params: sub("lid") }), del((req) => s.revokeLink(req.org!, actor(req), p(req).id!, p(req).lid!)));

  // evidence
  r.get(`${v}/evidence`, ...read, validate({ params: one }), h((req) => s.evidence(req.org!, actor(req), p(req).id!)));
  r.post(`${v}/evidence`, ...assess, validate({ params: one }), oneFile, h((req) => {
    const b = req.body as Record<string, unknown>;
    return s.addEvidence(req.org!, actor(req), p(req).id!, { kind: str(b.kind), title: str(b.title), issuer: str(b.issuer), validUntil: dateOrNull(b.validUntil), url: str(b.url) }, req.file ? { name: req.file.originalname, data: req.file.buffer } : undefined);
  }, 201));
  r.get(`${v}/evidence/:eid/download`, ...read, validate({ params: sub("eid") }), async (req, res, next) => {
    try {
      const f = await s.downloadEvidence(req.org!, actor(req), p(req).id!, p(req).eid!);
      res.set({ "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${f.name.replace(/[^A-Za-z0-9._ -]/g, "_")}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" }).send(f.data);
    } catch (e) { next(e); }
  });
  r.post(`${v}/evidence/:eid/review`, ...assess, validate({ params: sub("eid"), body: z.strictObject({ decision: z.enum(["ACCEPTED", "REJECTED"]), note: z.string().max(1000).default("") }) }), del((req) => s.reviewEvidence(req.org!, actor(req), p(req).id!, p(req).eid!, req.body.decision, req.body.note)));
  r.delete(`${v}/evidence/:eid`, ...assess, validate({ params: sub("eid") }), del((req) => s.deleteEvidence(req.org!, actor(req), p(req).id!, p(req).eid!)));

  // templates and assessments
  r.get("/organizations/:orgId/vendor-risk/templates", ...read, validate({ params: org }), h((req) => s.templates(req.org!, actor(req))));
  r.post("/organizations/:orgId/vendor-risk/templates", ...assess, validate({ params: org, body: z.strictObject({ name: z.string().trim().min(1).max(120), description: z.string().max(500).optional(), questions }) }), h((req) => s.saveTemplate(req.org!, actor(req), req.body), 201));
  r.delete("/organizations/:orgId/vendor-risk/templates/:id", ...assess, validate({ params: one }), del((req) => s.deleteTemplate(req.org!, actor(req), p(req).id!)));
  r.get(`${v}/assessments`, ...read, validate({ params: one }), h((req) => s.assessments(req.org!, actor(req), p(req).id!)));
  r.post(`${v}/assessments`, ...assess, validate({ params: one, body: z.strictObject({ template: z.string().trim().min(1).max(120), dueDays: z.number().int().min(1).max(180).default(21), reuse: z.boolean().default(false) }) }), h((req) => s.createAssessment(req.org!, actor(req), p(req).id!, req.body), 201));
  r.get(`${v}/assessments/:aid`, ...read, validate({ params: sub("aid") }), h((req) => s.assessment(req.org!, actor(req), p(req).id!, p(req).aid!)));
  r.post(`${v}/assessments/:aid/review`, ...assess, validate({ params: sub("aid"), body: z.strictObject({ decision: z.enum(["APPROVED", "REJECTED", "CHANGES_REQUESTED"]), comments: z.record(z.string(), z.string().max(600)).default({}), note: z.string().max(1000).default("") }) }), h((req) => s.reviewAssessment(req.org!, actor(req), p(req).id!, p(req).aid!, req.body)));
  r.post(`${v}/assessments/:aid/findings`, ...assess, validate({ params: sub("aid") }), h((req) => s.findingsFromAssessment(req.org!, actor(req), p(req).id!, p(req).aid!), 201));

  // alerts and Excel
  r.get("/organizations/:orgId/vendor-risk/alerts", ...read, validate({ params: org }), h((req) => s.alerts(req.org!, actor(req))));
  r.get("/organizations/:orgId/vendor-risk/report.xlsx", ...read, validate({ params: org }), async (req, res, next) => {
    try { res.set({ "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="vendor-risk-report.xlsx"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).send(await s.workbook(req.org!, actor(req))); } catch (e) { next(e); }
  });

  // vendor portal (no account; the private link is the credential; limited per address)
  const limit = (bucket: string, max: number): RequestHandler => async (req, _res, next) => {
    try { const x = await d.limiter.hit(rateKey("vp", bucket, truncateIp(req.ip) ?? "?"), max, 600); next(x.allowed ? undefined : new RateLimitedError(x.retryAfterSeconds)); } catch (e) { next(e); }
  };
  const t = (req: Request) => p(req).token!;
  const pt = "/public/vendor-portal/:token";
  const noStore: RequestHandler = (_req, res, next) => { res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }); next(); };
  r.get(pt, noStore, limit("open", 120), validate({ params: tokenP }), h((req) => d.vendor.open(t(req))));
  r.get(`${pt}/assessments/:aid`, noStore, limit("open", 120), validate({ params: tokenP.extend({ aid: z.string().uuid() }) }), h((req) => d.vendor.assessment(t(req), p(req).aid!)));
  r.put(`${pt}/assessments/:aid`, noStore, limit("save", 120), validate({ params: tokenP.extend({ aid: z.string().uuid() }), body: z.strictObject({ answers: z.record(z.string(), z.unknown()) }) }), h((req) => d.vendor.save(t(req), p(req).aid!, req.body.answers)));
  r.post(`${pt}/assessments/:aid/submit`, noStore, limit("submit", 30), validate({ params: tokenP.extend({ aid: z.string().uuid() }), body: z.strictObject({ answers: z.record(z.string(), z.unknown()), by: z.string().max(120) }) }), h((req) => d.vendor.submit(t(req), p(req).aid!, req.body.answers, req.body.by)));
  r.post(`${pt}/findings/:fid/response`, noStore, limit("save", 120), validate({ params: tokenP.extend({ fid: z.string().uuid() }), body: z.strictObject({ text: z.string().max(2000) }) }), h((req) => d.vendor.respondFinding(t(req), p(req).fid!, req.body.text)));
  r.post(`${pt}/subprocessors`, noStore, limit("save", 120), validate({ params: tokenP, body: z.strictObject({ name: z.string().max(120), service: z.string().max(300).optional(), country: z.string().max(60).optional() }) }), h((req) => d.vendor.addSubprocessor(t(req), req.body), 201));
  r.post(`${pt}/evidence`, noStore, limit("upload", 30), validate({ params: tokenP }), oneFile, h((req) => {
    if (!req.file) throw new BadRequestError("Attach a file.");
    const b = req.body as Record<string, unknown>;
    if (!(EVIDENCE_KINDS as readonly string[]).includes(str(b.kind))) throw new BadRequestError("Choose what kind of document this is.");
    return d.vendor.uploadEvidence(t(req), { kind: str(b.kind), title: str(b.title), issuer: str(b.issuer), validUntil: dateOrNull(b.validUntil) }, { name: req.file.originalname, data: req.file.buffer });
  }, 201));
  return r;
}
