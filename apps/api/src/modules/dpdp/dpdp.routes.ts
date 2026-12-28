import express, { Router, type Request, type RequestHandler, type Response } from "express";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { BadRequestError, RateLimitedError } from "../../common/errors.js";
import type { Db } from "../../database/index.js";
import { validate } from "../../middleware/validate.js";
import { rateKey, truncateIp, type RateLimiter } from "../auth/index.js";
import { apiKeyAuthentication, type ApiKeyRequest } from "../integrations/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { DpdpService, type Actor } from "./dpdp.service.js";
import type { GuardianService } from "./guardian.service.js";
import type { RetentionService } from "./retention.service.js";
import type { ConsentManagerService } from "./consent-manager.service.js";
import type { SiteScanService } from "./site-scan.service.js";
import { FOURTH_SCHEDULE, ID_TYPES, NOTICE_CSS, NOTICE_LANGUAGES, ORDER_AUTHORITIES, type PublishedNotice } from "./dpdp.rules.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const siteParams = orgParams.extend({ websiteId: z.string().uuid() });
const idParams = orgParams.extend({ id: z.string().uuid() });
const text = (max: number) => z.string().max(max).default("");
const key = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/, "Use lowercase letters, digits, - and _ (2-64 characters).");

const settingsBody = z.strictObject({
  contactName: text(200), contactRole: z.enum(["DPO", "CONTACT"]), contactEmail: text(254), contactPhone: text(40), contactAddress: text(500),
  grievanceUrl: text(500), grievanceDays: z.number().int().min(1).max(90), isSdf: z.boolean(), thirdSchedule: z.enum(["NONE", "ECOMMERCE", "GAMING", "SOCIAL"]),
  children: z.enum(["NO", "POSSIBLE", "YES"]), disabilityGuardians: z.boolean(), exemptions: z.array(z.enum(Object.keys(FOURTH_SCHEDULE) as [string, ...string[]])).max(10),
  guardianLinkDays: z.number().int().min(1).max(30), guardianReview: z.boolean(),
});
const attestBody = z.strictObject({ code: z.string().max(40), done: z.boolean(), note: text(2000) });

const id40 = z.string().trim().min(1).max(40);
const translation = z.object({
  title: z.string().max(200).optional(), intro: z.string().max(4000).optional(), withdraw: z.string().max(2000).optional(), rights: z.string().max(2000).optional(),
  dataItems: z.record(z.string().max(40), z.object({ label: z.string().max(200).optional(), detail: z.string().max(500).optional() })).optional(),
  purposes: z.record(z.string().max(40), z.object({ name: z.string().max(200).optional(), description: z.string().max(2000).optional(), retention: z.string().max(500).optional() })).optional(),
  labels: z.record(z.string().max(40), z.string().max(300)).optional(),
});
const draftSchema = z.object({
  title: text(200), intro: text(4000),
  dataItems: z.array(z.object({ id: id40, label: z.string().max(200), detail: z.string().max(500).optional() })).max(200),
  purposes: z.array(z.object({
    id: id40, name: z.string().max(200), description: z.string().max(2000), dataItemIds: z.array(id40).max(200),
    basis: z.enum(["CONSENT", "LEGITIMATE_USE"]), optional: z.boolean(), retention: text(500),
  })).max(100),
  withdraw: text(2000), withdrawUrl: text(500), rights: text(2000), rightsUrl: text(500), complaintUrl: text(500),
  translations: z.record(z.string().max(8), translation).default({}),
});
const noticeBody = z.strictObject({ draft: draftSchema, bannerLink: z.boolean() });
const publishBody = z.strictObject({ note: text(2000), reconsent: z.boolean() });

