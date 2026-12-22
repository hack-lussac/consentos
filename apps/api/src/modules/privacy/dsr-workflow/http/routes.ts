import { requirePermission } from '../services/context.js';
import { DsrPermissions } from '../domain/permissions.js';
import express, { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { rateKey, truncateIp, type RateLimiter } from '../../../auth/index.js';
import multer from 'multer';
import { ZodError, ZodTypeAny, z } from 'zod';
import { MAX_EVIDENCE_BYTES } from '../domain/evidencePolicy.js';
import { Actor, DomainError } from '../domain/types.js';
import { getIntegration } from '../infra/integration.js';
import * as approvals from '../services/approval.service.js';
import { refuseIfUnsafe } from '../../../../common/scan.js';
import * as audit from '../services/audit.service.js';
import * as comms from '../services/communication.service.js';
import * as evidence from '../services/evidence.service.js';
import * as fulfillment from '../services/fulfillment.service.js';
import * as portal from '../services/portal.service.js';
import * as reporting from '../services/reporting.service.js';
import * as sla from '../services/slaPolicy.service.js';
import * as tasks from '../services/task.service.js';
import * as workflow from '../services/workflow.service.js';
import * as S from './schemas.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_EVIDENCE_BYTES, files: 1, fields: 5 } });

type Handler = (req: Request, res: Response) => Promise<unknown>;
const h = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

function actorOf(req: Request): Actor {
  const a = getIntegration().resolveActor(req);
  if (!a) throw new DomainError('UNAUTHENTICATED', 'Authentication required', 401);
  return a;
}

const requireEvidenceUpload = (req: Request, _res: Response, next: NextFunction) => {
  try {
    requirePermission(actorOf(req), DsrPermissions.EVIDENCE_UPLOAD);
    next();
  } catch (error) {
    next(error);
  }
};

const parse = <T extends ZodTypeAny>(schema: T, v: unknown): z.infer<T> => schema.parse(v);

function sendFile(res: Response, f: { fileName: string; mimeType: string; data: Buffer }) {
  res.setHeader('Content-Type', f.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${f.fileName.replace(/"/g, '')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.send(f.data);
}

/** Mount behind your existing JWT middleware, e.g. app.use('/api/privacy', authenticate, buildDsrWorkflowRouter()). */
export function buildDsrWorkflowRouter(): Router {
  const r = Router();

  // ---- DSR register (requires only dsr:read; separate from Privacy Operations)
  r.get('/dsr-requests', h(async (req, res) => res.json(await reporting.listRegister(actorOf(req), parse(S.registerQuerySchema, req.query)))));
  r.get('/dsr-workflow/members', h(async (req, res) => res.json({ data: await reporting.listAssignableMembers(actorOf(req)) })));
  r.get('/dsr-workflow/reports/summary', h(async (req, res) => res.json(await reporting.getSummaryReport(actorOf(req), parse(S.reportQuerySchema, req.query)))));
  r.get('/dsr-workflow/reports/workflows.csv', h(async (req, res) => {
    const out = await reporting.exportWorkflowCsv(actorOf(req), parse(S.reportQuerySchema, req.query));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(out.csv);
  }));

  // ---- SLA policies
  r.get('/dsr-sla-policies', h(async (req, res) => res.json(await sla.listPolicies(actorOf(req)))));
  r.put('/dsr-sla-policies', h(async (req, res) => res.json(await sla.upsertPolicy(actorOf(req), parse(S.slaPolicySchema, req.body)))));
  r.post('/dsr-sla-policies/:policyId/deactivate', h(async (req, res) => {
    const { policyId } = parse(S.params.policyId, req.params);
    res.json(await sla.deactivatePolicy(actorOf(req), policyId));
  }));

  // ---- Dashboard & workspace
  r.get('/dsr-workflow/dashboard', h(async (req, res) => res.json(await workflow.getDashboard(actorOf(req), parse(S.dashboardQuerySchema, req.query)))));
  r.get('/dsr-workflow/my-tasks', h(async (req, res) => res.json(await tasks.listMyOpenTasks(actorOf(req)))));
  r.get('/dsr-workflow/my-approvals', h(async (req, res) => res.json(await approvals.listMyPendingApprovals(actorOf(req)))));
  r.post('/dsrs/:requestId/workflow', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.status(201).json(await workflow.initializeWorkflow(actorOf(req), requestId));
  }));
  r.get('/dsrs/:requestId/workflow', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await workflow.getWorkspace(actorOf(req), requestId));
  }));
  r.post('/dsrs/:requestId/workflow/transition', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    const body = parse(S.transitionSchema, req.body);
    res.json(await workflow.transitionStage(actorOf(req), requestId, body.to, body));
  }));

  // ---- Extensions & approvals
  r.post('/dsrs/:requestId/extensions', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.status(201).json(await approvals.requestExtension(actorOf(req), requestId, parse(S.extensionSchema, req.body)));
  }));
  r.post('/dsrs/:requestId/approvals', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.status(201).json(await approvals.requestApproval(actorOf(req), requestId, parse(S.approvalRequestSchema, req.body)));
  }));
  r.post('/dsr-approvals/:approvalId/decision', h(async (req, res) => {
    const { approvalId } = parse(S.params.approvalId, req.params);
    res.json(await approvals.decideApproval(actorOf(req), approvalId, parse(S.decisionSchema, req.body)));
  }));
  r.post('/dsr-approvals/:approvalId/cancel', h(async (req, res) => {
    const { approvalId } = parse(S.params.approvalId, req.params);
    await approvals.cancelApproval(actorOf(req), approvalId);
    res.status(204).end();
  }));

  // ---- Tasks & discovery
  r.get('/dsrs/:requestId/tasks', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await tasks.listTasks(actorOf(req), requestId));
  }));
  r.post('/dsrs/:requestId/tasks', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.status(201).json(await tasks.createTask(actorOf(req), requestId, parse(S.createTaskSchema, req.body)));
  }));
  r.patch('/dsr-tasks/:taskId', h(async (req, res) => {
    const { taskId } = parse(S.params.taskId, req.params);
    res.json(await tasks.updateTask(actorOf(req), taskId, parse(S.updateTaskSchema, req.body)));
  }));
  r.get('/dsrs/:requestId/discovery', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await tasks.listDiscovery(actorOf(req), requestId));
  }));
  r.post('/dsrs/:requestId/discovery', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.status(201).json(await tasks.recordDiscovery(actorOf(req), requestId, parse(S.discoverySchema, req.body)));
  }));

  // ---- Fulfillment
  r.get('/dsrs/:requestId/fulfillment', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await fulfillment.getFulfillment(actorOf(req), requestId));
  }));
  r.patch('/dsrs/:requestId/fulfillment/checklist/:key', h(async (req, res) => {
    const { requestId, key } = parse(S.params.checklist, req.params);
    res.json(await fulfillment.updateChecklistItem(actorOf(req), requestId, key, parse(S.checklistItemSchema, req.body)));
  }));
  r.post('/dsrs/:requestId/fulfillment/submit', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await fulfillment.submitForReview(actorOf(req), requestId, parse(S.submitReviewSchema, req.body).completionNotes));
  }));
  r.post('/dsrs/:requestId/fulfillment/review', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await fulfillment.reviewFulfillment(actorOf(req), requestId, parse(S.reviewSchema, req.body)));
  }));
  r.post('/dsrs/:requestId/fulfillment/exceptions', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await fulfillment.addException(actorOf(req), requestId, parse(S.exceptionSchema, req.body)));
  }));
  r.post('/dsrs/:requestId/fulfillment/whole-exception', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await fulfillment.markWholeRequestException(actorOf(req), requestId, parse(S.wholeExceptionSchema, req.body)));
  }));
  r.post('/dsrs/:requestId/fulfillment/confirm-deletion', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await fulfillment.confirmDeletion(actorOf(req), requestId, parse(S.deletionConfirmSchema, req.body)));
  }));

  // ---- Communication
  r.get('/dsrs/:requestId/messages', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await comms.listMessagesForStaff(actorOf(req), requestId));
  }));
  r.post('/dsrs/:requestId/notes', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    const b = parse(S.internalNoteSchema, req.body);
    res.status(201).json(await comms.addInternalNote(actorOf(req), requestId, b.kind, b.body));
  }));
  r.post('/dsrs/:requestId/subject-messages', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    const b = parse(S.subjectMessageSchema, req.body);
    res.status(201).json(await comms.sendSubjectMessage(actorOf(req), requestId, b.kind, b.body, { pauseForInfo: b.pauseForInfo }));
  }));

  // ---- Evidence
  r.get('/dsrs/:requestId/evidence', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await evidence.listEvidence(actorOf(req), requestId));
  }));
  r.post('/dsrs/:requestId/evidence', requireEvidenceUpload, upload.single('file'), h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    if (!req.file) throw new DomainError('VALIDATION_ERROR', 'file is required', 422);
    const unsafe = await refuseIfUnsafe(req.file); if (unsafe) throw new DomainError('VALIDATION_ERROR', unsafe, 422);
    const meta = parse(S.evidenceMetaSchema, req.body);
    res.status(201).json(await evidence.uploadEvidence(actorOf(req), requestId, {
      ...meta, fileName: req.file.originalname, mimeType: req.file.mimetype, data: req.file.buffer,
    }));
  }));
  r.get('/dsr-evidence/:evidenceId/download', h(async (req, res) => {
    const { evidenceId } = parse(S.params.evidenceId, req.params);
    sendFile(res, await evidence.downloadEvidence(actorOf(req), evidenceId));
  }));
  r.delete('/dsr-evidence/:evidenceId', h(async (req, res) => {
    const { evidenceId } = parse(S.params.evidenceId, req.params);
    await evidence.deleteEvidence(actorOf(req), evidenceId);
    res.status(204).end();
  }));
  r.post('/dsr-evidence/:evidenceId/export-grants', h(async (req, res) => {
    const { evidenceId } = parse(S.params.evidenceId, req.params);
    res.status(201).json(await evidence.createExportGrant(actorOf(req), evidenceId, parse(S.exportGrantSchema, req.body)));
  }));
  r.post('/dsr-export-grants/:grantId/revoke', h(async (req, res) => {
    const { grantId } = parse(S.params.grantId, req.params);
    await evidence.revokeExportGrant(actorOf(req), grantId);
    res.status(204).end();
  }));

  r.get('/dsrs/:requestId/export-grants', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await evidence.listExportGrants(actorOf(req), requestId));
  }));
  r.post('/dsr-messages/:messageId/resend', h(async (req, res) => {
    const { messageId } = parse(S.params.messageId, req.params);
    res.json(await comms.resendSubjectMessage(actorOf(req), messageId));
  }));

  // ---- Subject portal access (staff side)
  r.post('/dsrs/:requestId/portal-invitations', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.status(201).json(await portal.createPortalInvite(actorOf(req), requestId));
  }));
  r.get('/dsrs/:requestId/portal-access', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await portal.listPortalAccess(actorOf(req), requestId));
  }));
  r.post('/dsrs/:requestId/portal-access/revoke', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await portal.revokePortalAccess(actorOf(req), requestId));
  }));

  // ---- Audit
  r.get('/dsrs/:requestId/audit', h(async (req, res) => {
    const { requestId } = parse(S.params.requestId, req.params);
    res.json(await audit.listAuditForRequest(actorOf(req), requestId, parse(S.auditQuerySchema, req.query)));
  }));
  r.get('/dsr-audit/verify', h(async (req, res) => res.json(await audit.verifyOrganizationAuditChain(actorOf(req)))));

  r.use(dsrErrorHandler);
  return r;
}

