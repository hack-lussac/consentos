import { escalationLevelFor } from '../domain/sla.js';
import { recordAudit } from '../infra/audit.js';
import { getIntegration } from '../infra/integration.js';
import { withTenant } from '../infra/tenant.js';
import { evaluate, updateWorkflow } from '../services/context.js';

/**
 * Periodic job (e.g. every 15 min via your existing scheduler / cron).
 * - refreshes SLA status, flags overdue requests
 * - records escalations when the level increases
 * - dispatches due staff reminders
 * Runs per organization inside that tenant's RLS context.
 * Reminders go to STAFF only; no subject is contacted by this job.
 */
export async function runSlaSweep(now = new Date()) {
  const integ = getIntegration();
  const orgIds = await integ.listActiveOrganizationIds();
  const summary = { organizations: 0, evaluated: 0, escalated: 0, remindersSent: 0, errors: 0 };

  for (const organizationId of orgIds) {
    try {
      await withTenant(organizationId, async (tx) => {
        summary.organizations++;
        const open = await tx.dsrWorkflow.findMany({
          where: { organizationId, completedAt: null, stage: { notIn: ['CLOSED'] } },
          include: { slaPolicy: true },
        });
        for (const wf of open) {
          summary.evaluated++;
          const ev = evaluate(wf, now);
          const level = escalationLevelFor(ev);
          const data: Parameters<typeof updateWorkflow>[2] = {};
          if (ev.status !== wf.slaStatus) data.slaStatus = ev.status;
          if (level > wf.escalationLevel) {
            data.escalationLevel = level;
            await tx.dsrEscalation.create({
              data: {
                organizationId, requestId: wf.requestId, level, triggeredBy: 'SYSTEM',
                reason: level === 1 ? 'SLA at risk' : level === 2 ? 'SLA overdue' : 'SLA overdue by more than 7 days',
              },
            });
            await recordAudit(tx, {
              organizationId, requestId: wf.requestId, actorType: 'SYSTEM',
              action: 'dsr.sla.escalated', entityType: 'DsrWorkflow', entityId: wf.id,
              metadata: { level, slaStatus: ev.status },
            });
            summary.escalated++;
            const assignees = await tx.dsrTask.findMany({
              where: { organizationId, requestId: wf.requestId, assigneeId: { not: null }, status: { in: ['OPEN', 'IN_PROGRESS', 'BLOCKED'] } },
              select: { assigneeId: true },
            });
            await integ.staffNotifier.notify({
              organizationId, requestId: wf.requestId, event: `dsr.sla.escalation_level_${level}`,
              userIds: [...new Set(assignees.map((a) => a.assigneeId!))],
            });
          }
          if (Object.keys(data).length) await updateWorkflow(tx, wf, data);
        }

        const due = await tx.dsrReminder.findMany({
          where: { organizationId, status: 'SCHEDULED', scheduledFor: { lte: now } },
          take: 500,
        });
        for (const r of due) {
          const claimed = await tx.dsrReminder.updateMany({ where: { id: r.id, status: 'SCHEDULED' }, data: { status: 'SENT', sentAt: now } });
          if (claimed.count !== 1) continue;
          const assignees = await tx.dsrTask.findMany({
            where: { organizationId, requestId: r.requestId, assigneeId: { not: null }, status: { in: ['OPEN', 'IN_PROGRESS', 'BLOCKED'] } },
            select: { assigneeId: true },
          });
          await integ.staffNotifier.notify({
            organizationId, requestId: r.requestId, event: `dsr.reminder.${r.kind.toLowerCase()}`,
            userIds: [...new Set(assignees.map((a) => a.assigneeId!))],
          });
          summary.remindersSent++;
        }
      });
    } catch {
      summary.errors++; // log org id + error code only via your logger; never request contents
    }
  }
  return summary;
}
