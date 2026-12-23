import { randomBytes } from "node:crypto";
import express, { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import type { AuthService, IssuedSession } from "./auth.service.js";
import { summariseUserAgent, truncateIp } from "./client-info.js";
import { setRefreshCookie } from "./cookies.js";
import { metadataXml, SAML_PENDING_SECONDS, type SamlError, type SamlPending } from "./saml.js";
import { SamlFailure, type SamlService } from "./saml.service.js";
import type { SecretBox } from "./secret-box.js";

const COOKIE = "__Host-cos_saml";
// None, not Lax: the identity provider's page posts the answer to us, and browsers drop Lax cookies on a cross-site POST.
// The answer is still tied to this browser (the cookie), to a request we made (InResponseTo) and is single-use.
const BASE = { httpOnly: true, secure: true, sameSite: "none", path: "/" } as const;
const AAD = "saml-pending";
const params = z.object({ orgId: z.string().uuid() });

export function samlRouter(d: { service: SamlService; auth: AuthService; box: SecretBox; webUrl: string }): Router {
  const r = Router();
  const web = d.webUrl.replace(/\/+$/, "");
  const client = (req: Request) => ({ ip: truncateIp(req.ip), userAgent: summariseUserAgent(req.get("user-agent")) });
  const fail = (res: Response, code: SamlError) => { res.clearCookie(COOKIE, BASE); res.set("Cache-Control", "no-store").redirect(302, `${web}/login?sso_error=${code}`); };

  r.get("/:orgId/metadata", validate({ params }), (req, res) => {
    res.type("application/samlmetadata+xml").send(metadataXml(d.webUrl, String(req.params.orgId)));
  });

  r.get("/:orgId/start", validate({ params }), async (req, res) => {
    const orgId = String(req.params.orgId);
    try {
      const relay = randomBytes(24).toString("base64url");
      const url = await d.service.start(orgId, relay);
      const sealed = d.box.seal(Buffer.from(JSON.stringify({ o: orgId, r: relay, exp: Date.now() + SAML_PENDING_SECONDS * 1000 } satisfies SamlPending)), AAD).toString("base64url");
      res.cookie(COOKIE, sealed, { ...BASE, maxAge: SAML_PENDING_SECONDS * 1000 });
      res.set("Cache-Control", "no-store").redirect(302, url);
    } catch (e) { fail(res, e instanceof SamlFailure && e.reason === "not_set_up" ? "not_set_up" : "unavailable"); }
  });

  r.post("/:orgId/acs", express.urlencoded({ extended: false, limit: "256kb", parameterLimit: 10 }), validate({ params }), async (req, res) => {
    const orgId = String(req.params.orgId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    let pending: SamlPending | null = null;
    try {
      const raw = (req.cookies as Record<string, unknown> | undefined)?.[COOKIE];
      if (typeof raw === "string") pending = JSON.parse(d.box.open(Buffer.from(raw, "base64url"), AAD).toString("utf8")) as SamlPending;
    } catch { pending = null; }
    // Only a sign-in this browser started a moment ago can be finished here. An answer the provider sends on its own is refused.
    if (!pending || pending.o !== orgId || pending.exp < Date.now() || typeof body.SAMLResponse !== "string" || body.RelayState !== pending.r) return fail(res, "failed");
    try {
      const email = await d.service.finish(orgId, { SAMLResponse: body.SAMLResponse });
      if (!email) return fail(res, "unsafe_email");
      const result = await d.auth.signInManaged(orgId, email, client(req));
      res.clearCookie(COOKIE, BASE);
      res.set("Cache-Control", "no-store");
      if (result === "no_account") return fail(res, "no_account");
      if (result === "unavailable") return fail(res, "unavailable");
      if ("mfaRequired" in result) return void res.redirect(302, `${web}/login#sso_mfa=${result.challengeToken}`);
      const s: IssuedSession = result;
      if (s.refreshToken && s.refreshExpiresAt) setRefreshCookie(res, s.refreshToken, s.refreshExpiresAt);
      res.redirect(302, `${web}/`);
    } catch (e) { fail(res, e instanceof SamlFailure ? e.reason === "not_set_up" ? "not_set_up" : "failed" : "failed"); }
  });
  return r;
}
