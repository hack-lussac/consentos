import { DsrPermissions } from '../domain/permissions.js';
import { evaluateSla } from '../domain/sla.js';
import { Actor, Errors } from '../domain/types.js';
import { MessageRow, toSubjectView, visibilityForKind } from '../domain/visibility.js';
import { recordAudit } from '../infra/audit.js';
import type { Tx } from '../infra/integration.js';
import { deliverSubjectMessageAfterCommit, notifyStaffAfterCommit } from '../infra/notify.js';
import { getIntegration } from '../infra/integration.js';
import { withTenant } from '../infra/tenant.js';
import { assertOpen, loadWorkflow, requirePermission, updateWorkflow } from './context.js';
import { applyTransition } from './workflow.service.js';

const MAX_BODY = 10_000;
const cleanBody = (b: string) => {
  const t = Array.from(b).filter((char) => char.charCodeAt(0) !== 0).join('').trim();
  if (!t) throw Errors.validation('Message cannot be empty');
  if (t.length > MAX_BODY) throw Errors.validation(`Message exceeds ${MAX_BODY} characters`);
  return t;
};

type InternalKind = 'COMMENT' | 'REVIEWER_NOTE';
type OutboundKind = 'STATUS_UPDATE' | 'SUBJECT_MESSAGE' | 'INFO_REQUEST' | 'COMPLETION_NOTICE' | 'REJECTION_NOTICE';

export function addInternalNote(actor: Actor, requestId: string, kind: InternalKind, body: string) {
  if (kind === 'REVIEWER_NOTE') requirePermission(actor, DsrPermissions.REVIEW);
  // A comment changes the request's record, so read-only roles (Viewer, Auditor) cannot add one:
  // it needs a role that works on requests.
  else if (![DsrPermissions.MANAGE, DsrPermissions.REVIEW, DsrPermissions.APPROVE, DsrPermissions.COMMUNICATE].some((p) => actor.permissions.has(p)))
    throw Errors.forbidden('Your role can view this request but not comment on it');
  const text = cleanBody(body);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const wf = await loadWorkflow(tx, actor, requestId);
    const msg = await tx.dsrMessage.create({
      data: {
        organizationId: actor.organizationId, requestId,
        visibility: visibilityForKind(kind), // always INTERNAL
        direction: 'INTERNAL', kind, body: text, authorId: actor.id, authorType: 'USER',
      },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId: wf.requestId, actorId: actor.id,
      action: 'dsr.message.internal_added', entityType: 'DsrMessage', entityId: msg.id, metadata: { kind },
    });
    return msg;
  });
}

/**
 * Shared by approval side effects; runs in the caller's transaction. The message row is written now
 * (QUEUED) and delivered only after the transaction commits (see infra/notify.ts).
 */
export async function sendSystemSubjectNotice(tx: Tx, actor: Actor | null, organizationId: string, requestId: string, kind: OutboundKind | 'EXTENSION_NOTICE', body: string) {
  const text = cleanBody(body);
  const msg = await tx.dsrMessage.create({
    data: {
      organizationId, requestId, visibility: visibilityForKind(kind), direction: 'OUTBOUND', kind, body: text,
      authorId: actor?.id ?? null, authorType: actor ? 'USER' : 'SYSTEM', deliveryStatus: 'QUEUED',
    },
  });
  await recordAudit(tx, {
    organizationId, requestId, actorId: actor?.id ?? null, actorType: actor ? 'USER' : 'SYSTEM',
    action: 'dsr.message.subject_queued', entityType: 'DsrMessage', entityId: msg.id, metadata: { kind },
  });
  deliverSubjectMessageAfterCommit(tx, actor, { id: msg.id, organizationId, requestId, kind, body: text });
  return msg;
}

/** Re-attempts delivery of a subject-visible message whose delivery FAILED or was NOT_CONFIGURED. */
export function resendSubjectMessage(actor: Actor, messageId: string) {
  requirePermission(actor, DsrPermissions.COMMUNICATE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const m = await tx.dsrMessage.findFirst({ where: { id: messageId, organizationId: actor.organizationId } });
    if (!m || m.visibility !== 'SUBJECT_VISIBLE' || m.direction !== 'OUTBOUND') throw Errors.notFound('Message');
    if (!['FAILED', 'NOT_CONFIGURED'].includes(m.deliveryStatus)) throw Errors.conflict(`Message delivery is ${m.deliveryStatus}`);
    const claimed = await tx.dsrMessage.updateMany({
      where: { id: m.id, organizationId: actor.organizationId, deliveryStatus: m.deliveryStatus },
      data: { deliveryStatus: 'QUEUED' },
    });
    if (claimed.count !== 1) throw Errors.conflict('Message delivery was retried concurrently');
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId: m.requestId, actorId: actor.id,
      action: 'dsr.message.resend_requested', entityType: 'DsrMessage', entityId: m.id, metadata: { kind: m.kind },
    });
    deliverSubjectMessageAfterCommit(tx, actor, { id: m.id, organizationId: m.organizationId, requestId: m.requestId, kind: m.kind, body: m.body });
    return { ...m, deliveryStatus: 'QUEUED' as const };
  });
}