const ruleBody = z.strictObject({
  key, name: z.string().trim().min(2).max(200), description: text(2000), anchor: z.enum(["LAST_ACTIVITY", "PURPOSE_END", "COLLECTED"]),
  periodDays: z.number().int().min(1).max(36500), lawDays: z.number().int().min(1).max(36500).nullable(), lawBasis: text(500),
  notify: z.boolean(), thirdSchedule: z.boolean(), active: z.boolean(),
});
const confirmBody = z.strictObject({ recordId: z.string().uuid().optional(), subjectId: z.string().trim().min(1).max(200).optional(), purpose: key.optional(), reference: text(200) })
  .refine((b) => b.recordId || b.subjectId, { message: "Give recordId or subjectId." });
const activityBody = z.strictObject({
  subjectId: z.string().trim().min(1).max(200), purposes: z.array(key).max(50).optional(), at: z.string().datetime({ offset: true }).optional(),
  email: z.string().trim().max(254).nullable().optional(), purposeEnded: z.boolean().optional(),
});

const purpose = z.object({ key, name: z.string().trim().min(2).max(200), description: z.string().trim().min(10).max(1000) });
const guardianBody = z.strictObject({
  kind: z.enum(["CHILD", "DISABILITY"]), childId: z.string().trim().min(1).max(200), childLabel: text(200),
  guardianEmail: z.string().trim().max(254).nullable().optional(), guardianName: z.string().trim().max(200).nullable().optional(),
  purposes: z.array(purpose).min(1).max(30), websiteId: z.string().uuid().nullable().optional(), returnUrl: z.string().trim().max(500).nullable().optional(),
  verifiedByRecords: z.strictObject({ note: z.string().trim().min(5).max(500) }).nullable().optional(),
});
const reviewBody = z.strictObject({ approve: z.boolean(), note: text(2000) });
const managerBody = z.strictObject({
  name: z.string().trim().min(2).max(120), registrationNo: z.string().trim().min(1).max(80), websiteId: z.string().uuid(),
  callbackUrl: z.string().trim().max(500).nullable(), status: z.enum(["ACTIVE", "PAUSED"]).optional(),
  purposeMap: z.record(z.string().trim().min(1).max(64), key).refine((m) => Object.keys(m).length <= 100, "At most 100 purposes."),
});

