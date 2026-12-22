import type { RequestHandler } from "express";
import { UnsupportedMediaTypeError } from "../common/errors.js";

const BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * The ONLY endpoints that accept multipart/form-data: authenticated DSR evidence upload (bearer token,
 * so a cross-site form post carries no credentials). Exact-match on POST + full path; multer then
 * enforces a single file, size limit and field count after authentication and permission checks.
 */
const MULTIPART_ROUTES = [
  /^\/api\/v1\/organizations\/[0-9a-f-]{36}\/records\/files$/i,
  /^\/api\/v1\/organizations\/[0-9a-f-]{36}\/breaches\/[0-9a-f-]{36}\/evidence$/i,
  /^\/api\/v1\/organizations\/[0-9a-f-]{36}\/privacy-workflow\/dsrs\/[0-9a-f-]{36}\/evidence$/i,
  /^\/api\/v1\/organizations\/[0-9a-f-]{36}\/vendors\/[0-9a-f-]{36}\/evidence$/i,
  // Vendor portal: the private link in the path is the credential, so a cross-site form cannot reach it without already holding the link.
  /^\/api\/v1\/public\/vendor-portal\/[A-Za-z0-9_-]{40,50}\/evidence$/,
];
export const isMultipartAllowed = (method: string, path: string) =>
  method === "POST" && MULTIPART_ROUTES.some((re) => re.test(path));

/**
 * Requests that carry a body must be application/json. Besides correctness this blocks
 * "simple" cross-site form/text/plain submissions, which browsers send without a CORS preflight.
 */
export const requireJson: RequestHandler = (req, _res, next) => {
  const hasBody = Number(req.get("content-length") ?? 0) > 0 || req.get("transfer-encoding") !== undefined;
  if (BODY_METHODS.has(req.method) && hasBody && !req.is("application/json")) {
    if (req.is("multipart/form-data") && isMultipartAllowed(req.method, req.originalUrl.split("?")[0] ?? "")) {
      next();
      return;
    }
    next(new UnsupportedMediaTypeError());
    return;
  }
  next();
};