export function sendSubjectMessage(actor: Actor, requestId: string, kind: OutboundKind, body: string, opts: { pauseForInfo?: boolean } = {}) {
  requirePermission(actor, DsrPermissions.COMMUNICATE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const wf = await loadWorkflow(tx, actor, requestId);
    assertOpen(wf);

    if (kind === 'COMPLETION_NOTICE' && wf.stage !== 'APPROVED')
      throw Errors.invalidTransition(wf.stage, 'COMPLETION_NOTICE', 'final response must be approved first');
    if (kind === 'REJECTION_NOTICE' && wf.stage !== 'REJECTED')
      throw Errors.invalidTransition(wf.stage, 'REJECTION_NOTICE', 'rejection must be approved first');

    const msg = await sendSystemSubjectNotice(tx, actor, actor.organizationId, requestId, kind, body);

    if (kind === 'COMPLETION_NOTICE' || kind === 'REJECTION_NOTICE') {
      // Delivering the outcome stops the SLA clock.
      const now = new Date();
      const ev = evaluateSla({ slaStartedAt: wf.slaStartedAt, dueAt: wf.dueAt, pausedAt: null, completedAt: now }, wf.slaPolicy.atRiskThresholdPct, now);
      await updateWorkflow(tx, wf, { completedAt: now, slaStatus: ev.status });
      if (kind === 'COMPLETION_NOTICE') {
        const fresh = await loadWorkflow(tx, actor, requestId);
        await applyTransition(tx, actor, fresh, 'RESPONDED');
      }
    }
    if (kind === 'INFO_REQUEST' && opts.pauseForInfo && ['INTAKE_VERIFIED', 'DISCOVERY', 'FULFILLMENT'].includes(wf.stage)) {
      const fresh = await loadWorkflow(tx, actor, requestId);
      await applyTransition(tx, actor, fresh, 'AWAITING_SUBJECT_INFO');
    }
    return msg;
  });
}

/**
 * Inbound message from the data subject, called by your EXISTING subject
 * portal route after it has authenticated the subject for this request.
 */
export function recordSubjectReply(organizationId: string, requestId: string, body: string) {
  const text = cleanBody(body);
  return withTenant(organizationId, async (tx) => {
    const wf = await tx.dsrWorkflow.findFirst({ where: { organizationId, requestId } });
    if (!wf) throw Errors.notFound('Request');
    if (wf.stage === 'CLOSED') throw Errors.conflict('This request is closed');
    const msg = await tx.dsrMessage.create({
      data: { organizationId, requestId, visibility: 'SUBJECT_VISIBLE', direction: 'INBOUND', kind: 'SUBJECT_MESSAGE', body: text, authorType: 'DATA_SUBJECT' },
    });
    await recordAudit(tx, {
      organizationId, requestId, actorType: 'DATA_SUBJECT',
      action: 'dsr.message.subject_received', entityType: 'DsrMessage', entityId: msg.id,
    });
    notifyStaffAfterCommit(tx, {
      organizationId, requestId, event: 'dsr.subject.replied',
      userIds: await getIntegration().listRequestStakeholders(tx, organizationId, requestId),
    });
    return toSubjectView([msg as MessageRow])[0];
  });
}

export function listMessagesForStaff(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    await loadWorkflow(tx, actor, requestId);
    const rows = await tx.dsrMessage.findMany({ where: { organizationId: actor.organizationId, requestId }, orderBy: { createdAt: 'asc' } });
    // Reviewer notes are limited to reviewers/approvers.
    const canSeeReviewer = actor.permissions.has(DsrPermissions.REVIEW) || actor.permissions.has(DsrPermissions.APPROVE);
    return rows.filter((m) => m.kind !== 'REVIEWER_NOTE' || canSeeReviewer);
  });
}

/** Subject-portal read model. Only ever returns SubjectMessageDTOs. */
export function listMessagesForSubject(organizationId: string, requestId: string) {
  return withTenant(organizationId, async (tx) => {
    const rows = await tx.dsrMessage.findMany({
      where: { organizationId, requestId, visibility: 'SUBJECT_VISIBLE' },
      orderBy: { createdAt: 'asc' },
    });
    return toSubjectView(rows as MessageRow[]);
  });
}