/** Fixed-window limiter keyed by bucket + truncated client IP (+ optional extra key). */
function limit(limiter: RateLimiter, bucket: string, max: number, windowSeconds: number, extra?: (req: Request) => string): RequestHandler {
  return async (req, _res, next) => {
    try {
      const r = await limiter.hit(rateKey('dsr-public', bucket, truncateIp(req.ip) ?? '?', extra?.(req) ?? ''), max, windowSeconds);
      if (!r.allowed) {
        _res.setHeader('Retry-After', String(r.retryAfterSeconds));
        return next(new DomainError('RATE_LIMITED', 'Too many requests. Please try again later.', 429));
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

const bearer = (req: Request) => /^Bearer ([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})$/i.exec(req.get('authorization') ?? '')?.[1] ?? null;

/**
 * Data-subject portal, mounted at /public/v1/dsr-portal. Authenticated by the portal session bearer
 * token (never a cookie, so there is no CSRF surface). The ANTIMORA web app is the only client and is
 * same-origin via the reverse proxy, so no CORS headers are emitted.
 */
export function buildSubjectPortalRouter(limiter: RateLimiter): Router {
  const r = Router();
  r.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  r.use(express.json({ limit: '16kb', strict: true }));
  const session = async (req: Request) => portal.resolveSubjectSession(bearer(req));

  r.post('/start', limit(limiter, 'portal-start', 10, 900), h(async (req, res) => {
    const { invite } = parse(S.portalStartSchema, req.body);
    res.status(201).json(await portal.startPortalSignIn(invite));
  }));
  r.post('/verify', limit(limiter, 'portal-verify', 30, 900), h(async (req, res) => {
    const { challenge, code } = parse(S.portalVerifySchema, req.body);
    res.json(await portal.verifyPortalCode(challenge, code));
  }));
  r.get('/me', limit(limiter, 'portal-read', 120, 300), h(async (req, res) => {
    res.json(await portal.getSubjectPortalView(await session(req)));
  }));
  r.post('/messages', limit(limiter, 'portal-message', 20, 3600), h(async (req, res) => {
    const s = await session(req);
    const { body } = parse(S.portalMessageSchema, req.body);
    res.status(201).json(await comms.recordSubjectReply(s.organizationId, s.requestId, body));
  }));
  r.get('/downloads/:grantId', limit(limiter, 'portal-download', 30, 900), h(async (req, res) => {
    const s = await session(req);
    const { grantId } = parse(S.params.grantId, req.params);
    sendFile(res, await evidence.redeemExportGrantForSubject(s.organizationId, s.requestId, grantId));
  }));
  r.post('/logout', h(async (req, res) => {
    await portal.endSubjectSession(await session(req));
    res.status(204).end();
  }));
  r.use(dsrErrorHandler);
  return r;
}

/** Public, token-authorised export download, mounted at /public/v1/dsr-exports. Rate limited per IP. */
export function buildExportDownloadRouter(limiter: RateLimiter): Router {
  const r = Router();
  r.get('/:token', limit(limiter, 'export-token', 20, 60), h(async (req, res) => {
    const token = z.string().max(200).regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{40,}$/i).safeParse(req.params.token);
    if (!token.success) throw new DomainError('NOT_FOUND', 'Download not found', 404);
    res.setHeader('Referrer-Policy', 'no-referrer');
    sendFile(res, await evidence.redeemExportGrant(token.data));
  }));
  r.use(dsrErrorHandler);
  return r;
}

/** Never echoes stack traces, SQL or request bodies. */
export function dsrErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
) {
  if (err instanceof DomainError) {
    if (err.httpStatus === 429 && !res.getHeader('Retry-After')) res.setHeader('Retry-After', '60');
    return res.status(err.httpStatus).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
  }

  if (err instanceof ZodError) {
    return res.status(422).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid input',
        details: err.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
    });
  }

  if (err instanceof multer.MulterError) {
    return res.status(422).json({
      error: {
        code: 'UPLOAD_ERROR',
        message: err.code === 'LIMIT_FILE_SIZE'
          ? 'File too large'
          : 'Upload rejected',
      },
    });
  }

  const error = err instanceof Error ? err : new Error('Unknown error');
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : undefined;

  if (code === 'P2002') {
    return res.status(409).json({
      error: { code: 'CONFLICT', message: 'Duplicate record' },
    });
  }

  if (code === 'P2025') {
    return res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
  }

  req.log.error(
    {
      requestId: req.requestId,
      errorName: error.name,
      errorMessage: error.message.slice(0, 500),
      errorCode: code,
    },
    'DSR request failed',
  );

  return res.status(500).json({
    error: {
      code: 'INTERNAL',
      message: 'Unexpected error',
      requestId: req.requestId,
    },
  });
}
