import type { Prisma } from '../../../../database/index.js';
import { buildChecklist } from '../domain/fulfillment.js';
import { DsrPermissions } from '../domain/permissions.js';
import { calculateDueDate, resumeClock } from '../domain/sla.js';
import { Actor, DSR_REQUEST_TYPES, DsrRequestType, Errors, FulfillmentStatus, WorkflowStage } from '../domain/types.js';
import { allowedNextStages, assertTransition } from '../domain/workflow.js';
import { recordAudit } from '../infra/audit.js';
import { getIntegration, Tx } from '../infra/integration.js';
import { withTenant } from '../infra/tenant.js';
import {
  assertOpen,
  evaluate,
  loadWorkflow,
  requirePermission,
  rescheduleReminders,
  rulesOf,
  updateWorkflow,
  WorkflowWithPolicy,
} from './context.js';
import { resolvePolicy } from './slaPolicy.service.js';

/** Starts the fulfillment workflow for an identity-verified DSR. Idempotent. */
export function initializeWorkflow(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.MANAGE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const integ = getIntegration();
    const existing = await tx.dsrWorkflow.findFirst({ where: { requestId, organizationId: actor.organizationId } });
    if (existing) return existing;

    const request = await integ.getRequest(tx, actor.organizationId, requestId);
    if (!request) throw Errors.notFound('Data subject request');
    if (!DSR_REQUEST_TYPES.includes(request.type)) throw Errors.validation(`Unsupported request type ${request.type}`);
    if (!(await integ.isIdentityVerified(tx, actor.organizationId, requestId)))
      throw Errors.invalidTransition('UNVERIFIED', 'INTAKE_VERIFIED', 'identity verification is not complete');

    const policy = await resolvePolicy(tx, actor.organizationId, request.type, request.jurisdiction);
    // The clock starts at receipt of the request; configure differently in policy if your regime requires.
    const dueAt = calculateDueDate(request.receivedAt, rulesOf(policy));

    const wf = await tx.dsrWorkflow.create({
      data: {
        organizationId: actor.organizationId,
        requestId,
        slaPolicyId: policy.id,
        slaStartedAt: request.receivedAt,
        dueAt,
        originalDueAt: dueAt,
        separationOfDutiesRequired: policy.requireSeparationOfDuties,
      },
      include: { slaPolicy: true },
    });
    await tx.dsrFulfillment.create({
      data: {
        organizationId: actor.organizationId,
        requestId,
        requestType: request.type,
        checklist: buildChecklist(request.type as DsrRequestType) as unknown as Prisma.InputJsonValue,
      },
    });
    await rescheduleReminders(tx, wf, dueAt);
    const ev = evaluate(wf);
    if (ev.status !== wf.slaStatus) await updateWorkflow(tx, wf, { slaStatus: ev.status });

    await recordAudit(tx, {
      organizationId: actor.organizationId,
      requestId,
      actorId: actor.id,
      action: 'dsr.workflow.initialized',
      entityType: 'DsrWorkflow',
      entityId: wf.id,
      metadata: { requestType: request.type, policyId: policy.id, dueAt: dueAt.toISOString() },
    });
    return wf;
  });
}

async function transitionContext(tx: Tx, wf: WorkflowWithPolicy) {
  const where = { organizationId: wf.organizationId, requestId: wf.requestId };
  const open = { in: ['OPEN', 'IN_PROGRESS', 'BLOCKED'] as const };
  const [openDiscoveryTasks, openFulfillmentTasks, discoveryRecordCount, fulfillment, approvedFinal, outcome] =
    await Promise.all([
      tx.dsrTask.count({ where: { ...where, type: 'DISCOVERY', status: { in: [...open.in] } } }),
      tx.dsrTask.count({ where: { ...where, type: 'FULFILLMENT', status: { in: [...open.in] } } }),
      tx.dsrDiscoveryRecord.count({ where }),
      tx.dsrFulfillment.findFirst({ where, select: { status: true } }),
      tx.dsrApproval.count({ where: { ...where, stage: 'FINAL_RESPONSE', status: 'APPROVED' } }),
      tx.dsrMessage.count({
        where: { ...where, kind: { in: ['COMPLETION_NOTICE', 'REJECTION_NOTICE'] }, visibility: 'SUBJECT_VISIBLE' },
      }),
    ]);
  return {
    openDiscoveryTasks,
    openFulfillmentTasks,
    discoveryRecordCount,
    fulfillmentStatus: (fulfillment?.status ?? null) as FulfillmentStatus | null,
    approvedFinalResponse: approvedFinal > 0,
    subjectNotifiedOfOutcome: outcome > 0,
  };
}

