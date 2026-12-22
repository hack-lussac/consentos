import { Router, type Request, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { BadRequestError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Actor, BreachService } from "./breach.service.js";
import { DEADLINE_KINDS, STAGES } from "./breach.rules.js";
import { refuseIfUnsafe } from "../../common/scan.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ breachId: z.string().uuid() });
const iso = z.string().trim().min(10).max(40);
const list = z.array(z.string().trim().min(1).max(120)).max(50);

const createBody = z.strictObject({
  title: z.string().trim().min(3).max(200),
  description: z.string().max(10000).optional(),
  beganAt: iso.nullable().optional(),
  awareAt: iso,
  systems: list.optional(),
  dataCategories: list.optional(),
  peopleEstimate: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  sensitiveData: z.boolean().optional(),
  childrenData: z.boolean().optional(),
  certInApplies: z.boolean().optional(),
  gdprApplies: z.boolean().optional(),
  ownerUserId: z.string().uuid().nullable().optional(),
  contactDetails: z.string().max(1000).optional(),
});
const updateBody = createBody.partial().extend({
  awareAtReason: z.string().max(2000).optional(),
  rootCause: z.string().max(10000).optional(),
  lessonsLearned: z.string().max(10000).optional(),
  mitigation: z.string().max(10000).optional(),
});
const assessmentBody = z.strictObject({
  personalData: z.boolean(),
  impact: z.strictObject({ confidentiality: z.boolean(), integrity: z.boolean(), availability: z.boolean() }),
  sensitiveData: z.boolean(),
  childrenData: z.boolean(),
  encrypted: z.boolean(),
  likelyHarm: z.enum(["NONE", "LOW", "MEDIUM", "HIGH"]),
  peopleEstimate: z.number().int().min(0).max(1_000_000_000).nullable(),
  notes: z.string().max(5000).default(""),
  reasons: z.string().max(5000).optional(),
});
const transitionBody = z.strictObject({ to: z.enum(STAGES), note: z.string().max(2000).optional() });
const extensionBody = z.strictObject({ extendedTo: iso, reason: z.string().trim().min(10).max(2000) });
const peopleBody = z.strictObject({
  people: z.array(z.strictObject({ name: z.string().max(200).optional(), email: z.string().trim().min(3).max(254) })).min(1).max(5000),
  source: z.enum(["UPLOAD", "MANUAL"]).default("MANUAL"),
});
const importBody = z.strictObject({ since: iso });
const noticeBody = z.strictObject({ subject: z.string().trim().min(3).max(300), body: z.string().trim().min(10).max(20000) });
const sendBody = z.strictObject({ reference: z.string().max(200).optional(), sentAt: iso.optional() });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 3 } });

/**
 * Breach management under /organizations/:orgId/breaches. Reading needs compliance:read; every change needs
 * compliance:manage. Notices follow a four-eyes rule in the service (the writer can't approve, unless they
 * are the organization's only manager).
 */
