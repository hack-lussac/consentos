import type { RequestHandler } from "express";
import { UnauthorizedError } from "../../common/errors.js";
import { InvalidAccessTokenError, type AccessTokenService } from "./access-tokens.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's official augmentation point
  namespace Express {
    interface Request {
      auth?: { userId: string; sessionId: string };
    }
  }
}

export interface SessionValidator {
  validateSession(userId: string, sessionId: string): Promise<boolean>;
}

/**
 * Bearer access token -> verified claims -> live session check. The DB check makes logout,
 * password reset and token-reuse revocation effective immediately, not after token expiry.
 */
export function authenticate(tokens: AccessTokenService, sessions: SessionValidator): RequestHandler {
  return async (req, _res, next) => {
    const header = req.get("authorization");
    const match = header?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/);
    if (!match) return next(new UnauthorizedError());
    try {
      const claims = await tokens.verify(match[1]!);
      if (!(await sessions.validateSession(claims.userId, claims.sessionId))) return next(new UnauthorizedError());
      req.auth = claims;
      next();
    } catch (err) {
      next(err instanceof InvalidAccessTokenError ? new UnauthorizedError() : err);
    }
  };
}
