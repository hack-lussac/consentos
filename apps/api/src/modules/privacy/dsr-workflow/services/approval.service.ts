import type { DsrApproval } from '../../../../database/index.js';
import { assertAssignableApprover, assertCanDecide, SodContext, validateDecision } from '../domain/approval.js';
import { DsrPermissions } from '../domain/permissions.js';
import { addCountedDays, validateExtensionRequest } from '../domain/sla.js';
import { Actor, ApprovalStage, Errors } from '../domain/types.js';
import { recordAudit } from '../infra/audit.js';
import { getIntegration, Tx } from '../infra/integration.js';
import { withTenant } from '../infra/tenant.js';
import { notifyStaffAfterCommit } from '../infra/notify.js';
import { assertOpen, loadWorkflow, requirePermission, rescheduleReminders, rulesOf, updateWorkflow, WorkflowWithPolicy } from './context.js';
import { sendSystemSubjectNotice } from './communication.service.js';
import { applyTransition } from './workflow.service.js';

/** Users whose involvement disqualifies them from approving this stage. */
async function conflictedUsers(tx: Tx, wf: WorkflowWithPolicy, approval: Pick<DsrApproval, 'stage' | 'requestedById' | 'subjectEntityId'>) {
  const where = { organizationId: wf.organizationId, requestId: wf.requestId };
  const f = await tx.dsrFulfillment.findFirst({ where, select: { preparedById: true, verifiedById: true } });
  const ids: Array<string | null | undefined> = [approval.requestedById];
  if (approval.stage === 'FINAL_RESPONSE' || approval.stage === 'ERASURE_EXECUTION')
    ids.push(f?.preparedById, f?.verifiedById);
  if (approval.stage === 'EXPORT_RELEASE') {
    ids.push(f?.preparedById);
    if (approval.subjectEntityId) {
      const ev = await tx.dsrEvidence.findFirst({ where: { ...where, id: approval.subjectEntityId }, select: { uploadedById: true } });
      ids.push(ev?.uploadedById);
    }
  }
  return ids;
}

async function sod(tx: Tx, wf: WorkflowWithPolicy, approval: Pick<DsrApproval, 'stage' | 'requestedById' | 'subjectEntityId'>): Promise<SodContext> {
  return { separationOfDutiesRequired: wf.separationOfDutiesRequired, conflictedUserIds: await conflictedUsers(tx, wf, approval) };
}

async function createApproval(
  tx: Tx,
  actor: Actor,
  wf: WorkflowWithPolicy,
  stage: ApprovalStage,
  assignedApproverId: string | null,
  subjectEntityId: string | null,
) {
  const dup = await tx.dsrApproval.count({
    where: { organizationId: wf.organizationId, requestId: wf.requestId, stage, status: 'PENDING', subjectEntityId },
  });
  if (dup) throw Errors.conflict('An approval for this item is already pending');

  if (assignedApproverId) {
    const perms = await getIntegration().getUserPermissions(tx, wf.organizationId, assignedApproverId);
    if (!perms) throw Errors.validation('Assigned approver is not a member of this organization');
    assertAssignableApprover(
      assignedApproverId,
      perms,
      stage,
      actor.id,
      await sod(tx, wf, { stage, requestedById: actor.id, subjectEntityId }),
    );
  }
  const approval = await tx.dsrApproval.create({
    data: {
      organizationId: wf.organizationId,
      requestId: wf.requestId,
      stage,
      requestedById: actor.id,
      assignedApproverId,
      subjectEntityId,
    },
  });
  await recordAudit(tx, {
    organizationId: wf.organizationId,
    requestId: wf.requestId,
    actorId: actor.id,
    action: 'dsr.approval.requested',
    entityType: 'DsrApproval',
    entityId: approval.id,
    metadata: { stage, assignedApproverId, subjectEntityId },
  });
  // Unassigned approvals go to every stakeholder; assigned ones only to the approver.
  notifyStaffAfterCommit(tx, {
    organizationId: wf.organizationId,
    userIds: assignedApproverId ? [assignedApproverId] : await getIntegration().listRequestStakeholders(tx, wf.organizationId, wf.requestId),
    event: assignedApproverId ? 'dsr.approval.assigned' : 'dsr.approval.requested',
    requestId: wf.requestId,
  });
  return approval;
}

