import { Router, type RequestHandler } from "express";
import { RateLimitedError } from "../../common/errors.js";
import { withTenant, type Db } from "../../database/index.js";
import { rateKey, truncateIp, type RateLimiter } from "../auth/index.js";
import { knownCookiePatterns } from "../cookies/cookie-classifier.js";
import type { ConsentService } from "./consent.service.js";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { buildLoader, type LoaderSettings } from "./loader-bundle.js";
import { publishedBanner, recordBannerEvent, parseBannerEvent } from "../banner/index.js";
import { IabService } from "../iab/index.js";

/** Default purpose keys for each banner category; the first key the organization has is used. */
const CATEGORY_KEYS: Record<keyof LoaderSettings["categoryPurposeMap"], string[]> = {
  ANALYTICS: ["analytics"],
  ADVERTISING: ["advertising", "marketing"],
  FUNCTIONAL: ["preferences", "functional"],
};
const KEY = /^[A-Za-z0-9_-]{8,120}$/;

export function categoryPurposeMap(purposes: { key: string; isEssential: boolean }[]): LoaderSettings["categoryPurposeMap"] {
  const optional = new Set(purposes.filter((p) => !p.isEssential).map((p) => p.key));
  const map: LoaderSettings["categoryPurposeMap"] = {};
  for (const [category, keys] of Object.entries(CATEGORY_KEYS) as [keyof typeof CATEGORY_KEYS, string[]][]) {
    const key = keys.find((k) => optional.has(k));
    if (key) map[category] = key;
  }
  return map;
}

/**
 * Website-facing routes of the one-line snippet, mounted under /public/v1:
 *  GET /c/<publicKey>.js       the snippet script (SDK + automatic blocker + this website's settings)
 *  GET /w/<publicKey>/ping     install heartbeat from the snippet (no-cors GET, nothing returned)
 * The script is public by design (like the website key); it holds no secrets.
 */
const gzCache = new Map<string, Buffer>();
/** gzip of a snippet body, cached by content (a handful of variants per website). */
function gzipped(body: string): Buffer {
  const key = createHash("sha1").update(body).digest("base64");
  let out = gzCache.get(key);
  if (!out) {
    out = gzipSync(body, { level: 9 });
    if (gzCache.size > 200) gzCache.clear();
    gzCache.set(key, out);
  }
  return out;
}

