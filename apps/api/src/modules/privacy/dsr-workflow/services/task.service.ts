import { DsrPermissions } from '../domain/permissions.js';
import { assertTaskTransition, TaskStatus } from '../domain/tasks.js';
import { Actor, Errors } from '../domain/types.js';
import { recordAudit } from '../infra/audit.js';
import { getIntegration, Tx } from '../infra/integration.js';
import { withTenant } from '../infra/tenant.js';
import { assertOpen, loadWorkflow, requirePermission } from './context.js';

async function assertMember(tx: Tx, organizationId: string, userId: string) {
  const perms = await getIntegration().getUserPermissions(tx, organizationId, userId);
  if (!perms) throw Errors.validation('Assignee is not a member of this organization');
  if (!perms.has(DsrPermissions.READ)) throw Errors.validation('Assignee cannot access DSRs');
}

export interface CreateTaskInput {
  type: 'DISCOVERY' | 'FULFILLMENT' | 'REVIEW' | 'OTHER';
  title: string;
  description?: string | null;
  department?: string | null;
  systemName?: string | null;
  assigneeId?: string | null;
  dueAt?: Date | null;
}

export function createTask(actor: Actor, requestId: string, input: CreateTaskInput) {
  requirePermission(actor, DsrPermissions.MANAGE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const wf = await loadWorkflow(tx, actor, requestId);
    assertOpen(wf);
    if (input.assigneeId) await assertMember(tx, actor.organizationId, input.assigneeId);
    const task = await tx.dsrTask.create({
      data: { ...input, organizationId: actor.organizationId, requestId, createdById: actor.id },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      requestId,
      actorId: actor.id,
      action: 'dsr.task.created',
      entityType: 'DsrTask',
      entityId: task.id,
      metadata: { type: task.type, department: task.department, systemName: task.systemName, assigneeId: task.assigneeId },
    });
    if (task.assigneeId)
      await getIntegration().staffNotifier.notify({ organizationId: actor.organizationId, userIds: [task.assigneeId], event: 'dsr.task.assigned', requestId });
    return task;
  });
}

export interface UpdateTaskInput {
  status?: TaskStatus;
  assigneeId?: string | null;
  title?: string;
  description?: string | null;
  department?: string | null;
  systemName?: string | null;
  dueAt?: Date | null;
}

export function updateTask(actor: Actor, taskId: string, input: UpdateTaskInput) {
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const task = await tx.dsrTask.findFirst({ where: { id: taskId, organizationId: actor.organizationId } });
    if (!task) throw Errors.notFound('Task');
    // Assignees may update status on their own task; everything else needs MANAGE.
    const isAssignee = task.assigneeId === actor.id;
    const onlyStatus = Object.keys(input).every((k) => k === 'status');
    if (!(actor.permissions.has(DsrPermissions.MANAGE) || (isAssignee && onlyStatus && actor.permissions.has(DsrPermissions.READ))))
      throw Errors.forbidden();
    const wf = await loadWorkflow(tx, actor, task.requestId);
    assertOpen(wf);

    if (input.status) assertTaskTransition(task.status as TaskStatus, input.status);
    if (input.status === 'COMPLETED' && task.type === 'DISCOVERY') {
      const records = await tx.dsrDiscoveryRecord.count({ where: { organizationId: actor.organizationId, taskId: task.id } });
      if (!records) throw Errors.validation('Record the search result for this system before completing the task');
    }
    if (input.assigneeId) await assertMember(tx, actor.organizationId, input.assigneeId);

    const completing = input.status === 'COMPLETED' && task.status !== 'COMPLETED';
    const reopening = task.status === 'COMPLETED' && input.status && input.status !== 'COMPLETED';
    const updated = await tx.dsrTask.update({
      where: { id: task.id },
      data: {
        ...input,
        ...(completing ? { completedAt: new Date(), completedById: actor.id } : {}),
        ...(reopening ? { completedAt: null, completedById: null } : {}),
      },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      requestId: task.requestId,
      actorId: actor.id,
      action: 'dsr.task.updated',
      entityType: 'DsrTask',
      entityId: task.id,
      metadata: { fromStatus: task.status, toStatus: updated.status, assigneeChanged: input.assigneeId !== undefined && input.assigneeId !== task.assigneeId },
    });
    if (input.assigneeId && input.assigneeId !== task.assigneeId)
      await getIntegration().staffNotifier.notify({ organizationId: actor.organizationId, userIds: [input.assigneeId], event: 'dsr.task.assigned', requestId: task.requestId });
    return updated;
  });
}

export function listTasks(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    await loadWorkflow(tx, actor, requestId);
    return tx.dsrTask.findMany({ where: { organizationId: actor.organizationId, requestId }, orderBy: { createdAt: 'asc' } });
  });
}

export function listMyOpenTasks(actor: Actor) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, (tx) =>
    tx.dsrTask.findMany({
      where: { organizationId: actor.organizationId, assigneeId: actor.id, status: { in: ['OPEN', 'IN_PROGRESS', 'BLOCKED'] } },
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
    }),
  );
}

export interface DiscoveryInput {
  taskId?: string | null;
  systemName: string;
  systemIdentifier?: string | null;
  searchCriteriaSummary: string;
  result: 'NO_DATA_FOUND' | 'DATA_FOUND' | 'PARTIAL' | 'ERROR';
  recordCountEstimate?: number | null;
  notes?: string | null;
}

/**
 * Records a search of one system. These are MANUAL records made by staff;
 * `isAutomated` is never set from the API. A real connector may write
 * records with isAutomated=true only once that integration is built and tested.
 */
export function recordDiscovery(actor: Actor, requestId: string, input: DiscoveryInput) {
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const wf = await loadWorkflow(tx, actor, requestId);
    assertOpen(wf);
    let task = null;
    if (input.taskId) {
      task = await tx.dsrTask.findFirst({ where: { id: input.taskId, organizationId: actor.organizationId, requestId } });
      if (!task) throw Errors.notFound('Task');
    }
    const allowed = actor.permissions.has(DsrPermissions.MANAGE) || (task?.assigneeId === actor.id && actor.permissions.has(DsrPermissions.READ));
    if (!allowed) throw Errors.forbidden();

    const rec = await tx.dsrDiscoveryRecord.create({
      data: { ...input, organizationId: actor.organizationId, requestId, searchedById: actor.id, isAutomated: false },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      requestId,
      actorId: actor.id,
      action: 'dsr.discovery.recorded',
      entityType: 'DsrDiscoveryRecord',
      entityId: rec.id,
      metadata: { systemName: rec.systemName, result: rec.result, recordCountEstimate: rec.recordCountEstimate, taskId: rec.taskId },
    });
    return rec;
  });
}

export function listDiscovery(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    await loadWorkflow(tx, actor, requestId);
    return tx.dsrDiscoveryRecord.findMany({ where: { organizationId: actor.organizationId, requestId }, orderBy: { searchedAt: 'desc' } });
  });
}
