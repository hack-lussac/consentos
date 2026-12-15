import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { VENDOR_CSV_TEMPLATE } from "./vendor-csv.js";
import { AGREEMENT, SECURITY, VENDOR_ROLES, VENDOR_STATUS, type Actor, type VendorInput, type VendorService } from "./vendor.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();
const body = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(), role: z.enum(VENDOR_ROLES).optional(), service: z.string().max(400).optional(), website: z.string().max(300).optional(), country: z.string().max(60).optional(),
  dataTypes: z.array(z.string().max(60)).max(30).optional(), contactName: z.string().max(120).optional(), contactEmail: z.string().max(254).optional(), owner: z.string().uuid().nullable().optional(),
  status: z.enum(VENDOR_STATUS).optional(), agreementStatus: z.enum(AGREEMENT).optional(), agreementSignedAt: date, agreementExpiresAt: date, securityReview: z.enum(SECURITY).optional(),
  lastReviewedAt: date, reviewEveryMonths: z.number().int().min(1).max(60).optional(), notes: z.string().max(2000).optional(),
});

/** Vendor register under /organizations/:orgId/vendors. Reading needs compliance:read; changing needs compliance:manage. */
export function vendorRouter(d: { service: VendorService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const base = "/organizations/:orgId/vendors";
  const h = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => { try { res.status(status).json(await fn(req)); } catch (e) { next(e); } };
  const id = (req: Request) => (req.params as { id: string }).id;

  r.get(base, ...read, validate({ params: orgParams }), h((req) => d.service.list(req.org!, actor(req))));
  r.post(base, ...manage, validate({ params: orgParams, body }), h((req) => d.service.create(req.org!, actor(req), req.body as VendorInput), 201));
  r.get(`${base}/suggestions`, ...read, validate({ params: orgParams }), h((req) => d.service.suggestions(req.org!, actor(req))));
  r.post(`${base}/import`, ...manage, validate({ params: orgParams, body: z.strictObject({ names: z.array(z.string().max(120)).min(1).max(100) }) }), h((req) => d.service.importSuggested(req.org!, actor(req), req.body.names)));
  r.post(`${base}/import-csv`, ...manage, validate({ params: orgParams, body: z.strictObject({ csv: z.string().min(1).max(300_000) }) }), h((req) => d.service.importCsv(req.org!, actor(req), req.body.csv)));
  r.get(`${base}/template.csv`, ...read, validate({ params: orgParams }), (_req, res) => {
    res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="vendor-template.csv"', "Cache-Control": "no-store" }).send(String.fromCharCode(0xfeff) + VENDOR_CSV_TEMPLATE);
  });
  r.get(`${base}.csv`, ...read, validate({ params: orgParams }), async (req, res, next) => {
    try {
      const csv = await d.service.csv(req.org!, actor(req));
      res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="vendor-register.csv"', "Cache-Control": "no-store" }).send(String.fromCharCode(0xfeff) + csv);
    } catch (e) { next(e); }
  });
  r.patch(`${base}/:id`, ...manage, validate({ params: idParams, body }), h((req) => d.service.update(req.org!, actor(req), id(req), req.body as VendorInput)));
  r.post(`${base}/:id/reviewed`, ...manage, validate({ params: idParams, body: z.strictObject({ result: z.enum(["PASSED", "ISSUES"]) }) }), h((req) => d.service.markReviewed(req.org!, actor(req), id(req), req.body.result)));
  r.delete(`${base}/:id`, ...manage, validate({ params: idParams }), async (req, res, next) => { try { await d.service.remove(req.org!, actor(req), id(req)); res.status(204).end(); } catch (e) { next(e); } });
  return r;
}