export function loaderRouter(d: { svc: ConsentService; db: Db; limiter: RateLimiter; log?: (msg: string, err?: unknown) => void }): Router {
  const r = Router();
  const limit = (bucket: string, max: number, key: (req: Parameters<RequestHandler>[0]) => string): RequestHandler =>
    async (req, _res, next) => {
      try {
        const res = await d.limiter.hit(rateKey("public", bucket, key(req), truncateIp(req.ip) ?? "?"), max, 60);
        if (!res.allowed) return next(new RateLimitedError(res.retryAfterSeconds));
        next();
      } catch (err) {
        next(err);
      }
    };
  const scriptHeaders = {
    "Content-Type": "application/javascript; charset=utf-8",
    // Loaded by customer websites: allow cross-site use (the API default is same-site).
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Access-Control-Allow-Origin": "*",
  };

  r.get("/c/:file", limit("loader", 600, (req) => String(req.params.file)), async (req, res, next) => {
    try {
      const file = String(req.params.file);
      const key = file.endsWith(".js") ? file.slice(0, -3) : "";
      res.set(scriptHeaders);
      const site = KEY.test(key) ? await d.svc.resolvePublicKey(key) : null;
      if (!site) {
        res.set("Cache-Control", "no-store").status(200)
          .send(`console.warn("ConsentOS: this website key is unknown or the website is disabled. Copy the snippet again from ConsentOS > Websites.");\n`);
        return;
      }
      const config = await d.svc.publicConfig(site.organizationId, site.websiteId);
      const map = categoryPurposeMap(config.purposes);
      const banner = await publishedBanner(d.db, site.organizationId, site.websiteId);
      const iab = await new IabService(d.db, null as never).snippetSettings(site.organizationId, site.websiteId);
      const noticePath = await dpdpNoticePath(d.db, site.organizationId, site.websiteId, key);
      let body: string;
      try {
        body = buildLoader({ websiteKey: key, categoryPurposeMap: map, googleConsentMode: true, cookiePatterns: knownCookiePatterns(), privacyUrl: null, banner, iab, noticePath });
      } catch (err) {
        d.log?.("ConsentOS snippet could not be built", err);
        res.set("Cache-Control", "no-store").status(503)
          .send(`console.error("ConsentOS: the snippet is not available on the server (SDK not built).");\n`);
        return;
      }
      res.set("Cache-Control", "public, max-age=300").vary("Accept-Encoding");
      // The snippet is ~90 KB with the built-in banner translations; gzip makes it ~20 KB.
      if (/\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) { res.set("Content-Encoding", "gzip").send(gzipped(body)); return; }
      res.send(body);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /w/<publicKey>/e?ev=view&v=A&r=IN&l=hi&m=OPT_IN&p=/path   anonymous banner counter (no-cors, nothing returned).
   * Stored as day totals per website; nothing about the visitor is kept. Rate limited per key and IP.
   */
  r.get("/w/:key/e", limit("banner-event", 120, (req) => String(req.params.key)), async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const key = String(req.params.key);
      const ev = parseBannerEvent(req.query as Record<string, unknown>);
      const site = ev && KEY.test(key) ? await d.svc.resolvePublicKey(key) : null;
      if (site && ev) await recordBannerEvent(d.db, site.organizationId, site.websiteId, ev);
    } catch (err) {
      d.log?.("banner event not recorded", err);
    }
    res.status(204).end();
  });

  const lastWrite = new Map<string, { at: number; sig: string }>();
  r.get("/w/:publicKey/ping", limit("ping", 60, (req) => String(req.params.publicKey)), async (req, res, next) => {
    try {
      res.set({ "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "cross-origin" });
      const key = String(req.params.publicKey);
      const site = KEY.test(key) ? await d.svc.resolvePublicKey(key) : null;
      if (!site) return void res.status(204).end();
      const origin = pageOrigin(String(req.query.o ?? ""), req.get("referer") ?? "");
      if (!origin) return void res.status(204).end();
      const late = Math.max(0, Math.min(1000, Number.parseInt(String(req.query.late ?? "0"), 10) || 0));
      const version = String(req.query.v ?? "").replace(/[^0-9A-Za-z.+-]/g, "").slice(0, 40) || null;
      const allowed = site.origins.has(origin);
      const sig = `${origin}|${late}|${version}|${allowed}`;
      const prev = lastWrite.get(site.websiteId);
      if (!prev || prev.sig !== sig || Date.now() - prev.at > 60_000) {
        lastWrite.set(site.websiteId, { at: Date.now(), sig });
        if (lastWrite.size > 10_000) lastWrite.clear();
        await withTenant(d.db, { organizationId: site.organizationId, userId: null }, (tx) => tx.$executeRaw`
          INSERT INTO website_install_status (website_id, organization_id, last_seen_at, last_seen_origin, origin_allowed, late_trackers, sdk_version)
          VALUES (${site.websiteId}::uuid, ${site.organizationId}::uuid, now(), ${origin}, ${allowed}, ${late}, ${version})
          ON CONFLICT (website_id) DO UPDATE SET last_seen_at = now(), last_seen_origin = EXCLUDED.last_seen_origin,
            origin_allowed = EXCLUDED.origin_allowed, late_trackers = EXCLUDED.late_trackers, sdk_version = EXCLUDED.sdk_version`);
      }
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });
  return r;
}

/** The page's origin: from the snippet's o= parameter, else the Referer. Only http(s) origins. */
function pageOrigin(fromQuery: string, referer: string): string | null {
  for (const candidate of [fromQuery, referer]) {
    try {
      const u = new URL(candidate);
      if ((u.protocol === "https:" || u.protocol === "http:") && u.origin.length <= 300) return u.origin;
    } catch { /* try next */ }
  }
  return null;
}

/** The DPDP notice path for the banner link, when a notice is live and linked (dpdp module). */
async function dpdpNoticePath(db: Db, organizationId: string, websiteId: string, key: string): Promise<string | null> {
  try {
    const [n] = await withTenant(db, { organizationId, userId: null }, (tx) => tx.$queryRaw<{ live_version: number | null; banner_link: boolean }[]>`
      SELECT live_version, banner_link FROM dpdp_notices WHERE organization_id = ${organizationId}::uuid AND website_id = ${websiteId}::uuid`);
    return n?.live_version && n.banner_link ? `/w/${encodeURIComponent(key)}/notice` : null;
  } catch {
    return null;
  }
}