/**
 * Internal transition used by both the API and approval decisions.
 * Handles SLA pause/resume when entering/leaving AWAITING_SUBJECT_INFO.
 */
export async function applyTransition(
  tx: Tx,
  actor: Actor,
  wf: WorkflowWithPolicy,
  to: WorkflowStage,
  opts: { reason?: string | null; viaApprovalDecision?: boolean } = {},
) {
  assertOpen(wf);
  const from = wf.stage as WorkflowStage;
  const ctx = await transitionContext(tx, wf);
  assertTransition(from, to, { ...ctx, closedReason: opts.reason, viaApprovalDecision: opts.viaApprovalDecision });

  const now = new Date();
  const data: Parameters<typeof updateWorkflow>[2] = { stage: to };

  if (to === 'AWAITING_SUBJECT_INFO' && wf.slaPolicy.allowClockPause && !wf.pausedAt) {
    data.pausedAt = now;
    data.slaStatus = 'PAUSED';
  }
  if (from === 'AWAITING_SUBJECT_INFO' && wf.pausedAt) {
    const resumed = resumeClock(wf, now);
    data.dueAt = resumed.dueAt;
    data.pausedTotalSeconds = resumed.pausedTotalSeconds;
    data.pausedAt = null;
    await rescheduleReminders(tx, wf, resumed.dueAt, now);
  }
  if (to === 'CLOSED') {
    data.closedReason = opts.reason ?? null;
    if (!wf.completedAt) data.completedAt = now;
    await tx.dsrReminder.updateMany({
      where: { organizationId: wf.organizationId, requestId: wf.requestId, status: 'SCHEDULED' },
      data: { status: 'CANCELLED' },
    });
  }
  if (to === 'RESPONDED') {
    await tx.dsrFulfillment.updateMany({
      where: { organizationId: wf.organizationId, requestId: wf.requestId },
      data: { status: 'COMPLETED', completedAt: now },
    });
  }

  await updateWorkflow(tx, wf, data);
  const next = { ...wf, ...data } as WorkflowWithPolicy;
  if (!next.pausedAt) {
    const ev = evaluate(next, now);
    if (ev.status !== next.slaStatus) await updateWorkflow(tx, { ...next, version: wf.version + 1 }, { slaStatus: ev.status });
  }

  await recordAudit(tx, {
    organizationId: wf.organizationId,
    requestId: wf.requestId,
    actorId: actor.id,
    action: 'dsr.workflow.stage_changed',
    entityType: 'DsrWorkflow',
    entityId: wf.id,
    metadata: { from, to, viaApprovalDecision: !!opts.viaApprovalDecision, hasReason: !!opts.reason },
  });
}

const APPROVAL_ENTRY_STAGES: ReadonlySet<WorkflowStage> = new Set(['PENDING_APPROVAL', 'PENDING_REJECTION_APPROVAL']);

export function transitionStage(
  actor: Actor,
  requestId: string,
  to: WorkflowStage,
  opts: { reason?: string | null; expectedVersion?: number },
) {
  requirePermission(actor, DsrPermissions.MANAGE);
  if (APPROVAL_ENTRY_STAGES.has(to))
    throw Errors.validation('Use the approval request endpoint to submit for approval');
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const wf = await loadWorkflow(tx, actor, requestId);
    if (opts.expectedVersion !== undefined && opts.expectedVersion !== wf.version)
      throw Errors.conflict('The request was changed by someone else; reload and retry');
    await applyTransition(tx, actor, wf, to, { reason: opts.reason });
    return loadWorkflow(tx, actor, requestId);
  });
}

