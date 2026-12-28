import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { BadRequestError, NotFoundError, RateLimitedError } from "../../common/errors.js";
import { withTenant, type Db } from "../../database/index.js";
import { validate } from "../../middleware/validate.js";
import { rateKey, type RateLimiter } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { CONSENT_MODE_TABLE, analyzeConsentMode } from "./consent-mode-check.js";
import { fetchPage } from "./site-scanner.js";

const params = z.object({ orgId: z.string().uuid(), websiteId: z.string().uuid() });
const body = z.strictObject({ url: z.string().trim().max(500).refine((v) => !v.includes("\0")).optional() });

/**
 * POST /organizations/:orgId/websites/:websiteId/consent-mode-check   { url? }
 * Loads one page of the website (its first registered address unless a page on a registered address is given)
 * and reports whether Google Consent Mode is set up in the right order.
 */
export function consentModeRouter(d: { db: Db; authenticate: RequestHandler; resolver: PermissionResolver; limiter: RateLimiter }): Router {
  const r = Router();
  const inOrg = orgContext(d.resolver);
  r.post("/organizations/:orgId/websites/:websiteId/consent-mode-check", d.authenticate, inOrg, requirePermission("website:read"), validate({ params, body }), async (req: Request, res, next) => {
    try {
      const orgId = req.org!.orgId; const { websiteId } = req.params as z.infer<typeof params>;
      const hit = await d.limiter.hit(rateKey("org", "consent-mode-check", orgId), 10, 60);
      if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds);
      const found = await withTenant(d.db, { organizationId: orgId, userId: req.auth!.userId }, async (tx) => {
        const site = await tx.$queryRaw<{ publicKey: string; name: string }[]>`SELECT public_key AS "publicKey", name FROM websites WHERE id = ${websiteId}::uuid AND organization_id = ${orgId}::uuid`;
        const origins = await tx.$queryRaw<{ origin: string }[]>`SELECT origin FROM website_origins WHERE website_id = ${websiteId}::uuid AND organization_id = ${orgId}::uuid ORDER BY origin`;
        return { site: site[0], origins: origins.map((o) => o.origin) };
      });
      if (!found.site) throw new NotFoundError("Website not found.");
      const hosts = found.origins.flatMap((o) => { try { return [new URL(o).hostname.toLowerCase()]; } catch { return []; } });
      if (!found.origins.length) throw new BadRequestError("This website has no registered address yet. Add one first.");
      const asked = (req.body as z.infer<typeof body>).url;
      let target = found.origins[0]!;
      if (asked) {
        let u: URL; try { u = new URL(/^https?:\/\//i.test(asked) ? asked : `https://${asked}`); } catch { throw new BadRequestError("Enter a page address such as https://example.in/checkout."); }
        if (!hosts.includes(u.hostname.toLowerCase())) throw new BadRequestError("That page is not on one of this website's registered addresses.");
        target = u.toString();
      }
      const page = await fetchPage(target);
      const result = analyzeConsentMode(page.html, page.url, found.site.publicKey, hosts);
      res.json({ checkedUrl: page.url, checkedAt: new Date().toISOString(), ...result, signals: CONSENT_MODE_TABLE,
        note: "This reads the page's HTML without running scripts. A tag that Tag Manager adds later will not show here." });
    } catch (err) { next(err); }
  });
  return r;
}
