import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import {
  emailSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from "@consentos/validation";
import { NotFoundError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { requireCsrfIntent } from "../../middleware/csrf.js";
import { totpCodeSchema } from "@consentos/validation";
import type { AuthService, IssuedSession } from "./auth.service.js";
import { InvalidMfaCodeError, type MfaService } from "./mfa.service.js";

import { changePasswordBody, mfaChallengeBody, reauthPassword } from "./schemas.js";
import { summariseUserAgent, truncateIp } from "./client-info.js";
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from "./cookies.js";

const ACCEPTED = { message: "If the details are valid, we have sent an email with next steps." };

function client(req: Request) {
  return { ip: truncateIp(req.ip), userAgent: summariseUserAgent(req.get("user-agent")) };
}

function sendSession(res: Parameters<RequestHandler>[1], s: IssuedSession) {
  if (s.refreshToken && s.refreshExpiresAt) setRefreshCookie(res, s.refreshToken, s.refreshExpiresAt);
  res.json({ accessToken: s.accessToken, tokenType: "Bearer", expiresIn: s.expiresIn, user: s.user });
}

export function authRouter(deps: {
  auth: AuthService;
  mfa: MfaService;
  authenticate: RequestHandler;
  corsOrigins: readonly string[];
}): Router {
  const { auth, mfa } = deps;
  const r = Router();
  const csrf = requireCsrfIntent(deps.corsOrigins);

  r.post("/register", validate({ body: registerSchema }), async (req, res) => {
    await auth.register(req.body, client(req));
    res.status(202).json(ACCEPTED);
  });
  r.post("/verify-email", validate({ body: verifyEmailSchema }), async (req, res) => {
    await auth.verifyEmail(req.body.token);
    res.status(204).end();
  });
  r.post("/verify-email/resend", validate({ body: z.strictObject({ email: emailSchema }) }), async (req, res) => {
    await auth.resendVerification(req.body.email, client(req));
    res.status(202).json(ACCEPTED);
  });
  r.post("/login", validate({ body: loginSchema }), async (req, res) => {
    const result = await auth.login(req.body, client(req));
    if ("mfaRequired" in result) {
      res.json({ mfaRequired: true, challengeToken: result.challengeToken, expiresIn: result.expiresIn }); // no cookie
      return;
    }
    sendSession(res, result);
  });
  r.post("/mfa/verify", validate({ body: mfaChallengeBody }), async (req, res) => {
    try {
      const { user } = await mfa.completeChallenge(req.body.challengeToken, req.body);
      sendSession(res, await auth.completeMfaLogin(user, client(req)));
    } catch (err) {
      if (err instanceof InvalidMfaCodeError) await auth.recordMfaFailure(null, client(req));
      throw err;
    }
  });
  r.post("/refresh", csrf, async (req, res) => {
    try {
      sendSession(res, await auth.refresh(readRefreshCookie(req)));
    } catch (err) {
      clearRefreshCookie(res);
      throw err;
    }
  });
  r.post("/logout", csrf, async (req, res) => {
    await auth.logout(readRefreshCookie(req));
    clearRefreshCookie(res);
    res.status(204).end();
  });
  r.post("/forgot-password", validate({ body: forgotPasswordSchema }), async (req, res) => {
    await auth.forgotPassword(req.body.email, client(req));
    res.status(202).json(ACCEPTED);
  });
  r.post("/reset-password", validate({ body: resetPasswordSchema }), async (req, res) => {
    await auth.resetPassword(req.body.token, req.body.password);
    clearRefreshCookie(res);
    res.status(204).end();
  });

  // Authenticated
  r.get("/me", deps.authenticate, async (req, res) => {
    res.json(await auth.getProfile(req.auth!.userId));
  });
  r.post("/password", deps.authenticate, validate({ body: changePasswordBody }), async (req, res) => {
    await auth.changePassword(req.auth!.userId, req.auth!.sessionId, req.body.currentPassword, req.body.newPassword);
    res.status(204).end();
  });
  r.get("/sessions", deps.authenticate, async (req, res) => {
    const sessions = await auth.listSessions(req.auth!.userId);
    res.json({ data: sessions.map((s) => ({ ...s, current: s.id === req.auth!.sessionId })) });
  });
  r.delete(
    "/sessions/:id",
    deps.authenticate,
    validate({ params: z.object({ id: z.string().uuid() }) }),
    async (req, res) => {
      if (!(await auth.revokeOwnSession(req.auth!.userId, req.params.id as string))) throw new NotFoundError();
      res.status(204).end();
    },
  );
  // MFA management (authenticated)
  r.get("/mfa", deps.authenticate, async (req, res) => {
    res.json(await mfa.status(req.auth!.userId));
  });
  r.post(
    "/mfa/setup",
    deps.authenticate,
    validate({ body: z.strictObject({ password: reauthPassword }) }),
    async (req, res) => {
      res.json(await mfa.beginSetup(req.auth!.userId, req.body.password));
    },
  );
  r.post(
    "/mfa/setup/confirm",
    deps.authenticate,
    validate({ body: z.strictObject({ code: totpCodeSchema }) }),
    async (req, res) => {
      res.json(await mfa.confirmSetup(req.auth!.userId, req.body.code));
    },
  );
  r.post(
    "/mfa/recovery-codes",
    deps.authenticate,
    validate({ body: z.strictObject({ code: totpCodeSchema }) }),
    async (req, res) => {
      res.json(await mfa.regenerateRecoveryCodes(req.auth!.userId, req.body.code));
    },
  );
  r.post(
    "/mfa/disable",
    deps.authenticate,
    validate({ body: z.strictObject({ password: reauthPassword, code: totpCodeSchema }) }),
    async (req, res) => {
      await mfa.disable(req.auth!.userId, req.body.password, req.body.code);
      clearRefreshCookie(res);
      res.status(204).end();
    },
  );
  r.get("/login-history", deps.authenticate, async (req, res) => {
    res.json({ data: await auth.loginHistory(req.auth!.userId) });
  });
  return r;
}
