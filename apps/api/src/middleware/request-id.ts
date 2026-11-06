import "../common/request-context.js";
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

/** Accept an upstream correlation ID only if it is short and strictly safe; otherwise generate one. */
const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;
export const REQUEST_ID_HEADER = "x-request-id";

export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.get(REQUEST_ID_HEADER);
  req.requestId = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  next();
};
