import cors from "cors";
import type { RequestHandler } from "express";
import { ForbiddenError } from "../common/errors.js";
import { isAllowedOrigin } from "./origins.js";

/**
 * Exact-match origin allow-list. Note: CORS only controls whether *browsers* expose responses;
 * it is not an authorization control. Cookie-authenticated mutations additionally check
 * Origin + a custom header (Step 1.4).
 */
export function corsPolicy(allowedOrigins: readonly string[]): RequestHandler[] {
  const allowed = new Set(allowedOrigins);
  const rejectDisallowedPreflight: RequestHandler = async (req, _res, next) => {
    const origin = req.get("origin");
    if (req.method === "OPTIONS" && origin && !(await isAllowedOrigin(origin, allowed))) {
      next(new ForbiddenError("Origin not allowed."));
      return;
    }
    next();
  };
  const handler = cors({
    // Static WEB_ORIGIN list, plus customers' verified own domains (middleware/origins.ts).
    origin: (origin, cb) => {
      isAllowedOrigin(origin, allowed).then((ok) => cb(null, ok), () => cb(null, false));
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Request-Id",
      "X-Organization-Id",
      "X-CSRF-Intent",
      "Idempotency-Key",
    ],
    exposedHeaders: ["X-Request-Id", "Retry-After"],
    maxAge: 600,
  });
  return [rejectDisallowedPreflight, handler];
}
