import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import { ReplyTemplateService, DEFAULTS } from "./reply-templates.js";
import { RequestRecordService } from "./request-record.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const keyParams = orgParams.extend({ key: z.string().regex(/^[A-Z_]{3,40}$/) });
const recParams = orgParams.extend({ requestId: z.string().uuid() });

/** Reply templates and the printable request record. Reading needs privacy_ops:read; changing a template needs privacy_ops:manage. */
export function privacyExtrasRouter(d: { db: Db; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const tpl = new ReplyTemplateService(d.db);
  const rec = new RequestRecordService(d.db);
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("privacy_ops:read")];
  const manage = [d.authenticate, inOrg, requirePermission("privacy_ops:manage")];
  const base = "/organizations/:orgId/privacy-templates";
  void DEFAULTS;
  r.get(base, ...read, validate({ params: orgParams }), async (req, res) => { res.json({ data: await tpl.list(req.org!.orgId, req.auth!.userId) }); });
  r.put(`${base}/:key`, ...manage, validate({ params: keyParams, body: z.strictObject({ body: z.string().min(10).max(8000) }) }), async (req, res) => {
    res.json(await tpl.save(req.org!.orgId, req.auth!.userId, req.params.key as string, req.body.body));
  });
  r.delete(`${base}/:key`, ...manage, validate({ params: keyParams }), async (req, res) => { res.json(await tpl.reset(req.org!.orgId, req.auth!.userId, req.params.key as string)); });
  r.post(`${base}/:key/render`, ...read, validate({ params: keyParams, body: z.strictObject({ requestId: z.string().uuid() }) }), async (req, res) => {
    res.json(await tpl.render(req.org!.orgId, req.auth!.userId, req.params.key as string, req.body.requestId));
  });
  r.get("/organizations/:orgId/privacy/requests/:requestId/record", ...read, validate({ params: recParams }), async (req, res) => {
    res.json(await rec.record(req.org!.orgId, req.auth!.userId, req.params.requestId as string));
  });
  return r;
}
