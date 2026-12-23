import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { NotFoundError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import type { AuthService, IssuedSession } from "./auth.service.js";
import { summariseUserAgent, truncateIp } from "./client-info.js";
import { setRefreshCookie } from "./cookies.js";
import { PENDING_SECONDS, type Pending, type SsoError } from "./oidc.js";
import { OidcService, SsoFailure } from "./oidc.service.js";
import type { SecretBox } from "./secret-box.js";

const COOKIE = "__Host-cos_oidc";
// Lax, not Strict: the browser comes back from the provider's site, and Strict cookies are not sent on that trip.
const BASE = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;
const AAD = "oidc-pending";
const params = z.object({ provider: z.enum(["google", "microsoft"]) });
const cbQuery = z.object({ code: z.string().max(2048).optional(), state: z.string().max(200).optional(), error: z.string().max(100).optional() });

export function oidcRouter(d: { service: OidcService; auth: AuthService; box: SecretBox; webUrl: string }): Router {
  const r = Router();
  const web = d.webUrl.replace(/\/+$/, "");
  const client = (req: Request) => ({ ip: truncateIp(req.ip), userAgent: summariseUserAgent(req.get("user-agent")) });
  const fail = (res: Response, code: SsoError) => { res.clearCookie(COOKIE, BASE); res.set("Cache-Control", "no-store").redirect(302, `${web}/login?sso_error=${code}`); };

  r.get("/providers", (_req, res) => { res.set("Cache-Control", "no-store").json({ providers: d.service.list() }); });

  r.get("/:provider/start", validate({ params }), async (req, res) => {
    const p = d.service.get(String(req.params.provider));
    if (!p) throw new NotFoundError("Sign-in provider");
    try {
      const { url, pending } = await d.service.start(p);
      const sealed = d.box.seal(Buffer.from(JSON.stringify({ ...pending, exp: Date.now() + PENDING_SECONDS * 1000 } satisfies Pending)), AAD).toString("base64url");
      res.cookie(COOKIE, sealed, { ...BASE, maxAge: PENDING_SECONDS * 1000 });
      res.set("Cache-Control", "no-store").redirect(302, url);
    } catch { fail(res, "unavailable"); }
  });

  r.get("/:provider/callback", validate({ params, query: cbQuery }), async (req, res) => {
    const p = d.service.get(String(req.params.provider));
    if (!p) throw new NotFoundError("Sign-in provider");
    const { code, state, error } = req.query as z.infer<typeof cbQuery>;
    let pending: Pending | null = null;
    try {
      const raw = (req.cookies as Record<string, unknown> | undefined)?.[COOKIE];
      if (typeof raw === "string") pending = JSON.parse(d.box.open(Buffer.from(raw, "base64url"), AAD).toString("utf8")) as Pending;
    } catch { pending = null; }
    // The cookie proves this browser started the sign-in; the state proves this answer belongs to it.
    if (!pending || pending.p !== p.id || pending.exp < Date.now() || !state || state !== pending.s) return fail(res, "failed");
    if (error) return fail(res, error === "access_denied" ? "cancelled" : "failed");
    if (!code) return fail(res, "failed");
    try {
      const email = await d.service.finish(p, code, pending);
      if (!email) return fail(res, "unsafe_email");
      const result = await d.auth.signInVerified(email, client(req));
      res.clearCookie(COOKIE, BASE);
      res.set("Cache-Control", "no-store");
      if (result === "no_account") return fail(res, "no_account");
      if (result === "unavailable") return fail(res, "unavailable");
      if ("mfaRequired" in result) return void res.redirect(302, `${web}/login#sso_mfa=${result.challengeToken}`);
      const s: IssuedSession = result;
      if (s.refreshToken && s.refreshExpiresAt) setRefreshCookie(res, s.refreshToken, s.refreshExpiresAt);
      res.redirect(302, `${web}/`);
    } catch (e) { fail(res, e instanceof SsoFailure ? e.reason : "failed"); }
  });
  return r;
}
