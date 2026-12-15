import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import { ComplianceService } from "./compliance.service.js";
import { CompliancePostureService } from "./compliance-posture.service.js";
import { ComplianceAutoService } from "./compliance-auto.js";
import type { EmailSender } from "../notifications/index.js";
import { activityBody, assessmentBody, approvalBody, controlMapBody, dpiaBody, evidenceBody, evidenceQuery, findingBody, frameworkQuery, itemParams, listQuery, orgParams, riskBody } from "./compliance.schemas.js";

export function complianceRouter(d: { db: Db; authenticate: RequestHandler; resolver: PermissionResolver; email?: EmailSender; publicWebUrl?: string }): Router {
  const r = Router();
  const svc = new ComplianceService(d.db);
  const posture = new CompliancePostureService(d.db);
  const auto = new ComplianceAutoService(d.db, posture, { email: d.email, publicWebUrl: d.publicWebUrl });
  const base = "/organizations/:orgId/compliance";
  r.use(base, d.authenticate);
  const inOrg = orgContext(d.resolver);
  const read = [inOrg, requirePermission("compliance:read")];
  const manage = [inOrg, requirePermission("compliance:manage")];

  const resources = [
    ["activities", activityBody],
    ["dpias", dpiaBody],
    ["risks", riskBody],
    ["assessments", assessmentBody],
  ] as const;

  for (const [kind, schema] of resources) {
    r.get(`${base}/${kind}`, ...read, validate({ params: orgParams, query: listQuery }), async (req, res) => {
      const q = res.locals.query as { limit?: number };
      res.json({ data: await svc.list(req.org!.orgId, req.auth!.userId, kind, q.limit ?? 50) });
    });
    r.post(`${base}/${kind}`, ...manage, validate({ params: orgParams, body: schema }), async (req, res) => {
      res.status(201).json(await svc.create(req.org!.orgId, req.auth!.userId, kind, req.body));
    });
  }

  r.post(`${base}/assessments/:itemId/findings`, ...manage,
    validate({ params: itemParams, body: findingBody }), async (req, res) => {
      res.status(201).json(await svc.addFinding(req.org!.orgId, req.auth!.userId, req.params.itemId as string, req.body));
    });
  r.patch(`${base}/findings/:itemId`, ...manage,
    validate({ params: itemParams, body: findingBody.partial() }), async (req, res) => {
      res.json(await svc.updateFinding(req.org!.orgId, req.auth!.userId, req.params.itemId as string, req.body));
    });

  r.get(`${base}/framework-controls`, ...read, validate({ params: orgParams, query: frameworkQuery }), async (req, res) => {
    const q = res.locals.query as { framework?: string };
    res.json({ data: await svc.listFrameworkControls(req.org!.orgId, req.auth!.userId, q.framework) });
  });
  r.get(`${base}/assessments/:itemId/controls`, ...read, validate({ params: itemParams }), async (req, res) => {
    res.json({ data: await svc.listAssessmentControls(req.org!.orgId, req.auth!.userId, req.params.itemId as string) });
  });
  r.put(`${base}/assessments/:itemId/controls`, ...manage, validate({ params: itemParams, body: controlMapBody }), async (req, res) => {
    res.json(await svc.mapControl(req.org!.orgId, req.auth!.userId, req.params.itemId as string, req.body));
  });
  r.get(`${base}/evidence`, ...read, validate({ params: orgParams, query: evidenceQuery }), async (req, res) => {
    const q = res.locals.query as { entityType?: string; entityId?: string };
    res.json({ data: await svc.listEvidence(req.org!.orgId, req.auth!.userId, q.entityType, q.entityId) });
  });
  r.post(`${base}/evidence`, ...manage, validate({ params: orgParams, body: evidenceBody }), async (req, res) => {
    res.status(201).json(await svc.addEvidence(req.org!.orgId, req.auth!.userId, req.body));
  });
  r.post(`${base}/assessments/:itemId/decision`, ...manage, validate({ params: itemParams, body: approvalBody }), async (req, res) => {
    res.json(await svc.decideAssessment(req.org!.orgId, req.auth!.userId, req.params.itemId as string, req.body.decision, req.body.comment));
  });
  r.get(`${base}/due-items`, ...read, validate({ params: orgParams }), async (req, res) => {
    res.json({ data: await svc.dueItems(req.org!.orgId, req.auth!.userId) });
  });
  r.get(`${base}/posture`, ...read, validate({ params: orgParams, query: z.strictObject({ websiteId: z.string().uuid().optional() }) }), async (req, res) => {
    const q = res.locals.query as { websiteId?: string };
    res.json(await posture.evaluate(req.org!.orgId, req.auth!.userId, q.websiteId ?? null));
  });
  r.post(`${base}/assessments/:itemId/auto-evaluate`, ...manage, validate({ params: itemParams }), async (req, res) => {
    res.json(await posture.applyToAssessment(req.org!.orgId, req.auth!.userId, req.params.itemId as string));
  });
  r.get(`${base}/history`, ...read, validate({ params: orgParams, query: z.strictObject({ days: z.coerce.number().int().min(7).max(365).optional() }) }), async (req, res) => {
    res.json(await auto.history(req.org!.orgId, req.auth!.userId, (res.locals.query as { days?: number }).days ?? 90));
  });
  r.get(`${base}/tasks`, ...read, validate({ params: orgParams }), async (req, res) => {
    res.json(await auto.tasks(req.org!.orgId, req.auth!.userId));
  });
  r.get(`${base}/report-data`, ...read, validate({ params: orgParams }), async (req, res) => {
    res.json(await auto.report(req.org!.orgId, req.auth!.userId));
  });
  r.get(`${base}/auto`, ...read, validate({ params: orgParams }), async (req, res) => {
    res.json(await auto.state(req.org!.orgId, req.auth!.userId));
  });
  r.put(`${base}/auto`, ...manage, validate({ params: orgParams, body: z.strictObject({ enabled: z.boolean() }) }), async (req, res) => {
    res.json(await auto.setEnabled(req.org!.orgId, req.auth!.userId, req.body.enabled));
  });
  r.post(`${base}/run-now`, ...manage, validate({ params: orgParams }), async (req, res) => {
    const result = await auto.runOrg(req.org!.orgId);
    res.json({ result, state: await auto.state(req.org!.orgId, req.auth!.userId) });
  });
  r.get(`${base}/export`, ...read, validate({ params: orgParams }), async (req, res) => {
    res.setHeader("Content-Disposition", 'attachment; filename="consentos-compliance-export.json"');
    res.json(await svc.exportSummary(req.org!.orgId, req.auth!.userId));
  });
  return r;
}
