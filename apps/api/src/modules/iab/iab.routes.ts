import { Router, type Request, type RequestHandler } from "express";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import type { AuditService } from "../audit/audit.service.js";
import { IabService, iabAssets } from "./iab.service.js";

const site = z.object({ orgId: z.string().uuid(), websiteId: z.string().uuid() });
const settingsBody = z.strictObject({
  tcfEnabled: z.boolean(), gppEnabled: z.boolean(),
  cmpId: z.number().int().min(0).max(4095), cmpVersion: z.number().int().min(1).max(4095),
  publisherCc: z.string().regex(/^[A-Z]{2}$/),
  tcfRegions: z.array(z.enum(["IN", "EU", "UK", "US-CA", "US", "OTHER"])).max(6),
  vendorIds: z.array(z.number().int().min(1).max(100000)).max(2000),
  gppStateSections: z.boolean(),
}).refine((s) => !(s.tcfEnabled || s.gppEnabled) || s.cmpId >= 2, {
  path: ["cmpId"],
  message: "TCF and GPP need the CMP ID that IAB Europe issues when it registers a consent platform (2 or higher). Leave them off until you have it.",
});

/** Staff routes: TCF / GPP settings per website and the vendor list to choose from. */
export function iabRouter(d: { db: Db; audit: AuditService; authenticate: RequestHandler; resolver: PermissionResolver; service?: IabService }): Router {
  const r = Router();
  const svc = d.service ?? new IabService(d.db, d.audit);
  r.use("/organizations/:orgId/websites/:websiteId/iab", d.authenticate);
  r.use("/organizations/:orgId/iab", d.authenticate);
  const inOrg = orgContext(d.resolver);
  const P = (req: Request) => req.params as { orgId: string; websiteId: string };
  r.get("/organizations/:orgId/websites/:websiteId/iab", inOrg, requirePermission("website:read"), validate({ params: site }),
    async (req, res) => { res.json(await svc.get(P(req).orgId, req.auth!.userId, P(req).websiteId)); });
  r.put("/organizations/:orgId/websites/:websiteId/iab", inOrg, requirePermission("website:manage"), validate({ params: site, body: settingsBody }),
    async (req, res) => { res.json(await svc.save(P(req).orgId, req.auth!.userId, P(req).websiteId, req.body)); });
  r.get("/organizations/:orgId/iab/vendors", inOrg, requirePermission("website:read"),
    validate({ params: z.object({ orgId: z.string().uuid() }), query: z.object({ q: z.string().max(100).optional() }) }),
    async (_req, res) => { const q = (res.locals.query ?? {}) as { q?: string }; res.json(await svc.vendors(q.q ?? "")); });
  return r;
}

/**
 * Public routes for websites (mounted under /public/v1):
 *  GET /iab/consentos-iab.js       the TCF/GPP browser module (cached by version in the URL)
 *  GET /w/<publicKey>/tcf.json     this website's vendor list and TCF settings
 * Both are public by design (no secrets) and readable cross-site.
 */
export function iabPublicRouter(d: { db: Db; svc: { resolvePublicKey(key: string): Promise<{ organizationId: string; websiteId: string; name: string } | null> }; service?: IabService }): Router {
  const r = Router();
  const svc = d.service ?? new IabService(d.db, null as never);
  const send = (req: Request, res: import("express").Response, body: string, type: string, cache: string) => {
    res.set({ "Content-Type": type, "Cache-Control": cache, "Cross-Origin-Resource-Policy": "cross-origin", "Access-Control-Allow-Origin": "*" }).vary("Accept-Encoding");
    if (/\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) res.set("Content-Encoding", "gzip").send(gzipSync(body));
    else res.send(body);
  };
  let bundleGz: Buffer | null = null;
  r.get("/iab/consentos-iab.js", (req, res) => {
    const { bundle } = iabAssets();
    res.set({ "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=86400", "Cross-Origin-Resource-Policy": "cross-origin", "Access-Control-Allow-Origin": "*" }).vary("Accept-Encoding");
    if (/\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) { bundleGz ??= gzipSync(bundle, { level: 9 }); res.set("Content-Encoding", "gzip").send(bundleGz); }
    else res.send(bundle);
  });
  r.get("/w/:key/tcf.json", async (req, res, next) => {
    try {
      const key = String(req.params.key);
      const site = /^[A-Za-z0-9_-]{8,120}$/.test(key) ? await d.svc.resolvePublicKey(key) : null;
      const out = site ? await svc.publicTcf(site.organizationId, site.websiteId, site.name) : null;
      if (!out) { res.set("Access-Control-Allow-Origin", "*").status(404).json({ error: "TCF is not switched on for this website." }); return; }
      send(req, res, JSON.stringify(out), "application/json; charset=utf-8", "public, max-age=3600");
    } catch (err) { next(err); }
  });
  return r;
}