export function requestApproval(
  actor: Actor,
  requestId: string,
  input: { stage: Exclude<ApprovalStage, 'DEADLINE_EXTENSION'>; assignedApproverId?: string | null; subjectEntityId?: string | null; reason?: string | null },
) {
  requirePermission(actor, DsrPermissions.MANAGE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const wf = await loadWorkflow(tx, actor, requestId);
    assertOpen(wf);

    if (input.stage === 'FINAL_RESPONSE') {
      await applyTransition(tx, actor, wf, 'PENDING_APPROVAL');
    } else if (input.stage === 'REQUEST_REJECTION') {
      if ((input.reason ?? '').trim().length < 20)
        throw Errors.validation('Explain the grounds for rejecting the request (at least 20 characters)');
      await applyTransition(tx, actor, wf, 'PENDING_REJECTION_APPROVAL');
      await tx.dsrMessage.create({
        data: {
          organizationId: wf.organizationId,
          requestId,
          visibility: 'INTERNAL',
          direction: 'INTERNAL',
          kind: 'REVIEWER_NOTE',
          body: `Proposed rejection grounds: ${input.reason!.trim()}`,
          authorId: actor.id,
          authorType: 'USER',
        },
      });
    } else if (input.stage === 'ERASURE_EXECUTION') {
      const f = await tx.dsrFulfillment.findFirst({ where: { organizationId: wf.organizationId, requestId } });
      if (f?.requestType !== 'ERASURE') throw Errors.validation('Erasure approval applies only to ERASURE requests');
    } else if (input.stage === 'EXPORT_RELEASE') {
      if (!input.subjectEntityId) throw Errors.validation('subjectEntityId (the export evidence id) is required');
      const ev = await tx.dsrEvidence.findFirst({
        where: { id: input.subjectEntityId, organizationId: wf.organizationId, requestId, deletedAt: null, isSubjectDeliverable: true },
      });
      if (!ev) throw Errors.validation('Export release requires a subject-deliverable evidence file');
    }
    const fresh = await loadWorkflow(tx, actor, requestId);
    return createApproval(tx, actor, fresh, input.stage, input.assignedApproverId ?? null, input.subjectEntityId ?? null);
  });
}

export function requestExtension(
  actor: Actor,
  requestId: string,
  input: { extensionDays: number; justification: string; assignedApproverId?: string | null },
) {
  requirePermission(actor, DsrPermissions.EXTENSION_REQUEST);
  if (input.justification.trim().length < 20)
    throw Errors.validation('A justification of at least 20 characters is required');
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const wf = await loadWorkflow(tx, actor, requestId);
    assertOpen(wf);
    if (wf.completedAt) throw Errors.conflict('The response has already been delivered');
    const where = { organizationId: wf.organizationId, requestId };
    const [approved, pending] = await Promise.all([
      tx.dsrDeadlineExtension.findMany({ where: { ...where, status: 'APPROVED' }, select: { extensionDays: true } }),
      tx.dsrDeadlineExtension.count({ where: { ...where, status: 'PENDING' } }),
    ]);
    validateExtensionRequest(rulesOf(wf.slaPolicy), approved.map((a) => a.extensionDays), pending, input.extensionDays);

    const ext = await tx.dsrDeadlineExtension.create({
      data: { ...where, requestedById: actor.id, extensionDays: input.extensionDays, justification: input.justification.trim(), previousDueAt: wf.dueAt },
    });
    const approval = await createApproval(tx, actor, wf, 'DEADLINE_EXTENSION', input.assignedApproverId ?? null, ext.id);
    await tx.dsrDeadlineExtension.update({ where: { id: ext.id }, data: { approvalId: approval.id } });
    await recordAudit(tx, {
      organizationId: wf.organizationId,
      requestId,
      actorId: actor.id,
      action: 'dsr.extension.requested',
      entityType: 'DsrDeadlineExtension',
      entityId: ext.id,
      metadata: { extensionDays: input.extensionDays },
    });
    return { extension: ext, approval };
  });
}

export function decideApproval(
  actor: Actor,
  approvalId: string,
  input: { decision: 'APPROVE' | 'REJECT'; note?: string | null; rejectionReason?: string | null },
) {
  validateDecision(input.decision, input.rejectionReason);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const approval = await tx.dsrApproval.findFirst({ where: { id: approvalId, organizationId: actor.organizationId } });
    if (!approval) throw Errors.notFound('Approval');
    const wf = await loadWorkflow(tx, actor, approval.requestId);
    assertOpen(wf);
    assertCanDecide(approval, actor, await sod(tx, wf, approval));

    const now = new Date();
    const status = input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const res = await tx.dsrApproval.updateMany({
      where: { id: approval.id, organizationId: actor.organizationId, status: 'PENDING' },
      data: {
        status,
        decidedById: actor.id,
        decidedAt: now,
        decisionNote: input.note?.trim() || null,
        rejectionReason: status === 'REJECTED' ? input.rejectionReason!.trim() : null,
      },
    });
    if (res.count !== 1) throw Errors.conflict('Approval was decided concurrently');

    await recordAudit(tx, {
      organizationId: wf.organizationId,
      requestId: wf.requestId,
      actorId: actor.id,
      action: 'dsr.approval.decided',
      entityType: 'DsrApproval',
      entityId: approval.id,
      metadata: { stage: approval.stage, decision: status, hasNote: !!input.note, decidedAt: now.toISOString() },
    });

    notifyStaffAfterCommit(tx, {
      organizationId: wf.organizationId, userIds: [approval.requestedById],
      event: `dsr.approval.${status.toLowerCase()}`, requestId: wf.requestId,
    });

    // Side effects per stage
    switch (approval.stage) {
      case 'FINAL_RESPONSE':
        if (status === 'APPROVED') await applyTransition(tx, actor, wf, 'APPROVED', { viaApprovalDecision: true });
        else {
          await applyTransition(tx, actor, wf, 'FULFILLMENT', { viaApprovalDecision: true });
          await tx.dsrFulfillment.updateMany({
            where: { organizationId: wf.organizationId, requestId: wf.requestId },
            data: { status: 'IN_PROGRESS', verifiedById: null, verifiedAt: null },
          });
        }
        break;
      case 'REQUEST_REJECTION':
        await applyTransition(tx, actor, wf, status === 'APPROVED' ? 'REJECTED' : 'DISCOVERY', { viaApprovalDecision: true });
        break;
      case 'DEADLINE_EXTENSION':
        await applyExtensionDecision(tx, actor, wf, approval.subjectEntityId!, status === 'APPROVED');
        break;
      case 'ERASURE_EXECUTION':
      case 'EXPORT_RELEASE':
        break; // gates checked by fulfillment/evidence services
    }
    return tx.dsrApproval.findFirst({ where: { id: approval.id, organizationId: actor.organizationId } });
  });
}

