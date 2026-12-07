import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { ConsentService } from "./consent.service.js";
import {
  adminRecordBody,
  adminWithdrawBody,
  analyticsQuery,
  purposeCreateBody,
  purposeKey,
  purposeUpdateBody,
  subjectBody,
  versionBody,
  websiteCreateBody,
  websiteUpdateBody,
} from "./schemas.js";

const websiteParams = z.object({ orgId: z.string().uuid(), websiteId: z.string().uuid() });
const purposeParams = z.object({ orgId: z.string().uuid(), key: purposeKey });

export function consentRouter(d: {
  svc: ConsentService;
  authenticate: RequestHandler;
  resolver: PermissionResolver;
}): Router {
  const { svc } = d;
  const r = Router();
  const base = "/organizations/:orgId";
  r.use(
    [`${base}/websites`, `${base}/consent-purposes`, `${base}/consents`, `${base}/consent-analytics`],
    d.authenticate,
  );
  const inOrg = orgContext(d.resolver);
  const guard = (p: Parameters<typeof requirePermission>[0]) => [inOrg, requirePermission(p)];
  const actor = (req: Request) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const org = (req: Request) => req.org!.orgId;

  // websites
  r.get(
    `${base}/websites`,
    ...guard("website:read"),
    async (req, res) => void res.json({ data: await svc.listWebsites(org(req), actor(req)) }),
  );
  r.post(
    `${base}/websites`,
    ...guard("website:manage"),
    validate({ body: websiteCreateBody }),
    async (req, res) => void res.status(201).json(await svc.createWebsite(org(req), actor(req), req.body)),
  );
  r.patch(
    `${base}/websites/:websiteId`,
    ...guard("website:manage"),
    validate({ params: websiteParams, body: websiteUpdateBody }),
    async (req, res) => {
      await svc.updateWebsite(org(req), actor(req), req.params.websiteId as string, req.body);
      res.status(204).end();
    },
  );
  r.post(
    `${base}/websites/:websiteId/rotate-key`,
    ...guard("website:manage"),
    validate({ params: websiteParams }),
    async (req, res) => void res.json(await svc.rotateKey(org(req), actor(req), req.params.websiteId as string)),
  );
  r.get(
    `${base}/websites/:websiteId/consent-chain/verify`,
    ...guard("consent:read"),
    validate({ params: websiteParams }),
    async (req, res) => void res.json(await svc.verifyChain(org(req), actor(req), req.params.websiteId as string)),
  );

  // purposes
  r.get(
    `${base}/consent-purposes`,
    ...guard("consent_purpose:read"),
    async (req, res) => void res.json({ data: await svc.listPurposes(org(req), actor(req)) }),
  );
  r.post(
    `${base}/consent-purposes`,
    ...guard("consent_purpose:manage"),
    validate({ body: purposeCreateBody }),
    async (req, res) => void res.status(201).json(await svc.createPurpose(org(req), actor(req), req.body)),
  );
  r.patch(
    `${base}/consent-purposes/:key`,
    ...guard("consent_purpose:manage"),
    validate({ params: purposeParams, body: purposeUpdateBody }),
    async (req, res) => {
      await svc.updatePurpose(org(req), actor(req), req.params.key as string, req.body);
      res.status(204).end();
    },
  );
  r.get(
    `${base}/consent-purposes/:key/versions`,
    ...guard("consent_purpose:read"),
    validate({ params: purposeParams }),
    async (req, res) => void res.json({ data: await svc.listVersions(org(req), actor(req), req.params.key as string) }),
  );
  r.post(
    `${base}/consent-purposes/:key/versions`,
    ...guard("consent_purpose:manage"),
    validate({ params: purposeParams, body: versionBody }),
    async (req, res) =>
      void res.status(201).json(await svc.publishVersion(org(req), actor(req), req.params.key as string, req.body)),
  );

  // consents (the person's ID travels in the body, never in the URL)
  r.post(`${base}/consents`, ...guard("consent:write"), validate({ body: adminRecordBody }), async (req, res) => {
    const b = req.body;
    res.status(201).json(
      await svc.record(org(req), actor(req), {
        websiteId: b.websiteId,
        subjectRef: b.subjectRef,
        subjectKind: b.subjectKind,
        decisions: b.decisions,
        method: "api",
        jurisdiction: b.jurisdiction ?? null,
      }),
    );
  });
  r.post(
    `${base}/consents/lookup`,
    ...guard("consent:read"),
    validate({ body: subjectBody }),
    async (req, res) =>
      void res.json(await svc.lookup(org(req), actor(req), req.body.subjectKind, req.body.subjectRef)),
  );
  r.post(
    `${base}/consents/withdraw`,
    ...guard("consent:write"),
    validate({ body: adminWithdrawBody }),
    async (req, res) => {
      const b = req.body;
      res.status(201).json(
        await svc.withdraw(org(req), actor(req), {
          websiteId: b.websiteId,
          subjectKind: b.subjectKind,
          subjectRef: b.subjectRef,
          purposes: b.purposes,
          method: "api",
        }),
      );
    },
  );
  r.get(
    `${base}/consents/recent`,
    ...guard("consent:read"),
    validate({ query: z.object({ websiteId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }) }),
    async (req, res) => void res.json({ data: await svc.recent(org(req), actor(req), res.locals.query) }),
  );
  r.post(
    `${base}/consents/receipt`,
    ...guard("consent:read"),
    validate({ body: subjectBody }),
    async (req, res) =>
      void res.json(await svc.receipt(org(req), actor(req), req.body.subjectKind, req.body.subjectRef)),
  );

  r.get(
    `${base}/consent-analytics`,
    ...guard("consent:read"),
    validate({ query: analyticsQuery }),
    async (req, res) => void res.json(await svc.analytics(org(req), actor(req), res.locals.query)),
  );
  return r;
}
