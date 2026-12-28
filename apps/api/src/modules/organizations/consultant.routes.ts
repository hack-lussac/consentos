import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import type { ConsultantService } from "./consultant.service.js";

const text = (max: number) => z.string().trim().max(max).refine((v) => !v.includes("\0"), "Text contains an invalid character.");
const profile = z.strictObject({
  agencyName: text(120).pipe(z.string().min(2, "Enter the agency name.")),
  contactEmail: text(254).refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email address.").default(""),
  website: text(200).refine((v) => v === "" || /^https?:\/\//i.test(v), "The website must start with http:// or https://").default(""),
  footerText: text(300).default(""),
  showOnReports: z.boolean().default(true),
  logoDataUrl: z.string().max(90_000).nullable().optional(),
});

/** Consultant console: the person's own clients and agency profile. Needs only a signed-in user; everything is scoped to that user. */
export function consultantRouter(d: { svc: ConsultantService; authenticate: RequestHandler }): Router {
  const r = Router();
  const uid = (req: Parameters<RequestHandler>[0]) => req.auth!.userId;
  r.get("/consultant/clients", d.authenticate, async (req, res) => { res.json({ items: await d.svc.clients(uid(req), req.query.fresh === "1") }); });
  r.get("/consultant/profile", d.authenticate, async (req, res) => { res.json({ profile: await d.svc.getProfile(uid(req)) }); });
  r.put("/consultant/profile", d.authenticate, validate({ body: profile }), async (req, res) => { res.json({ profile: await d.svc.saveProfile(uid(req), req.body) }); });
  r.delete("/consultant/profile", d.authenticate, async (req, res) => { await d.svc.removeProfile(uid(req)); res.json({ profile: null }); });
  return r;
}
