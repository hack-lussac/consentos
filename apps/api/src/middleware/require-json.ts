import type { RequestHandler } from "express";
import { UnsupportedMediaTypeError } from "../common/errors.js";

const BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Requests that carry a body must be application/json. Besides correctness this blocks
 * "simple" cross-site form/text/plain submissions, which browsers send without a CORS preflight.
 */
export const requireJson: RequestHandler = (req, _res, next) => {
  const hasBody = Number(req.get("content-length") ?? 0) > 0 || req.get("transfer-encoding") !== undefined;
  if (BODY_METHODS.has(req.method) && hasBody && !req.is("application/json")) {
    next(new UnsupportedMediaTypeError());
    return;
  }
  next();
};