export function breachRouter(d: { service: BreachService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const base = "/organizations/:orgId/breaches";
  const h = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => {
    try {
      res.status(status).json(await fn(req));
    } catch (e) {
      next(e);
    }
  };
  const p = (req: Request) => req.params as { orgId: string; breachId: string; kind?: string; noticeId?: string; personId?: string; evidenceId?: string };

  r.get(`${base}/summary`, ...read, validate({ params: orgParams }), h((req) => d.service.summary(p(req).orgId, actor(req))));
  r.get(base, ...read, validate({ params: orgParams, query: z.object({ scope: z.enum(["open", "closed", "all"]).optional() }) }),
    h(async (req) => ({ data: await d.service.list(p(req).orgId, actor(req), { scope: (req.query.scope as "open" | "closed" | "all" | undefined) ?? "all" }) })));
  r.post(base, ...manage, validate({ params: orgParams, body: createBody }), h((req) => d.service.create(p(req).orgId, actor(req), req.body), 201));
  r.get(`${base}/:breachId`, ...read, validate({ params: idParams }), h((req) => d.service.get(p(req).orgId, actor(req), p(req).breachId)));
  r.patch(`${base}/:breachId`, ...manage, validate({ params: idParams, body: updateBody }), h((req) => d.service.update(p(req).orgId, actor(req), p(req).breachId, req.body)));
  r.post(`${base}/:breachId/assessment`, ...manage, validate({ params: idParams, body: assessmentBody }), h((req) => d.service.saveAssessment(p(req).orgId, actor(req), p(req).breachId, req.body)));
  r.post(`${base}/:breachId/transition`, ...manage, validate({ params: idParams, body: transitionBody }), h((req) => d.service.transition(p(req).orgId, actor(req), p(req).breachId, req.body.to, req.body.note)));
  r.post(`${base}/:breachId/deadlines/:kind/extension`, ...manage, validate({ params: idParams.extend({ kind: z.enum(DEADLINE_KINDS) }), body: extensionBody }),
    h((req) => d.service.extendDeadline(p(req).orgId, actor(req), p(req).breachId, p(req).kind as (typeof DEADLINE_KINDS)[number], req.body)));

  r.get(`${base}/:breachId/people`, ...read, validate({ params: idParams }), h(async (req) => ({ data: await d.service.listPeople(p(req).orgId, actor(req), p(req).breachId) })));
  r.post(`${base}/:breachId/people`, ...manage, validate({ params: idParams, body: peopleBody }), h((req) => d.service.addPeople(p(req).orgId, actor(req), p(req).breachId, req.body.people, req.body.source), 201));
  r.post(`${base}/:breachId/people/import-requests`, ...manage, validate({ params: idParams, body: importBody }), h((req) => d.service.importFromRequests(p(req).orgId, actor(req), p(req).breachId, req.body.since)));
  r.delete(`${base}/:breachId/people/:personId`, ...manage, validate({ params: idParams.extend({ personId: z.string().uuid() }) }), h((req) => d.service.removePerson(p(req).orgId, actor(req), p(req).breachId, p(req).personId!)));

  r.post(`${base}/:breachId/notices`, ...manage, validate({ params: idParams, body: z.strictObject({ kind: z.enum(DEADLINE_KINDS) }) }), h((req) => d.service.generateNotice(p(req).orgId, actor(req), p(req).breachId, req.body.kind), 201));
  const noticeParams = idParams.extend({ noticeId: z.string().uuid() });
  r.patch(`${base}/:breachId/notices/:noticeId`, ...manage, validate({ params: noticeParams, body: noticeBody }), h((req) => d.service.editNotice(p(req).orgId, actor(req), p(req).breachId, p(req).noticeId!, req.body)));
  r.post(`${base}/:breachId/notices/:noticeId/approve`, ...manage, validate({ params: noticeParams }), h((req) => d.service.approveNotice(p(req).orgId, actor(req), p(req).breachId, p(req).noticeId!)));
  r.post(`${base}/:breachId/notices/:noticeId/send`, ...manage, validate({ params: noticeParams, body: sendBody }), h((req) => d.service.sendNotice(p(req).orgId, actor(req), p(req).breachId, p(req).noticeId!, req.body)));

  const oneFile: RequestHandler = (req, res, next) =>
    upload.single("file")(req, res, (err?: unknown) =>
      next(err ? new BadRequestError(err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE" ? "Evidence files can be at most 10 MB." : "Upload one file in the field named \"file\".") : undefined));
  r.post(`${base}/:breachId/evidence`, ...manage, validate({ params: idParams }), oneFile, h(async (req) => {
    if (!req.file) throw new BadRequestError("Attach a file.");
    const unsafe = await refuseIfUnsafe(req.file); if (unsafe) throw new BadRequestError(unsafe);
    const description = typeof req.body?.description === "string" ? req.body.description : "";
    return d.service.addEvidence(p(req).orgId, actor(req), p(req).breachId, req.file, description);
  }, 201));
  r.get(`${base}/:breachId/evidence/:evidenceId/download`, ...read, validate({ params: idParams.extend({ evidenceId: z.string().uuid() }) }), async (req, res, next) => {
    try {
      const f = await d.service.getEvidence(p(req).orgId, actor(req), p(req).breachId, p(req).evidenceId!);
      res.set({
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${f.fileName.replace(/[^A-Za-z0-9._ -]/g, "_")}"`,
        "X-Content-Type-Options": "nosniff",
      }).send(f.content);
    } catch (e) {
      next(e);
    }
  });
  r.get(`${base}/:breachId/export.csv`, ...read, validate({ params: idParams }), async (req, res, next) => {
    try {
      const csv = await d.service.exportCsv(p(req).orgId, actor(req), p(req).breachId);
      res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="breach-${p(req).breachId}.csv"` }).send(csv);
    } catch (e) {
      next(e);
    }
  });
  return r;
}
