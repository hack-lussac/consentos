import express, { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Actor, BillingService } from "./billing.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const checkoutBody = z.strictObject({
  planKey: z.string().regex(/^[a-z]{2,20}$/), period: z.enum(["monthly", "yearly"]),
  buyer: z.strictObject({ name: z.string().trim().min(1).max(160), gstin: z.string().trim().max(15).default(""), address: z.string().trim().max(400).default("") }),
});
const verifyBody = z.strictObject({ orderId: z.string().min(5).max(80), paymentId: z.string().min(5).max(80), signature: z.string().min(20).max(200) });

/**
 * GET  /organizations/:orgId/billing                 is online payment on (test or live)
 * POST /organizations/:orgId/billing/checkout        start a payment for a plan (organization:update)
 * POST /organizations/:orgId/billing/verify          confirm a finished payment, switches the plan on (organization:update)
 * GET  /organizations/:orgId/billing/invoices        list, and /invoices/:id for one (organization:read)
 */
export function billingRouter(d: { service: BillingService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const base = "/organizations/:orgId/billing";
  const inOrg = orgContext(d.resolver);
  r.get(base, d.authenticate, inOrg, requirePermission("organization:read"), validate({ params: orgParams }), (_req, res) => { res.set("Cache-Control", "no-store").json(d.service.config()); });
  r.post(`${base}/checkout`, d.authenticate, inOrg, requirePermission("organization:update"), validate({ params: orgParams, body: checkoutBody }), async (req, res, next) => {
    try { res.json(await d.service.checkout(req.org!.orgId, actor(req), req.body)); } catch (e) { next(e); }
  });
  r.post(`${base}/verify`, d.authenticate, inOrg, requirePermission("organization:update"), validate({ params: orgParams, body: verifyBody }), async (req, res, next) => {
    try { res.json(await d.service.verify(req.org!.orgId, actor(req), req.body)); } catch (e) { next(e); }
  });
  r.get(`${base}/invoices`, d.authenticate, inOrg, requirePermission("organization:read"), validate({ params: orgParams }), async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json({ data: await d.service.invoices(req.org!.orgId, actor(req)) }); } catch (e) { next(e); }
  });
  r.get(`${base}/invoices/:id`, d.authenticate, inOrg, requirePermission("organization:read"), validate({ params: idParams }), async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json(await d.service.invoice(req.org!.orgId, actor(req), String(req.params.id))); } catch (e) { next(e); }
  });
  return r;
}

/** Public: POST /public/v1/billing/razorpay-webhook (Razorpay calls this; the signature is checked, never a login). */
export function billingWebhookRouter(service: BillingService): Router {
  const r = Router();
  r.post("/billing/razorpay-webhook", express.text({ type: "application/json", limit: "64kb" }), async (req, res, next) => {
    try {
      const out = await service.webhook(typeof req.body === "string" ? req.body : "", String(req.get("x-razorpay-signature") ?? ""));
      res.status(200).json(out);
    } catch (e) { next(e); }
  });
  return r;
}
