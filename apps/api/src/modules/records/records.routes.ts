import { Router, type Request, type RequestHandler, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { BadRequestError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { DPIA_SECTIONS, INDUSTRIES, RISK_CATEGORIES, SCREENING, screen } from "./records.catalog.js";
import type { Actor, RecordsService } from "./records.service.js";
import { refuseIfUnsafe } from "../../common/scan.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const iso = z.string().datetime({ offset: true }).nullable();
const list = (max = 120) => z.array(z.string().trim().min(1).max(max)).max(50);
const flags = z.object(Object.fromEntries(SCREENING.map((q) => [q.key, z.boolean().optional()])) as Record<string, z.ZodOptional<z.ZodBoolean>>);
const owner = z.string().uuid().nullable();

const activityBody = z.strictObject({
  name: z.string().trim().min(2).max(180), purpose: z.string().trim().min(3).max(3000),
  lawfulBasis: z.enum(["CONSENT", "CONTRACT", "LEGAL_OBLIGATION", "VITAL_INTERESTS", "PUBLIC_TASK", "LEGITIMATE_INTERESTS", "OTHER"]),
  dataSubjects: list(100), personalData: list(), recipients: list(180), transfers: z.string().max(3000).nullable(), retention: z.string().max(1000).nullable(),
  securityMeasures: list(200), owner, status: z.enum(["DRAFT", "ACTIVE", "UNDER_REVIEW", "ARCHIVED"]), systems: list(),
  vendors: z.array(z.object({ name: z.string().trim().max(120), role: z.enum(["PROCESSOR", "RECIPIENT"]), country: z.string().trim().max(60), contract: z.boolean() })).max(50),
  flags, reviewAt: iso, note: z.string().max(1000).optional(),
});
const riskBody = z.strictObject({
  title: z.string().trim().min(2).max(180), description: z.string().trim().min(5).max(3000), category: z.enum(RISK_CATEGORIES),
  likelihood: z.number().int().min(1).max(5), impact: z.number().int().min(1).max(5), treatment: z.enum(["MITIGATE", "ACCEPT", "TRANSFER", "AVOID"]),
  mitigation: z.string().max(3000), owner, status: z.enum(["OPEN", "IN_TREATMENT", "ACCEPTED", "CLOSED"]), activityId: z.string().uuid().nullable(),
  residualLikelihood: z.number().int().min(1).max(5).nullable(), residualImpact: z.number().int().min(1).max(5).nullable(), dueAt: iso, reviewAt: iso,
  actions: z.array(z.object({ title: z.string().max(200), owner, dueAt: iso, done: z.boolean() })).max(30),
  acceptanceNote: z.string().max(2000).nullable().optional(),
});
const dpiaRisk = z.object({ description: z.string().max(1000), likelihood: z.number().int().min(1).max(5), impact: z.number().int().min(1).max(5), mitigation: z.string().max(2000),
  residualLikelihood: z.number().int().min(1).max(5).nullable().optional(), residualImpact: z.number().int().min(1).max(5).nullable().optional(), owner: z.string().max(180).nullable().optional(),
  riskId: z.string().uuid().nullable().optional() });
const dpiaBody = z.strictObject({ title: z.string().trim().min(2).max(180), screening: flags, answers: z.record(z.string().max(40), z.string().max(5000)), risks: z.array(dpiaRisk).max(50) });
const controlBody = z.strictObject({ status: z.enum(["NOT_ASSESSED", "NOT_APPLICABLE", "NOT_IMPLEMENTED", "PARTIALLY_IMPLEMENTED", "IMPLEMENTED"]), notes: z.string().max(3000), owner, dueAt: iso });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 5 } });

