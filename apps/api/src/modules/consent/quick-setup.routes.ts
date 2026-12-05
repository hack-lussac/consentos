import { isIP } from "node:net";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { BadRequestError, ConflictError } from "../../common/errors.js";
import { withTenant, type Db } from "../../database/index.js";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { CookieScheduleService } from "../cookies/cookie-schedule.service.js";
import { resolvePublicTarget } from "../cookies/safe-target.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { ConsentService } from "./consent.service.js";

/** Purposes every website needs for the banner's three optional categories. Created only if missing. */
export const DEFAULT_PURPOSES = [
  {
    key: "analytics", name: "Analytics", legalBasis: "consent", expiresAfterDays: 365,
    description: "Helps us understand how visitors use the site so we can improve it.",
    text: "We use analytics cookies to count visits and see how the site is used, so we can improve it. You can change this choice at any time from Cookie settings.",
  },
  {
    key: "advertising", name: "Advertising", legalBasis: "consent", expiresAfterDays: 365,
    description: "Measures and personalises ads on this and other sites.",
    text: "We use advertising cookies to measure our ads and show ads that are more relevant to you on this and other sites. You can change this choice at any time from Cookie settings.",
  },
  {
    key: "preferences", name: "Preferences", legalBasis: "consent", expiresAfterDays: 365,
    description: "Remembers your choices and loads embedded content such as videos and maps.",
    text: "We use preference cookies to remember your choices and to show embedded content such as videos and maps, whose providers may set cookies. You can change this choice at any time from Cookie settings.",
  },
] as const;

const setupBody = z.strictObject({
  url: z.string().trim().min(3).max(300),
  name: z.string().trim().min(1).max(120).optional(),
});
const orgParams = z.object({ orgId: z.string().uuid() });