const actorOf = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
const h = (fn: (req: Request, res: Response) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => {
  try { res.status(status).json(await fn(req, res)); } catch (e) { next(e); }
};

/**
 * Staff routes under /organizations/:orgId/dpdp. Reading needs compliance:read; changes need compliance:manage.
 */
export function dpdpRouter(d: { dpdp: DpdpService; retention: RetentionService; guardians: GuardianService; managers?: ConsentManagerService; scans?: SiteScanService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  const read = [d.authenticate, inOrg, requirePermission("compliance:read")];
  const manage = [d.authenticate, inOrg, requirePermission("compliance:manage")];
  const P = (req: Request) => req.params as { orgId: string; websiteId: string; id: string; docId: string; version: string };
  const base = "/organizations/:orgId/dpdp";

  r.get(`${base}/readiness`, ...read, validate({ params: orgParams }), h((req) => d.dpdp.readiness(P(req).orgId, actorOf(req))));
  r.get(`${base}/settings`, ...read, validate({ params: orgParams }), h((req) => d.dpdp.getSettings(P(req).orgId, actorOf(req))));
  r.put(`${base}/settings`, ...manage, validate({ params: orgParams, body: settingsBody }), h((req) => d.dpdp.saveSettings(P(req).orgId, actorOf(req), req.body)));
  r.post(`${base}/attestations`, ...manage, validate({ params: orgParams, body: attestBody }), h((req) => d.dpdp.attest(P(req).orgId, actorOf(req), req.body.code, req.body.done, req.body.note)));

  r.get(`${base}/notice-templates`, ...read, validate({ params: orgParams }), h((req) => d.dpdp.templates(P(req).orgId, actorOf(req))));
  r.get(`${base}/notices/:websiteId`, ...read, validate({ params: siteParams }), h(async (req) => ({ ...(await d.dpdp.getNotice(P(req).orgId, actorOf(req), P(req).websiteId)), languages: NOTICE_LANGUAGES })));
  r.put(`${base}/notices/:websiteId`, ...manage, validate({ params: siteParams, body: noticeBody }), h((req) => d.dpdp.saveNotice(P(req).orgId, actorOf(req), P(req).websiteId, req.body)));
  r.post(`${base}/notices/:websiteId/publish`, ...manage, validate({ params: siteParams, body: publishBody }), h((req) => d.dpdp.publishNotice(P(req).orgId, actorOf(req), P(req).websiteId, req.body), 201));
  r.get(`${base}/notices/:websiteId/versions/:version`, ...read, validate({ params: siteParams.extend({ version: z.coerce.number().int().min(1) }) }),
    h((req) => d.dpdp.noticeVersion(P(req).orgId, actorOf(req), P(req).websiteId, Number(P(req).version))));

  r.get(`${base}/retention`, ...read, validate({ params: orgParams }), h((req) => d.retention.overview(P(req).orgId, actorOf(req))));
  r.get(`${base}/retention/records`, ...read, validate({ params: orgParams }), h(async (req) => ({ data: await d.retention.recent(P(req).orgId, actorOf(req)) })));
  r.post(`${base}/retention/rules`, ...manage, validate({ params: orgParams, body: ruleBody }), h((req) => d.retention.createRule(P(req).orgId, actorOf(req), req.body), 201));
  r.put(`${base}/retention/rules/:id`, ...manage, validate({ params: idParams, body: ruleBody }), h((req) => d.retention.updateRule(P(req).orgId, actorOf(req), P(req).id, req.body)));
  r.delete(`${base}/retention/rules/:id`, ...manage, validate({ params: idParams }), h((req) => d.retention.deleteRule(P(req).orgId, actorOf(req), P(req).id)));
  r.post(`${base}/retention/confirm`, ...manage, validate({ params: orgParams, body: confirmBody }), h((req) => d.retention.confirmErasure(P(req).orgId, actorOf(req), req.body)));

  r.get(`${base}/guardians`, ...read, validate({ params: orgParams, query: z.object({ scope: z.enum(["open", "all"]).optional() }) }),
    h(async (req, res) => ({ data: await d.guardians.list(P(req).orgId, actorOf(req), ((res.locals.query ?? req.query) as { scope?: "open" | "all" }).scope ?? "all") })));
  r.post(`${base}/guardians`, ...manage, validate({ params: orgParams, body: guardianBody }), h((req) => d.guardians.create(P(req).orgId, actorOf(req), req.body, "APP"), 201));
  r.get(`${base}/guardians/:id`, ...manage, validate({ params: idParams }), h((req) => d.guardians.get(P(req).orgId, actorOf(req), P(req).id)));
  r.post(`${base}/guardians/:id/review`, ...manage, validate({ params: idParams, body: reviewBody }), h((req) => d.guardians.review(P(req).orgId, actorOf(req), P(req).id, req.body.approve, req.body.note)));
  r.post(`${base}/guardians/:id/resend`, ...manage, validate({ params: idParams }), h((req) => d.guardians.resend(P(req).orgId, actorOf(req), P(req).id)));
  r.get(`${base}/guardians/:id/documents/:docId`, ...manage, validate({ params: idParams.extend({ docId: z.string().uuid() }) }), async (req, res, next) => {
    try {
      const f = await d.guardians.document(P(req).orgId, actorOf(req), P(req).id, P(req).docId);
      res.set({ "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${f.fileName.replace(/[^A-Za-z0-9._ -]/g, "_")}"`,
        "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" }).send(f.content);
    } catch (e) { next(e); }
  });

  // Website DPDP scans
  const sc = d.scans;
  if (sc) {
    const scanBody = z.strictObject({ url: z.string().trim().min(4).max(2000) });
    r.get(`${base}/site-scans`, ...read, validate({ params: orgParams }), h((req) => sc.list(P(req).orgId, actorOf(req))));
    r.post(`${base}/site-scans`, ...manage, validate({ params: orgParams, body: scanBody }), h((req) => sc.run(P(req).orgId, actorOf(req), req.body.url), 201));
    r.get(`${base}/site-scans/:id`, ...read, validate({ params: idParams }), h((req) => sc.get(P(req).orgId, actorOf(req), P(req).id)));
    r.delete(`${base}/site-scans/:id`, ...manage, validate({ params: idParams }), h((req) => sc.remove(P(req).orgId, actorOf(req), P(req).id)));
  }

  // Consent Managers registered with the Data Protection Board (Rule 4)
  const cm = d.managers;
  if (cm) {
    r.get(`${base}/consent-managers`, ...read, validate({ params: orgParams }), h((req) => cm.list(P(req).orgId, actorOf(req))));
    r.post(`${base}/consent-managers`, ...manage, validate({ params: orgParams, body: managerBody }), h((req) => cm.create(P(req).orgId, actorOf(req), req.body), 201));
    r.put(`${base}/consent-managers/:id`, ...manage, validate({ params: idParams, body: managerBody }), h((req) => cm.update(P(req).orgId, actorOf(req), P(req).id, req.body)));
    r.post(`${base}/consent-managers/:id/secret`, ...manage, validate({ params: idParams }), h((req) => cm.rotate(P(req).orgId, actorOf(req), P(req).id)));
    r.delete(`${base}/consent-managers/:id`, ...manage, validate({ params: idParams }), h((req) => cm.remove(P(req).orgId, actorOf(req), P(req).id)));
    r.get(`${base}/consent-managers/:id/events`, ...read, validate({ params: idParams }), h((req) => cm.events(P(req).orgId, actorOf(req), P(req).id)));
    r.post(`${base}/consent-managers/:id/test-event`, ...manage, validate({ params: idParams, body: z.strictObject({ event: z.unknown().optional() }) }), h((req) => cm.testEvent(P(req).orgId, actorOf(req), P(req).id, req.body.event)));
    r.post(`${base}/consent-managers/:id/test-callback`, ...manage, validate({ params: idParams }), h((req) => cm.pingCallback(P(req).orgId, actorOf(req), P(req).id)));
  }
  return r;
}

/**
 * Your systems (API key, Developer Portal):
 *   POST /integrations/machine/dpdp/activity               consent:write  a person used the service (resets the erasure clock)
 *   GET  /integrations/machine/dpdp/erasures               consent:read   people due for erasure, with your ids
 *   POST /integrations/machine/dpdp/erasures/confirm       consent:write  you erased them
 *   POST /integrations/machine/dpdp/guardian-requests      consent:write  start parental / guardian consent
 *   GET  /integrations/machine/dpdp/guardian-requests/:id  consent:read   its status
 *   GET  /integrations/machine/dpdp/guardian-status?childId=  consent:read  latest status for a child
 */
export function dpdpMachineRouter(d: { db: Db; limiter?: RateLimiter; retention: RetentionService; guardians: GuardianService }): Router {
  const r = Router();
  const org = (req: Request) => (req as ApiKeyRequest).apiKeyPrincipal!.organizationId;
  const machine: Actor = { userId: null };
  const b = "/integrations/machine/dpdp";
  r.post(`${b}/activity`, apiKeyAuthentication(d.db, "consent:write", d.limiter), validate({ body: activityBody }), h((req) => d.retention.activity(org(req), req.body)));
  r.get(`${b}/erasures`, apiKeyAuthentication(d.db, "consent:read", d.limiter), validate({ query: z.object({ limit: z.coerce.number().int().min(1).max(500).optional() }) }),
    h(async (req, res) => ({ data: await d.retention.dueList(org(req), machine, { includeIds: true, limit: ((res.locals.query ?? {}) as { limit?: number }).limit ?? 100 }) })));
  r.post(`${b}/erasures/confirm`, apiKeyAuthentication(d.db, "consent:write", d.limiter), validate({ body: confirmBody }), h((req) => d.retention.confirmErasure(org(req), machine, req.body)));
  r.post(`${b}/guardian-requests`, apiKeyAuthentication(d.db, "consent:write", d.limiter), validate({ body: guardianBody }), h((req) => d.guardians.create(org(req), machine, req.body, "API"), 201));
  r.get(`${b}/guardian-requests/:id`, apiKeyAuthentication(d.db, "consent:read", d.limiter), validate({ params: z.object({ id: z.string().uuid() }) }),
    h((req) => d.guardians.status(org(req), { id: String(req.params.id) })));
  r.get(`${b}/guardian-status`, apiKeyAuthentication(d.db, "consent:read", d.limiter), validate({ query: z.object({ childId: z.string().min(1).max(200) }) }),
    h(async (req, res) => d.guardians.status(org(req), { childId: ((res.locals.query ?? req.query) as { childId: string }).childId })));
  return r;
}

const submitBody = z.strictObject({
  token: z.string().min(40).max(60), decision: z.enum(["GRANT", "REFUSE"]), granted: z.array(key).max(30).optional(),
  fullName: z.string().max(200).optional(), dateOfBirth: z.string().max(10).optional(), relationship: z.enum(["PARENT", "LAWFUL_GUARDIAN"]).optional(),
  idType: z.enum(Object.keys(ID_TYPES) as [keyof typeof ID_TYPES]).optional(), idLast4: z.string().max(4).optional(),
  authority: z.enum(Object.keys(ORDER_AUTHORITIES) as [keyof typeof ORDER_AUTHORITIES]).optional(), orderNumber: z.string().max(100).optional(), orderDate: z.string().max(10).optional(),
  declaration: z.boolean().optional(),
  file: z.strictObject({ name: z.string().max(255), type: z.string().max(120), data: z.string().max(7_200_000) }).optional(),
});

/**
 * Public routes (under /public/v1):
 *   GET  /w/<publicKey>/notice[?lang=hi][&v=3]   the website's DPDP notice as a standalone page
 *   GET  /w/<publicKey>/notice.json              the same as data, to show it in your own design
 *   POST /guardian/view | /guardian/submit | /guardian/withdraw   the guardian's page (token in the body, never in a URL)
 *   POST /consent-managers/<id>/events                 a registered Consent Manager reports a decision (signed)
 *   GET  /consent-managers/<id>/status?kind=&ref=      it reads the current consent of a person it manages (signed)
 */
export function dpdpPublicRouter(d: {
  db: Db; limiter: RateLimiter; dpdp: DpdpService; guardians: GuardianService; managers?: ConsentManagerService;
  svc: { resolvePublicKey(key: string): Promise<{ organizationId: string; websiteId: string; name: string } | null> };
}): Router {
  const r = Router();
  const limit = (bucket: string, max: number): RequestHandler => async (req, _res, next) => {
    try {
      const res = await d.limiter.hit(rateKey("public", bucket, truncateIp(req.ip) ?? "?"), max, 60);
      if (!res.allowed) return next(new RateLimitedError(res.retryAfterSeconds));
      next();
    } catch (err) { next(err); }
  };
  const pickLang = (req: Request, n: PublishedNotice) => {
    const have = ["en", ...Object.keys(n.translations ?? {})];
    const q = String(req.query.lang ?? "");
    if (have.includes(q)) return q;
    for (const part of String(req.headers["accept-language"] ?? "").split(",")) {
      const l = part.split(";")[0]!.trim().toLowerCase().split("-")[0]!;
      if (have.includes(l)) return l;
    }
    return "en";
  };
  const notice = async (req: Request) => {
    const k = String(req.params.key);
    const site = /^[A-Za-z0-9_-]{8,120}$/.test(k) ? await d.svc.resolvePublicKey(k) : null;
    const v = req.query.v && /^\d{1,6}$/.test(String(req.query.v)) ? Number(req.query.v) : undefined;
    return site ? await d.dpdp.publicNotice(site, v) : null;
  };
  const send = (req: Request, res: Response, body: string, type: string) => {
    res.set({ "Content-Type": type, "Cache-Control": "public, max-age=300", "Cross-Origin-Resource-Policy": "cross-origin", "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff", "Content-Language": res.get("Content-Language") ?? "en" }).vary("Accept-Encoding").vary("Accept-Language");
    if (/\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) res.set("Content-Encoding", "gzip").send(gzipSync(body));
    else res.send(body);
  };
  r.get("/w/:key/notice", limit("dpdp-notice", 300), async (req, res, next) => {
    try {
      const v = await notice(req);
      res.set("Content-Security-Policy", "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'");
      if (!v) { res.status(404).type("text/plain").send("No notice is published for this website."); return; }
      const lang = pickLang(req, v.content);
      res.set("Content-Language", lang);
      const self = `${req.baseUrl}${req.path}${req.query.v ? `?v=${v.version}` : ""}`;
      send(req, res, DpdpService.html(v.content, { lang, version: v.version, publishedAt: new Date(v.publishedAt), selfUrl: self, cssHref: `${req.baseUrl}/dpdp/notice.css` }), "text/html; charset=utf-8");
    } catch (e) { next(e); }
  });
  r.get("/dpdp/notice.css", (req, res) => send(req, res, NOTICE_CSS, "text/css; charset=utf-8"));
  r.get("/w/:key/notice.json", limit("dpdp-notice", 300), async (req, res, next) => {
    try {
      const v = await notice(req);
      if (!v) { res.set("Access-Control-Allow-Origin", "*").status(404).json({ error: "No notice is published for this website." }); return; }
      const lang = pickLang(req, v.content);
      send(req, res, JSON.stringify({ version: v.version, publishedAt: v.publishedAt, languages: ["en", ...Object.keys(v.content.translations ?? {})],
        ...DpdpService.localise(v.content, lang) }), "application/json; charset=utf-8");
    } catch (e) { next(e); }
  });

  const json = express.json({ limit: "8mb", strict: true });
  const noStore: RequestHandler = (_req, res, next) => { res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }); next(); };
  r.post("/guardian/view", noStore, limit("dpdp-guardian", 30), json, validate({ body: z.strictObject({ token: z.string().min(40).max(60), lang: z.string().max(8).optional() }) }),
    h((req) => d.guardians.view(req.body.token, req.body.lang ?? "en")));
  r.post("/guardian/submit", noStore, limit("dpdp-guardian-submit", 10), json, validate({ body: submitBody }), h(async (req) => {
    const { token, file, ...rest } = req.body as z.infer<typeof submitBody>;
    let upload: { originalname: string; mimetype: string; buffer: Buffer } | null = null;
    if (file) {
      const buffer = Buffer.from(file.data, "base64");
      if (!buffer.length) throw new BadRequestError("The document is empty.");
      upload = { originalname: file.name, mimetype: file.type, buffer };
    }
    return d.guardians.submit(token, rest, upload, truncateIp(req.ip) ?? null);
  }));
  r.post("/guardian/withdraw", noStore, limit("dpdp-guardian-submit", 10), json, validate({ body: z.strictObject({ token: z.string().min(40).max(60) }) }),
    h((req) => d.guardians.withdraw(req.body.token, truncateIp(req.ip) ?? null)));

  const cm = d.managers;
  if (cm) {
    const raw = express.text({ type: "application/json", limit: "64kb" });
    const sig = (req: Request) => ({ timestamp: req.get("x-antimora-timestamp") ?? req.get("x-consentos-timestamp"), signature: req.get("x-antimora-signature") ?? req.get("x-consentos-signature") });
    r.post("/consent-managers/:id/events", noStore, limit("dpdp-consent-manager", 600), raw, h((req) =>
      cm.receive(String(req.params.id), { ...sig(req), requestId: req.requestId, ip: truncateIp(req.ip) ?? null }, typeof req.body === "string" ? req.body : "")));
    r.get("/consent-managers/:id/status", noStore, limit("dpdp-consent-manager", 600), h((req) => {
      const q = z.object({ kind: z.enum(["user", "visitor"]).default("user"), ref: z.string().trim().min(1).max(200) }).safeParse(req.query);
      if (!q.success) throw new BadRequestError("Give ref (and kind: user or visitor).");
      return cm.status(String(req.params.id), sig(req), req.originalUrl, q.data);
    }));
  }
  return r;
}