/** Records & Risks under /organizations/:orgId/records. Reading needs compliance:read; changes need compliance:manage. */
export function recordsRouter(d: { service: RecordsService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const s = d.service;
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const A = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId });
  const P = (req: Request) => req.params as { orgId: string; id: string; code: string; index: string };
  const h = (fn: (req: Request, res: Response) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => {
    try { res.status(status).json(await fn(req, res)); } catch (e) { next(e); }
  };
  const b = "/organizations/:orgId/records";

  r.get(`${b}/overview`, ...read, validate({ params: orgParams }), h((req) => s.overview(P(req).orgId, A(req))));
  r.get(`${b}/catalog`, ...read, validate({ params: orgParams }), h(async () => ({
    industries: s.templates(), screening: SCREENING, dpiaSections: DPIA_SECTIONS, riskCategories: RISK_CATEGORIES,
  })));

  // data list
  r.get(`${b}/activities`, ...read, validate({ params: orgParams }), h(async (req) => ({ data: await s.listActivities(P(req).orgId, A(req)) })));
  r.get(`${b}/activities/export.csv`, ...read, validate({ params: orgParams }), async (req, res, next) => {
    try { res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="data-list.csv"' }).send(await s.exportCsv(P(req).orgId, A(req))); } catch (e) { next(e); }
  });
  r.get(`${b}/activities/suggestions`, ...read, validate({ params: orgParams }), h(async (req) => ({ data: await s.suggestions(P(req).orgId, A(req)) })));
  r.post(`${b}/activities/suggestions`, ...manage, validate({ params: orgParams, body: z.strictObject({ ref: z.string().max(200) }) }), h((req) => s.addSuggestion(P(req).orgId, A(req), req.body.ref), 201));
  r.post(`${b}/activities/templates`, ...manage, validate({ params: orgParams, body: z.strictObject({ industry: z.enum(Object.keys(INDUSTRIES) as [string, ...string[]]), keys: z.array(z.string().max(40)).min(1).max(20) }) }),
    h((req) => s.applyTemplate(P(req).orgId, A(req), req.body.industry, req.body.keys), 201));
  r.get(`${b}/data-map`, ...read, validate({ params: orgParams }), h((req) => s.dataMap(P(req).orgId, A(req))));
  r.post(`${b}/activities`, ...manage, validate({ params: orgParams, body: activityBody }), h((req) => s.saveActivity(P(req).orgId, A(req), null, req.body), 201));
  r.get(`${b}/activities/:id`, ...read, validate({ params: idParams }), h((req) => s.getActivity(P(req).orgId, A(req), P(req).id)));
  r.put(`${b}/activities/:id`, ...manage, validate({ params: idParams, body: activityBody }), h((req) => s.saveActivity(P(req).orgId, A(req), P(req).id, req.body)));
  r.post(`${b}/activities/:id/reviewed`, ...manage, validate({ params: idParams }), h((req) => s.markReviewed(P(req).orgId, A(req), P(req).id)));

  // risks
  r.get(`${b}/risks`, ...read, validate({ params: orgParams }), h(async (req) => ({ data: await s.listRisks(P(req).orgId, A(req)) })));
  r.get(`${b}/risks/suggestions`, ...read, validate({ params: orgParams }), h(async (req) => ({ data: await s.riskSuggestions(P(req).orgId, A(req)) })));
  r.post(`${b}/risks/suggestions`, ...manage, validate({ params: orgParams, body: z.strictObject({ ref: z.string().max(200) }) }), h((req) => s.acceptRiskSuggestion(P(req).orgId, A(req), req.body.ref), 201));
  r.post(`${b}/risks`, ...manage, validate({ params: orgParams, body: riskBody }), h((req) => s.saveRisk(P(req).orgId, A(req), null, req.body), 201));
  r.put(`${b}/risks/:id`, ...manage, validate({ params: idParams, body: riskBody }), h((req) => s.saveRisk(P(req).orgId, A(req), P(req).id, req.body)));

  // DPIAs
  r.post(`${b}/screen`, ...read, validate({ params: orgParams, body: z.strictObject({ flags, isSdf: z.boolean().optional() }) }), h(async (req) => screen(req.body.flags, !!req.body.isSdf)));
  r.get(`${b}/dpias`, ...read, validate({ params: orgParams }), h(async (req) => ({ data: await s.listDpias(P(req).orgId, A(req)) })));
  r.post(`${b}/dpias`, ...manage, validate({ params: orgParams, body: z.strictObject({ title: z.string().trim().min(2).max(180), activityId: z.string().uuid().nullable() }) }),
    h((req) => s.createDpia(P(req).orgId, A(req), req.body), 201));
  r.get(`${b}/dpias/:id`, ...read, validate({ params: idParams }), h((req) => s.getDpia(P(req).orgId, A(req), P(req).id)));
  r.put(`${b}/dpias/:id`, ...manage, validate({ params: idParams, body: dpiaBody }), h((req) => s.saveDpia(P(req).orgId, A(req), P(req).id, req.body)));
  r.post(`${b}/dpias/:id/submit`, ...manage, validate({ params: idParams }), h((req) => s.submitDpia(P(req).orgId, A(req), P(req).id)));
  r.post(`${b}/dpias/:id/decision`, ...manage, validate({ params: idParams, body: z.strictObject({ approve: z.boolean(), comment: z.string().max(3000) }) }),
    h((req) => s.decideDpia(P(req).orgId, A(req), P(req).id, req.body.approve, req.body.comment)));
  r.post(`${b}/dpias/:id/reopen`, ...manage, validate({ params: idParams }), h((req) => s.reopenDpia(P(req).orgId, A(req), P(req).id)));
  r.post(`${b}/dpias/:id/risks/:index/register`, ...manage, validate({ params: idParams.extend({ index: z.coerce.number().int().min(0).max(49) }) }),
    h((req) => s.dpiaRiskToRegister(P(req).orgId, A(req), P(req).id, Number(P(req).index)), 201));

  // law checklist
  r.get(`${b}/checklists`, ...read, validate({ params: orgParams }), h(async (req) => ({ data: await s.listAssessments(P(req).orgId, A(req)) })));
  r.post(`${b}/checklists`, ...manage, validate({ params: orgParams, body: z.strictObject({ name: z.string().trim().min(2).max(180), framework: z.enum(["DPDP_INDIA", "GDPR", "ISO_27701"]), scope: z.string().trim().min(5).max(5000), dueAt: iso }) }),
    h((req) => s.createAssessment(P(req).orgId, A(req), req.body), 201));
  r.get(`${b}/checklists/:id`, ...read, validate({ params: idParams }), h((req) => s.checklist(P(req).orgId, A(req), P(req).id)));
  r.put(`${b}/checklists/:id/controls/:code`, ...manage, validate({ params: idParams.extend({ code: z.string().max(80) }), body: controlBody }),
    h((req) => s.setControl(P(req).orgId, A(req), P(req).id, P(req).code, req.body)));
  r.post(`${b}/checklists/:id/auto-evaluate`, ...manage, validate({ params: idParams }), h((req) => s.autoEvaluate(P(req).orgId, A(req), P(req).id)));
  r.post(`${b}/checklists/:id/controls/:code/task`, ...manage, validate({ params: idParams.extend({ code: z.string().max(80) }),
    body: z.strictObject({ owner, dueAt: iso, severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]) }) }), h((req) => s.createTask(P(req).orgId, A(req), P(req).id, P(req).code, req.body), 201));
  r.patch(`${b}/tasks/:id`, ...manage, validate({ params: idParams, body: z.strictObject({ status: z.enum(["OPEN", "IN_PROGRESS", "REMEDIATED", "ACCEPTED"]) }) }),
    h((req) => s.setTaskStatus(P(req).orgId, A(req), P(req).id, req.body.status)));

  // evidence files (multipart: file, entityType, entityId, controlCode?, description?)
  const oneFile: RequestHandler = (req, res, next) =>
    upload.single("file")(req, res, (err?: unknown) =>
      next(err ? new BadRequestError(err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE" ? "Files can be at most 10 MB." : "Upload one file in the field named \"file\".") : undefined));
  const fileFields = z.object({ entityType: z.enum(["CONTROL", "DPIA", "RISK", "ACTIVITY"]), entityId: z.string().uuid(), controlCode: z.string().max(80).optional(), description: z.string().max(1000).optional() });
  r.post(`${b}/files`, ...manage, validate({ params: orgParams }), oneFile, h(async (req) => {
    if (!req.file) throw new BadRequestError("Attach a file.");
    const unsafe = await refuseIfUnsafe(req.file); if (unsafe) throw new BadRequestError(unsafe);
    const f = fileFields.safeParse(req.body ?? {});
    if (!f.success) throw new BadRequestError("Say what the file belongs to.");
    if (f.data.entityType === "CONTROL" && !f.data.controlCode) throw new BadRequestError("Say which checklist item the file belongs to.");
    return s.addFile(P(req).orgId, A(req), { entityType: f.data.entityType, entityId: f.data.entityId, controlCode: f.data.controlCode ?? null,
      file: { name: req.file.originalname, type: req.file.mimetype, data: req.file.buffer }, description: f.data.description ?? "" });
  }, 201));
  r.get(`${b}/files`, ...read, validate({ params: orgParams, query: z.object({ entityType: z.enum(["CONTROL", "DPIA", "RISK", "ACTIVITY"]), entityId: z.string().uuid() }) }),
    h(async (req, res) => { const q = (res.locals.query ?? req.query) as { entityType: string; entityId: string }; return { data: await s.listFiles(P(req).orgId, A(req), q.entityType, q.entityId) }; }));
  r.get(`${b}/files/:id`, ...read, validate({ params: idParams }), async (req, res, next) => {
    try {
      const f = await s.getFile(P(req).orgId, A(req), P(req).id);
      res.set({ "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${f.fileName.replace(/[^A-Za-z0-9._ -]/g, "_")}"`, "X-Content-Type-Options": "nosniff" }).send(f.content);
    } catch (e) { next(e); }
  });
  r.delete(`${b}/files/:id`, ...manage, validate({ params: idParams }), h((req) => s.deleteFile(P(req).orgId, A(req), P(req).id)));
  return r;
}
