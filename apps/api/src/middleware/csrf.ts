import type { RequestHandler } from "express";
import { ForbiddenError } from "../common/errors.js";
import { isAllowedOrigin } from "./origins.js";

export const CSRF_HEADER = "x-csrf-intent";

/**
 * For endpoints authenticated by cookie (refresh, logout). Two independent checks:
 *  1. A custom header: cannot be set cross-site without a CORS preflight, which our allow-list refuses.
 *  2. Origin must be present and allow-listed (browsers always send Origin on POST fetches).
 * Together with SameSite=Strict cookies and JSON-only bodies this gives defence in depth.
 */
export function requireCsrfIntent(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return async (req, _res, next) => {
    const origin = req.get("origin");
    if (req.get(CSRF_HEADER) !== "1" || !origin || !(await isAllowedOrigin(origin, allowed))) {
      next(new ForbiddenError("Request blocked by CSRF protection."));
      return;
    }
    next();
  };
}
