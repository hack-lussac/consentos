import "../common/request-context.js";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type { Logger } from "pino";
import {
  AppError,
  BadRequestError,
  INTERNAL_ERROR,
  NotFoundError,
  PayloadTooLargeError,
  RateLimitedError,
  UnsupportedMediaTypeError,
  ValidationError,
  toProblem,
} from "../common/errors.js";
import { safePath } from "../common/logger.js";
import { zodToFieldErrors } from "./validate.js";
import { fromPlanLimit } from "../common/plan-limit.js";
import { ZodError } from "zod";

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(new NotFoundError());

/** body-parser errors carry a `type` and `status`; map the ones clients can cause. */
function fromBodyParser(err: unknown): AppError | null {
  if (typeof err !== "object" || err === null || !("type" in err)) return null;
  switch ((err as { type: unknown }).type) {
    case "entity.too.large":
      return new PayloadTooLargeError();
    case "entity.parse.failed":
      return new BadRequestError("The request body is not valid JSON.");
    case "encoding.unsupported":
    case "charset.unsupported":
      return new UnsupportedMediaTypeError();
    default:
      return null;
  }
}

export function errorHandler(logger: Logger, onServerError?: (method: string, path: string) => void): ErrorRequestHandler {
  // Express identifies error handlers by arity: keep all four parameters.
  return (err: unknown, req, res, _next) => {
    let appErr: AppError;
    if (err instanceof AppError) appErr = err;
    else if (err instanceof ZodError) appErr = new ValidationError(zodToFieldErrors(err));
    else appErr = fromBodyParser(err) ?? fromPlanLimit(err) ?? INTERNAL_ERROR;

    const logCtx = {
      requestId: req.requestId,
      method: req.method,
      path: safePath(req.originalUrl),
      status: appErr.status,
      code: appErr.code,
    };
    if (appErr.status >= 500) {
      // Full error (incl. stack) stays server-side only.
      logger.error({ ...logCtx, err }, "request failed");
      try { onServerError?.(req.method, logCtx.path); } catch { /* watching must never break a response */ }
    } else {
      logger.info(logCtx, "request rejected");
    }

    if (res.headersSent) {
      res.end();
      return;
    }
    if (appErr instanceof RateLimitedError) res.setHeader("Retry-After", String(appErr.retryAfterSeconds));
    res.status(appErr.status).type("application/problem+json").json(toProblem(appErr, req.requestId));
  };
}
