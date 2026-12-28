import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { PlatformService } from "./platform.service.js";

const org = z.object({ orgId: z.string().uuid() });
const grant = z.object({ orgId: z.string().uuid(), grantId: z.string().uuid() });
const list = z.object({ search: z.string().trim().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).default(0) });
const status = z.strictObject({ reason: z.string().trim().min(10).max(500) });
const request = z.strictObject({ reason: z.string().trim().min(10).max(500), level: z.enum(["read", "manage"]).default("read") });
const decision = z.strictObject({ hours: z.number().int().min(1).max(72).optional(), level: z.enum(["read", "manage"]).optional() });

/**
 * The platform console (staff of the product) and the company-side approval of support access.
 * Platform routes need a platform role AND two-step sign-in; the database functions check both again.
 */
export function platformRouter(d: { svc: PlatformService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const { svc } = d;
  const actor = (req: Request) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const guard = (p: Parameters<typeof requirePermission>[0]) => [d.authenticate, orgContext(d.resolver), requirePermission(p)];
  const P = "/platform";
  r.get(`${P}/me`, d.authenticate, async (req, res) => { res.json(await svc.whoami(actor(req))); });
  r.get(`${P}/organizations`, d.authenticate, validate({ query: list }), async (req, res) => { res.json(await svc.organizations(actor(req), req.query as never)); });
  r.post(`${P}/organizations/:orgId/suspend`, d.authenticate, validate({ params: org, body: status }), async (req, res) => { res.json(await svc.setStatus(actor(req), req.params.orgId as string, "suspended", req.body.reason)); });
  r.post(`${P}/organizations/:orgId/restore`, d.authenticate, validate({ params: org, body: status }), async (req, res) => { res.json(await svc.setStatus(actor(req), req.params.orgId as string, "active", req.body.reason)); });
  r.get(`${P}/support-access`, d.authenticate, async (req, res) => { res.json({ items: await svc.myGrants(actor(req)) }); });
  r.post(`${P}/organizations/:orgId/support-access`, d.authenticate, validate({ params: org, body: request }), async (req, res) => { res.status(201).json(await svc.requestAccess(actor(req), req.params.orgId as string, req.body.reason, req.body.level)); });
  r.delete(`${P}/organizations/:orgId/support-access/:grantId`, d.authenticate, validate({ params: grant }), async (req, res) => { res.json(await svc.endMine(actor(req), req.params.orgId as string, req.params.grantId as string)); });

  const b = "/organizations/:orgId/support-access";
  r.get(b, ...guard("organization:update"), validate({ params: org }), async (req, res) => { res.json({ items: await svc.listForOrg(req.org!, actor(req)) }); });
  for (const a of ["approve", "deny", "revoke"] as const) {
    r.post(`${b}/:grantId/${a}`, ...guard("organization:update"), validate({ params: grant, body: decision }), async (req, res) => { res.json(await svc.decide(req.org!, actor(req), req.params.grantId as string, { action: a, ...req.body })); });
  }
  return r;
}
