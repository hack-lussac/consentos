import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { PROVIDERS, type DataConnectService } from "./dataconnect.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const connParams = z.object({ orgId: z.string().uuid(), connectionId: z.string().uuid() });
const reqParams = z.object({ orgId: z.string().uuid(), requestId: z.string().uuid() });
const s = (max: number) => z.string().trim().max(max).optional();
const createBody = z.strictObject({
  provider: z.enum(PROVIDERS),
  name: z.string().trim().max(80).default(""),
  shop: s(255), instanceUrl: s(255), accessToken: s(4000), clientId: s(500), clientSecret: s(1000), apiKey: s(200),
});

/** Customer systems (Shopify, HubSpot, Salesforce) and their use on privacy requests. */
export function dataConnectRouter(d: { svc: DataConnectService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const actor = (req: Request) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const guard = (...perms: Parameters<typeof requirePermission>[0][]) => [d.authenticate, orgContext(d.resolver), ...perms.map((p) => requirePermission(p))];
  const c = "/organizations/:orgId/data-connections";
  const pr = "/organizations/:orgId/privacy/requests/:requestId/data-connections";

  r.get(c, ...guard("privacy_ops:read"), validate({ params: orgParams }), async (req, res) => {
    res.json({ data: await d.svc.list(req.org!, actor(req)) });
  });
  r.post(c, ...guard("webhook:manage"), validate({ params: orgParams, body: createBody }), async (req, res) => {
    res.status(201).json(await d.svc.create(req.org!, actor(req), req.body));
  });
  r.post(`${c}/:connectionId/test`, ...guard("webhook:manage"), validate({ params: connParams }), async (req, res) => {
    res.json(await d.svc.test(req.org!, actor(req), req.params.connectionId as string));
  });
  r.delete(`${c}/:connectionId`, ...guard("webhook:manage"), validate({ params: connParams }), async (req, res) => {
    await d.svc.remove(req.org!, actor(req), req.params.connectionId as string);
    res.status(204).end();
  });

  r.post(`${pr}/find`, ...guard("privacy_ops:manage"), validate({ params: reqParams }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(await d.svc.find(req.org!, actor(req), req.params.requestId as string));
  });
  r.post(`${pr}/erase`, ...guard("privacy_ops:manage", "dsr:erasure_confirm"),
    validate({ params: reqParams, body: z.strictObject({ connectionIds: z.array(z.string().uuid()).min(1).max(10), confirm: z.literal(true) }) }),
    async (req, res) => {
      res.json(await d.svc.erase(req.org!, actor(req), req.params.requestId as string, req.body.connectionIds));
    });
  r.get(`${pr}/runs`, ...guard("privacy_ops:read"), validate({ params: reqParams }), async (req, res) => {
    res.json({ data: await d.svc.runs(req.org!, actor(req), req.params.requestId as string) });
  });
  return r;
}