/** Public base URL of this API as websites reach it (PUBLIC_API_URL in production). */
export function publicApiBase(): string {
  return (process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 4000}`).replace(/\/+$/, "");
}

export function installInfo(publicKey: string) {
  const loaderUrl = `${publicApiBase()}/public/v1/c/${publicKey}.js`;
  return {
    loaderUrl,
    snippet: `<script src="${loaderUrl}"></script>`,
    cookiePolicySnippet: `<div data-consentos-cookie-policy></div>`,
    settingsLinkSnippet: `<a href="#" data-consentos-open>Cookie settings</a>`,
  };
}

/** The address as an origin, plus its www / non-www twin for public https sites. */
export function originsFor(input: string): { url: URL; origin: string; origins: string[] } {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    throw new BadRequestError("Enter the website address, for example https://shop.example.com");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new BadRequestError("The website address must start with https:// or http://");
  if (url.username || url.password) throw new BadRequestError("The website address must not contain a user name or password.");
  const origins = new Set([url.origin]);
  const host = url.hostname;
  if (url.protocol === "https:" && !isIP(host.replace(/^\[|\]$/g, "")) && host.includes(".") && host !== "localhost") {
    const twin = new URL(url.origin);
    twin.hostname = host.startsWith("www.") ? host.slice(4) : `www.${host}`;
    if (twin.hostname.includes(".")) origins.add(twin.origin);
  }
  return { url, origin: url.origin, origins: [...origins].sort() };
}

/**
 * One-step website setup for the dashboard ("Add website"):
 *   POST /organizations/:orgId/websites/quick-setup   { url, name? }
 *     registers the website and its www twin (or reuses the website that already has this address),
 *     creates the analytics / advertising / preferences purposes if missing, turns on weekly cookie
 *     scans (the first runs within a few minutes), and returns the one-line snippet.
 *   GET  /organizations/:orgId/websites/install-status
 *     every website with its snippet and whether the snippet has been seen on the site.
 */
export function quickSetupRouter(d: { db: Db; consent: ConsentService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const schedules = new CookieScheduleService(d.db);
  const inOrg = orgContext(d.resolver);
  const actor = (req: Request) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const base = "/organizations/:orgId/websites";

  r.post(`${base}/quick-setup`, d.authenticate, inOrg, requirePermission("website:manage"), validate({ params: orgParams, body: setupBody }), async (req, res) => {
    const orgId = req.org!.orgId;
    const who = actor(req);
    const { url, origin, origins } = originsFor(req.body.url);

    // 1. Website: reuse the one that already has this address, otherwise create it.
    const existing = (await d.consent.listWebsites(orgId, who)).find((w) => w.status === "active" && w.origins.includes(origin));
    let website: { id: string; name: string; publicKey: string; origins: string[] };
    let created = false;
    if (existing) {
      const missing = origins.filter((o) => !existing.origins.includes(o));
      if (missing.length) await d.consent.updateWebsite(orgId, who, existing.id, { origins: [...existing.origins, ...missing] });
      website = { id: existing.id, name: existing.name, publicKey: existing.publicKey, origins: [...new Set([...existing.origins, ...missing])].sort() };
    } else {
      const w = await d.consent.createWebsite(orgId, who, { name: req.body.name ?? url.hostname, origins });
      website = { id: w.id, name: w.name, publicKey: w.publicKey, origins: w.origins };
      created = true;
    }

    // 2. Purposes the banner maps its categories to.
    const have = new Set((await d.consent.listPurposes(orgId, who)).map((p) => p.key));
    const purposesCreated: string[] = [];
    for (const p of DEFAULT_PURPOSES) {
      if (have.has(p.key)) continue;
      try {
        await d.consent.createPurpose(orgId, who, { ...p });
        purposesCreated.push(p.key);
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
      }
    }

    // 3. Automatic cookie scans (only public addresses can be scanned).
    let scans: { scheduled: boolean; frequency?: string; note: string };
    const current = await schedules.getSchedule(orgId, who.userId, website.id);
    if (current && current.enabled) {
      scans = { scheduled: true, frequency: String(current.frequency), note: "Automatic scans were already on; nothing changed." };
    } else {
      try {
        await resolvePublicTarget(new URL(origin));
        await schedules.saveSchedule(orgId, who.userId, website.id, { origin, frequency: "WEEKLY", enabled: true, notifyEmails: true });
        scans = { scheduled: true, frequency: "WEEKLY", note: "The first cookie scan starts within a few minutes, then every week. New cookies raise an alert." };
      } catch {
        scans = { scheduled: false, note: "Automatic scans need a public address. This address can't be reached from the internet, so no scans were set up." };
      }
    }

    res.status(created ? 201 : 200).json({ website, created, purposesCreated, scans, install: installInfo(website.publicKey) });
  });

  r.get(`${base}/install-status`, d.authenticate, inOrg, requirePermission("website:read"), validate({ params: orgParams }), async (req, res) => {
    const orgId = req.org!.orgId;
    const rows = await withTenant(d.db, { organizationId: orgId, userId: req.auth!.userId }, (tx) => tx.$queryRaw<
      { id: string; name: string; publicKey: string; status: string; lastSeenAt: Date | null; lastSeenOrigin: string | null; originAllowed: boolean | null; lateTrackers: number | null; sdkVersion: string | null }[]
    >`
      SELECT w.id, w.name, w.public_key AS "publicKey", w.status::text AS status,
             s.last_seen_at AS "lastSeenAt", s.last_seen_origin AS "lastSeenOrigin", s.origin_allowed AS "originAllowed",
             s.late_trackers AS "lateTrackers", s.sdk_version AS "sdkVersion"
      FROM websites w LEFT JOIN website_install_status s ON s.website_id = w.id AND s.organization_id = w.organization_id
      WHERE w.organization_id = ${orgId}::uuid ORDER BY w.created_at`);
    const now = Date.now();
    res.json({
      data: rows.map((w) => {
        const ageMin = w.lastSeenAt ? Math.round((now - new Date(w.lastSeenAt).getTime()) / 60000) : null;
        const state = !w.lastSeenAt ? "NOT_SEEN"
          : w.originAllowed === false ? "UNREGISTERED_ORIGIN"
          : (w.lateTrackers ?? 0) > 0 ? "SNIPPET_NOT_FIRST"
          : ageMin !== null && ageMin > 7 * 24 * 60 ? "NOT_SEEN_RECENTLY"
          : "INSTALLED";
        return { ...w, minutesSinceSeen: ageMin, state, install: installInfo(w.publicKey) };
      }),
    });
  });
  return r;
}
