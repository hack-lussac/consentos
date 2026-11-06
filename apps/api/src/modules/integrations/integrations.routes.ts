import { Router, type RequestHandler } from "express";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import { IntegrationsService } from "./integrations.service.js";
import { apiKeyAuthentication, type ApiKeyRequest } from "./api-key-auth.js";
import type { ConsentService } from "../consent/index.js";
import { adminRecordBody, adminWithdrawBody, subjectBody } from "../consent/index.js";
import { withTenant } from "../../database/index.js";
import { orgParams, keyBody, webhookBody, idParams, machinePrivacyQuery, webhookActiveBody, deliveryListQuery } from "./integrations.schemas.js";
import type { RateLimiter } from "../auth/index.js";


export function integrationsRouter(d: { db: Db; authenticate: RequestHandler; resolver: PermissionResolver; consent: ConsentService; limiter?: RateLimiter }): Router {
  const r = Router(); const svc = new IntegrationsService(d.db); const base = "/organizations/:orgId/integrations";
  r.get("/integrations/machine/whoami", apiKeyAuthentication(d.db, undefined, d.limiter), (req, res) => res.json({ data: (req as ApiKeyRequest).apiKeyPrincipal }));

  // Machine-to-machine API. The organization is derived exclusively from the validated API key;
  // callers cannot supply an orgId and therefore cannot switch tenant context.
  r.post("/integrations/machine/consents/lookup", apiKeyAuthentication(d.db, "consent:read", d.limiter), validate({ body: subjectBody }), async (req, res) => {
    const principal = (req as ApiKeyRequest).apiKeyPrincipal!;
    const result = await d.consent.lookup(principal.organizationId, { userId: null, requestId: req.requestId, ip: null }, req.body.subjectKind, req.body.subjectRef);
    res.json({ data: result });
  });
  r.post("/integrations/machine/consents/receipt", apiKeyAuthentication(d.db, "consent:read", d.limiter), validate({ body: subjectBody }), async (req, res) => {
    const principal = (req as ApiKeyRequest).apiKeyPrincipal!;
    const result = await d.consent.receipt(principal.organizationId, { userId: null, requestId: req.requestId, ip: null }, req.body.subjectKind, req.body.subjectRef);
    res.json({ data: result });
  });
  r.post("/integrations/machine/consents", apiKeyAuthentication(d.db, "consent:write", d.limiter), validate({ body: adminRecordBody }), async (req, res) => {
    const principal = (req as ApiKeyRequest).apiKeyPrincipal!;
    const b = req.body;
    const result = await d.consent.record(principal.organizationId, { userId: null, requestId: req.requestId, ip: null }, {
      websiteId: b.websiteId, subjectRef: b.subjectRef, subjectKind: b.subjectKind, decisions: b.decisions,
      method: "api", jurisdiction: b.jurisdiction ?? null,
    });
    res.status(201).json({ data: result });
  });
  r.post("/integrations/machine/consents/withdraw", apiKeyAuthentication(d.db, "consent:write", d.limiter), validate({ body: adminWithdrawBody }), async (req, res) => {
    const principal = (req as ApiKeyRequest).apiKeyPrincipal!;
    const b = req.body;
    const result = await d.consent.withdraw(principal.organizationId, { userId: null, requestId: req.requestId, ip: null }, {
      websiteId: b.websiteId, subjectRef: b.subjectRef, subjectKind: b.subjectKind, purposes: b.purposes, method: "api",
    });
    res.status(201).json({ data: result });
  });
  r.get("/integrations/machine/privacy/requests", apiKeyAuthentication(d.db, "privacy:read", d.limiter), validate({ query: machinePrivacyQuery }), async (req, res) => {
    const principal = (req as ApiKeyRequest).apiKeyPrincipal!;
    const limit = Number(req.query.limit ?? 50);
    const status = typeof req.query.status === "string" ? req.query.status : null;
    const data = await withTenant(d.db, { organizationId: principal.organizationId, userId: null }, tx => tx.$queryRaw`
      SELECT id, request_type AS type, status, jurisdiction, due_at AS "dueAt", created_at AS "createdAt", updated_at AS "updatedAt"
      FROM privacy_requests WHERE organization_id = ${principal.organizationId}::uuid
      AND (${status}::text IS NULL OR status::text = ${status})
      ORDER BY created_at DESC LIMIT ${limit}`);
    res.json({ data });
  });

  r.use(base, d.authenticate);
  const inOrg = orgContext(d.resolver);
  const read = [inOrg, requirePermission("webhook:read")];
  const manage = [inOrg, requirePermission("webhook:manage")];
  r.get(`${base}/api-keys`, ...read, validate({ params: orgParams }), async (req,res) => res.json({ data: await svc.listApiKeys(req.org!.orgId, req.auth!.userId) }));
  r.post(`${base}/api-keys`, ...manage, validate({ params: orgParams, body: keyBody }), async (req,res) => res.status(201).json(await svc.createApiKey(req.org!.orgId, req.auth!.userId, req.body)));
  r.post(`${base}/api-keys/:id/rotate`, ...manage, validate({ params: idParams }), async (req,res) => res.json(await svc.rotateApiKey(req.org!.orgId, req.auth!.userId, req.params.id as string)));
  r.delete(`${base}/api-keys/:id`, ...manage, validate({ params: idParams }), async (req,res) => { const result = await svc.revokeApiKey(req.org!.orgId, req.auth!.userId, req.params.id as string); if (!result.count) return res.status(404).json({ error: { code: "not_found", message: "API key not found or already revoked." } }); return res.status(204).end(); });
  r.get(`${base}/webhooks`, ...read, validate({ params: orgParams }), async (req,res) => res.json({ data: await svc.listWebhooks(req.org!.orgId, req.auth!.userId) }));
  r.post(`${base}/webhooks`, ...manage, validate({ params: orgParams, body: webhookBody }), async (req,res) => res.status(201).json(await svc.createWebhook(req.org!.orgId, req.auth!.userId, req.body)));
  r.post(`${base}/webhooks/:id/rotate-secret`, ...manage, validate({ params: idParams }), async (req,res) => res.json(await svc.rotateWebhookSecret(req.org!.orgId, req.auth!.userId, req.params.id as string)));
  r.patch(`${base}/webhooks/:id`, ...manage, validate({ params: idParams, body: webhookActiveBody }), async (req,res) => { const result = await svc.setWebhookActive(req.org!.orgId, req.auth!.userId, req.params.id as string, req.body.isActive); if (!result.count) return res.status(404).json({ error: { code: "not_found", message: "Webhook endpoint not found." } }); return res.status(204).end(); });
  r.post(`${base}/webhooks/:id/test`, ...manage, validate({ params: idParams }), async (req,res) => res.status(202).json({ data: await svc.sendTestWebhook(req.org!.orgId, req.auth!.userId, req.params.id as string) }));
  r.post(`${base}/deliveries/:id/retry`, ...manage, validate({ params: idParams }), async (req,res) => { const result = await svc.retryDelivery(req.org!.orgId, req.auth!.userId, req.params.id as string); if (!result.count) return res.status(409).json({ error: { code: "delivery_not_retryable", message: "Only failed deliveries can be retried." } }); return res.status(202).json({ data: { queued: true } }); });
  r.get(`${base}/deliveries`, ...read, validate({ params: orgParams, query: deliveryListQuery }), async (req,res) => res.json({ data: await svc.listDeliveries(req.org!.orgId, req.auth!.userId, Number(req.query.limit ?? 50)) }));
  return r;
}
