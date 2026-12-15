import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { NotFoundError, RateLimitedError } from "../../common/errors.js";
import { rateKey, truncateIp, type RateLimiter } from "../auth/index.js";
import type { Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import { PublicRequestService, type Site } from "./public-request.js";

const keyP = z.object({ key: z.string().regex(/^[A-Za-z0-9_-]{8,120}$/) });
const body = z.strictObject({
  type: z.string().max(30), name: z.string().max(160), email: z.string().max(254), description: z.string().max(5000),
  lang: z.string().max(8).default("en"), website: z.string().max(200).optional(),
});
const confirmBody = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{40,50}$/) });

export function publicRequestRouter(d: {
  db: Db; limiter: RateLimiter; email?: EmailSender; publicWebUrl?: string;
  resolveKey: (key: string) => Promise<Site | null>;
}): Router {
  const r = Router();
  const svc = new PublicRequestService(d.db, { ...(d.email ? { email: d.email } : {}), ...(d.publicWebUrl ? { publicWebUrl: d.publicWebUrl } : {}) });
  const limit = (bucket: string, max: number, windowSec: number): RequestHandler => async (req, _res, next) => {
    try { const x = await d.limiter.hit(rateKey("pr", bucket, truncateIp(req.ip) ?? "?"), max, windowSec); next(x.allowed ? undefined : new RateLimitedError(x.retryAfterSeconds)); } catch (e) { next(e); }
  };
  const site = async (key: string) => { const s = await d.resolveKey(key); if (!s) throw new NotFoundError("This page is not available."); return s; };
  const h = (fn: (req: Parameters<RequestHandler>[0]) => Promise<unknown>, status = 200): RequestHandler => async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").status(status).json(await fn(req)); } catch (e) { next(e); }
  };
  r.get("/public/privacy-request/:key", limit("info", 120, 600), validate({ params: keyP }), h(async (req) => svc.info(await site((req.params as { key: string }).key))));
  r.post("/public/privacy-request/:key", limit("submit", 5, 3600), validate({ params: keyP, body }),
    h(async (req) => { const k = (req.params as { key: string }).key; return svc.submit(await site(k), k, req.body); }, 202));
  r.post("/public/privacy-request/:key/confirm", limit("confirm", 20, 600), validate({ params: keyP, body: confirmBody }),
    h(async (req) => svc.confirm(await site((req.params as { key: string }).key), req.body.token)));
  return r;
}