async function applyExtensionDecision(tx: Tx, actor: Actor, wf: WorkflowWithPolicy, extensionId: string, approved: boolean) {
  const ext = await tx.dsrDeadlineExtension.findFirst({ where: { id: extensionId, organizationId: wf.organizationId } });
  if (!ext || ext.status !== 'PENDING') throw Errors.conflict('Extension is not pending');
  if (!approved) {
    await tx.dsrDeadlineExtension.update({ where: { id: ext.id }, data: { status: 'REJECTED' } });
    return;
  }
  const newDueAt = addCountedDays(wf.dueAt, ext.extensionDays, rulesOf(wf.slaPolicy));
  await tx.dsrDeadlineExtension.update({ where: { id: ext.id }, data: { status: 'APPROVED', newDueAt } });
  const current = await loadWorkflow(tx, actor, wf.requestId);
  await updateWorkflow(tx, current, { dueAt: newDueAt });
  await rescheduleReminders(tx, current, newDueAt);
  await recordAudit(tx, {
    organizationId: wf.organizationId,
    requestId: wf.requestId,
    actorId: actor.id,
    action: 'dsr.extension.applied',
    entityType: 'DsrDeadlineExtension',
    entityId: ext.id,
    metadata: { previousDueAt: ext.previousDueAt.toISOString(), newDueAt: newDueAt.toISOString() },
  });
  // Notify the data subject of the extension (generic wording; no internal justification exposed).
  await sendSystemSubjectNotice(tx, actor, wf.organizationId, wf.requestId, 'EXTENSION_NOTICE',
    `We need more time to complete your request. The new response deadline is ${newDueAt.toISOString().slice(0, 10)}.`);
  await tx.dsrDeadlineExtension.update({ where: { id: ext.id }, data: { subjectNotifiedAt: new Date() } });
}

export function cancelApproval(actor: Actor, approvalId: string) {
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const approval = await tx.dsrApproval.findFirst({ where: { id: approvalId, organizationId: actor.organizationId } });
    if (!approval) throw Errors.notFound('Approval');
    if (approval.status !== 'PENDING') throw Errors.conflict('Only pending approvals can be cancelled');
    if (approval.requestedById !== actor.id && !actor.permissions.has(DsrPermissions.MANAGE)) throw Errors.forbidden();
    const wf = await loadWorkflow(tx, actor, approval.requestId);
    // Guarded update: a concurrent decision must win over a cancel, never the reverse.
    const res = await tx.dsrApproval.updateMany({
      where: { id: approval.id, organizationId: actor.organizationId, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    if (res.count !== 1) throw Errors.conflict('Approval was decided concurrently');
    if (approval.stage === 'FINAL_RESPONSE' && wf.stage === 'PENDING_APPROVAL')
      await applyTransition(tx, actor, wf, 'FULFILLMENT', { viaApprovalDecision: true });
    if (approval.stage === 'REQUEST_REJECTION' && wf.stage === 'PENDING_REJECTION_APPROVAL')
      await applyTransition(tx, actor, wf, 'DISCOVERY', { viaApprovalDecision: true });
    if (approval.stage === 'DEADLINE_EXTENSION' && approval.subjectEntityId)
      await tx.dsrDeadlineExtension.updateMany({ where: { id: approval.subjectEntityId, organizationId: actor.organizationId, status: 'PENDING' }, data: { status: 'REJECTED' } });
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      requestId: approval.requestId,
      actorId: actor.id,
      action: 'dsr.approval.cancelled',
      entityType: 'DsrApproval',
      entityId: approval.id,
      metadata: { stage: approval.stage },
    });
  });
}

export function listMyPendingApprovals(actor: Actor) {
  requirePermission(actor, DsrPermissions.APPROVE);
  return withTenant(actor.organizationId, actor.id, (tx) =>
    tx.dsrApproval.findMany({
      where: {
        organizationId: actor.organizationId,
        status: 'PENDING',
        OR: [{ assignedApproverId: actor.id }, { assignedApproverId: null }],
        NOT: { requestedById: actor.id },
      },
      orderBy: { requestedAt: 'asc' },
    }),
  );
}
