import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { IdentityService } from "./identity.service.js";

const params = z.object({ orgId: z.string().uuid() });

const tokenParams = z.object({ orgId: z.string().uuid(), tokenId: z.string().uuid() });
const samlBody = z.strictObject({ idpEntityId: z.string().min(3).max(500), ssoUrl: z.string().min(8).max(1000), idpCert: z.string().max(20000).optional(), enabled: z.boolean() });
const tokenBody = z.strictObject({ name: z.string().trim().min(2).max(80), roleKey: z.string().min(2).max(60) });

/** Administrator settings for company sign-in (SAML) and user sync (SCIM). */
export function identityRouter(d: { svc: IdentityService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const { svc } = d;
  const actor = (req: Request) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const guard = (p: Parameters<typeof requirePermission>[0]) => [d.authenticate, orgContext(d.resolver), requirePermission(p)];
  const b = "/organizations/:orgId/identity";
  r.get(b, ...guard("organization:update"), validate({ params }), async (req, res) => { res.json(await svc.get(req.org!, actor(req))); });
  r.put(`${b}/saml`, ...guard("organization:update"), validate({ params, body: samlBody }), async (req, res) => { res.json(await svc.saveSaml(req.org!, actor(req), req.body)); });
  r.delete(`${b}/saml`, ...guard("organization:update"), validate({ params }), async (req, res) => { res.json(await svc.removeSaml(req.org!, actor(req))); });
  r.post(`${b}/scim-tokens`, ...guard("organization:update"), validate({ params, body: tokenBody }), async (req, res) => { res.status(201).json(await svc.createScimToken(req.org!, actor(req), req.body)); });
  r.delete(`${b}/scim-tokens/:tokenId`, ...guard("organization:update"), validate({ params: tokenParams }), async (req, res) => { res.json(await svc.revokeScimToken(req.org!, actor(req), req.params.tokenId as string)); });
  return r;
}