/** Aggregated read model for the request detail workspace. */
export function getWorkspace(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const wf = await loadWorkflow(tx, actor, requestId);
    const where = { organizationId: actor.organizationId, requestId };
    const [tasks, discoveries, approvals, extensions, escalations, fulfillment, evidenceCount, ctx] = await Promise.all([
      tx.dsrTask.findMany({ where, orderBy: { createdAt: 'asc' } }),
      tx.dsrDiscoveryRecord.findMany({ where, orderBy: { searchedAt: 'desc' } }),
      tx.dsrApproval.findMany({ where, orderBy: { requestedAt: 'desc' } }),
      tx.dsrDeadlineExtension.findMany({ where, orderBy: { createdAt: 'desc' } }),
      tx.dsrEscalation.findMany({ where, orderBy: { createdAt: 'desc' } }),
      tx.dsrFulfillment.findFirst({ where }),
      tx.dsrEvidence.count({ where: { ...where, deletedAt: null } }),
      transitionContext(tx, wf),
    ]);
    const { slaPolicy, ...workflow } = wf;
    return {
      workflow,
      sla: { ...evaluate(wf), policy: { id: slaPolicy.id, name: slaPolicy.name, responseDays: slaPolicy.responseDays, dayType: slaPolicy.dayType, allowClockPause: slaPolicy.allowClockPause, maxExtensions: slaPolicy.maxExtensions, maxExtensionDays: slaPolicy.maxExtensionDays } },
      allowedNextStages: allowedNextStages(wf.stage as WorkflowStage),
      readiness: ctx,
      tasks,
      discoveries,
      approvals,
      extensions,
      escalations,
      fulfillment,
      evidenceCount,
    };
  });
}

export interface DashboardFilters {
  stage?: WorkflowStage;
  slaStatus?: string;
  assignedToMe?: boolean;
  limit?: number;
  cursor?: string;
}

export function getDashboard(actor: Actor, filters: DashboardFilters) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const orgWhere = { organizationId: actor.organizationId };
    const where: Prisma.DsrWorkflowWhereInput = {
      ...orgWhere,
      ...(filters.stage ? { stage: filters.stage } : {}),
      ...(filters.slaStatus ? { slaStatus: filters.slaStatus as never } : {}),
    };
    if (filters.assignedToMe) {
      const mine = await tx.dsrTask.findMany({
        where: { ...orgWhere, assigneeId: actor.id, status: { in: ['OPEN', 'IN_PROGRESS', 'BLOCKED'] } },
        select: { requestId: true },
        distinct: ['requestId'],
      });
      const approvals = await tx.dsrApproval.findMany({
        where: { ...orgWhere, assignedApproverId: actor.id, status: 'PENDING' },
        select: { requestId: true },
      });
      where.requestId = { in: [...new Set([...mine, ...approvals].map((r) => r.requestId))] };
    }
    const limit = Math.min(filters.limit ?? 50, 200);
    const rows = await tx.dsrWorkflow.findMany({
      where,
      include: { slaPolicy: true },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(filters.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    });
    const grouped = await tx.dsrWorkflow.groupBy({
      by: ['slaStatus'],
      where: { ...orgWhere, stage: { not: 'CLOSED' } },
      _count: { _all: true },
    });
    const byStage = await tx.dsrWorkflow.groupBy({
      by: ['stage'],
      where: orgWhere,
      _count: { _all: true },
    });
    const pendingApprovals = await tx.dsrApproval.count({ where: { ...orgWhere, status: 'PENDING' } });
    const now = new Date();
    const items = rows.slice(0, limit).map((wf) => {
      const ev = evaluate(wf, now);
      return {
        requestId: wf.requestId,
        stage: wf.stage,
        dueAt: wf.dueAt,
        slaStatus: ev.status,
        remainingMs: ev.remainingMs,
        elapsedPct: ev.elapsedPct,
        escalationLevel: wf.escalationLevel,
        policyName: wf.slaPolicy.name,
      };
    });
    return {
      items,
      nextCursor: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null,
      summary: {
        bySlaStatus: Object.fromEntries(grouped.map((g) => [g.slaStatus, g._count._all])),
        byStage: Object.fromEntries(byStage.map((g) => [g.stage, g._count._all])),
        pendingApprovals,
      },
    };
  });
}
