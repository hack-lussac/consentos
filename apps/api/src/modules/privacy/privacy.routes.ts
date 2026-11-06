import { Router, type RequestHandler } from "express";
import { validate } from "../../middleware/validate.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Db } from "../../database/index.js";
import { PrivacyService } from "./privacy.service.js";
import {
  commentBody,
  createRequestBody,
  createVerificationBody,
  listQuery,
  orgParams,
  requestParams,
  reviewVerificationBody,
  updateRequestBody,
  verificationParams,
} from "./privacy.schemas.js";

export function privacyRouter(d: { db: Db; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const svc = new PrivacyService(d.db);
  const base = "/organizations/:orgId/privacy/requests";
  r.use(base, d.authenticate);
  r.use(`${base}/:requestId`, d.authenticate);
  const inOrg = orgContext(d.resolver);
  const read = [inOrg, requirePermission("privacy_ops:read")];
  const manage = [inOrg, requirePermission("privacy_ops:manage")];
  r.post(base, ...manage, validate({ params: orgParams, body: createRequestBody }), async (req, res) => {
    res.status(201).json(await svc.create(req.org!.orgId, req.auth!.userId, req.body));
  });
  r.get(base, ...read, validate({ params: orgParams, query: listQuery }), async (req, res) => {
    const filters = res.locals.query as { status?: string; type?: string };
    res.json({ data: await svc.list(req.org!.orgId, req.auth!.userId, filters) });
  });
  r.get(`${base}/:requestId`, ...read, validate({ params: requestParams }), async (req, res) => {
    res.json(await svc.get(req.org!.orgId, req.auth!.userId, req.params.requestId as string));
  });
  r.patch(`${base}/:requestId`, ...manage, validate({ params: requestParams, body: updateRequestBody }), async (req, res) => {
    res.json(await svc.update(req.org!.orgId, req.auth!.userId, req.params.requestId as string, req.body));
  });
  r.post(`${base}/:requestId/comments`, ...manage, validate({ params: requestParams, body: commentBody }), async (req, res) => {
    res.status(201).json(await svc.addComment(req.org!.orgId, req.auth!.userId, req.params.requestId as string, req.body.body, req.body.visibility));
  });
  r.get(`${base}/:requestId/verification`, ...read, validate({ params: requestParams }), async (req, res) => {
    res.json({
      data: await svc.listVerifications(
        req.org!.orgId,
        req.auth!.userId,
        req.params.requestId as string,
      ),
    });
  });

  r.post(`${base}/:requestId/verification`, ...manage, validate({ params: requestParams, body: createVerificationBody }), async (req, res) => {
    res.status(201).json(await svc.createVerification(
      req.org!.orgId,
      req.auth!.userId,
      req.params.requestId as string,
      req.body,
    ));
  });

  r.post(`${base}/:requestId/verification/:verificationId/review`, ...manage, validate({ params: verificationParams, body: reviewVerificationBody }), async (req, res) => {
    res.status(201).json(await svc.reviewVerification(
      req.org!.orgId,
      req.auth!.userId,
      req.params.requestId as string,
      req.params.verificationId as string,
      req.body,
    ));
  });

  return r;
}
