import { Router } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import type { Db } from "../../database/index.js";
import type { ConsentService } from "../consent/index.js";
import { subjectBody } from "../consent/index.js";
import { apiKeyAuthentication, type ApiKeyRequest } from "./api-key-auth.js";
import type { RateLimiter } from "../auth/index.js";

export const consentCheckBody = z.strictObject({
  subjects: z.array(subjectBody).min(1).max(50),
  purposes: z.array(z.string().trim().min(1).max(100)).min(1).max(20),
});

export type PurposeState = "granted" | "denied" | "withdrawn" | "expired" | "none";

/**
 * "May I contact or process this person for these purposes?" in one call, for up to 50 people. A person is allowed
 * only when every asked purpose is currently granted; withdrawn, denied, expired, never asked and unknown people are
 * not allowed. Backends call this before a campaign or a data transfer, so a withdrawal stops the next send.
 */
export function consentCheckRouter(d: { db: Db; consent: ConsentService; limiter?: RateLimiter }): Router {
  const r = Router();
  r.post("/integrations/machine/consents/check", apiKeyAuthentication(d.db, "consent:read", d.limiter), validate({ body: consentCheckBody }), async (req, res) => {
    const principal = (req as ApiKeyRequest).apiKeyPrincipal!;
    const body = req.body as z.infer<typeof consentCheckBody>;
    const purposes = [...new Set(body.purposes)];
    const actor = { userId: null, requestId: req.requestId, ip: null };
    const results: { subjectRef: string; subjectKind: string; found: boolean; allowed: boolean; purposes: Record<string, PurposeState> }[] = [];
    for (let i = 0; i < body.subjects.length; i += 5) {
      const chunk = body.subjects.slice(i, i + 5);
      results.push(...await Promise.all(chunk.map(async (s) => {
        const found = await d.consent.lookup(principal.organizationId, actor, s.subjectKind, s.subjectRef);
        const state = new Map<string, string>(found.found ? found.consents.map((c) => [c.purpose, c.status]) : []);
        const per = Object.fromEntries(purposes.map((p) => [p, (state.get(p) ?? "none") as PurposeState])) as Record<string, PurposeState>;
        return { subjectRef: s.subjectRef, subjectKind: s.subjectKind, found: found.found, allowed: purposes.every((p) => per[p] === "granted"), purposes: per };
      })));
    }
    res.json({ data: { checkedAt: new Date().toISOString(), allowed: results.filter((x) => x.allowed).length, refused: results.filter((x) => !x.allowed).length, results } });
  });
  return r;
}
