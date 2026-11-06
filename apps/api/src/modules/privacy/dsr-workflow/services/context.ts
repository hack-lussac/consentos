import type { DsrSlaPolicy, DsrWorkflow } from '../../../../database/index.js';
import { computeReminderTimes, evaluateSla, SlaPolicyRules } from '../domain/sla.js';
import { Actor, DayType, Errors } from '../domain/types.js';
import type { Tx } from '../infra/integration.js';

export function requirePermission(actor: Actor, ...perms: string[]) {
  if (!perms.every((p) => actor.permissions.has(p))) throw Errors.forbidden();
}

export type WorkflowWithPolicy = DsrWorkflow & { slaPolicy: DsrSlaPolicy };

/** 404 (not 403) for other tenants' requests so existence is not leaked. */
export async function loadWorkflow(tx: Tx, actor: Actor, requestId: string): Promise<WorkflowWithPolicy> {
  const wf = await tx.dsrWorkflow.findFirst({
    where: { requestId, organizationId: actor.organizationId },
    include: { slaPolicy: true },
  });
  if (!wf) throw Errors.notFound('DSR workflow');
  return wf;
}

export function assertOpen(wf: Pick<DsrWorkflow, 'stage'>) {
  if (wf.stage === 'CLOSED') throw Errors.conflict('This request is closed');
}

export function rulesOf(p: DsrSlaPolicy): SlaPolicyRules {
  return {
    responseDays: p.responseDays,
    dayType: p.dayType as DayType,
    atRiskThresholdPct: p.atRiskThresholdPct,
    allowClockPause: p.allowClockPause,
    maxExtensions: p.maxExtensions,
    maxExtensionDays: p.maxExtensionDays,
    reminderOffsetDays: p.reminderOffsetDays,
    holidays: p.holidays,
  };
}

export function evaluate(wf: WorkflowWithPolicy, now = new Date()) {
  return evaluateSla(
    { slaStartedAt: wf.slaStartedAt, dueAt: wf.dueAt, pausedAt: wf.pausedAt, completedAt: wf.completedAt },
    wf.slaPolicy.atRiskThresholdPct,
    now,
  );
}

/** Optimistic-concurrency update of the workflow row. */
export async function updateWorkflow(
  tx: Tx,
  wf: Pick<DsrWorkflow, 'id' | 'version' | 'organizationId'>,
  data: Partial<Omit<DsrWorkflow, 'id' | 'version' | 'organizationId' | 'requestId'>>,
) {
  const res = await tx.dsrWorkflow.updateMany({
    where: { id: wf.id, version: wf.version, organizationId: wf.organizationId },
    data: { ...data, version: { increment: 1 } },
  });
  if (res.count !== 1) throw Errors.conflict('The request was changed by someone else; reload and retry');
}

/** Replaces scheduled deadline reminders after the due date changes. */
export async function rescheduleReminders(tx: Tx, wf: WorkflowWithPolicy, dueAt: Date, now = new Date()) {
  await tx.dsrReminder.updateMany({
    where: { organizationId: wf.organizationId, requestId: wf.requestId, status: 'SCHEDULED', kind: 'DEADLINE_APPROACHING' },
    data: { status: 'CANCELLED' },
  });
  const times = computeReminderTimes(dueAt, wf.slaPolicy.reminderOffsetDays, now);
  if (times.length)
    await tx.dsrReminder.createMany({
      data: times.map((t) => ({
        organizationId: wf.organizationId,
        requestId: wf.requestId,
        kind: 'DEADLINE_APPROACHING',
        scheduledFor: t,
      })),
    });
}
