import { escalationLevelFor } from '../domain/sla.js';
import { DomainError } from '../domain/types.js';
import { recordAudit } from '../infra/audit.js';
import { getIntegration } from '../infra/integration.js';
import { notifyStaffAfterCommit } from '../infra/notify.js';
import { withTenant } from '../infra/tenant.js';
import { evaluate, updateWorkflow } from '../services/context.js';

export interface SlaSweepSummary {
  organizations: number;
  skippedLocked: number;
  evaluated: number;
  statusChanged: number;
  escalated: number;
  remindersSent: number;
  conflicts: number;
  errors: number;
}

const ESCALATION_REASON: Record<number, string> = {
  1: 'SLA at risk',
  2: 'SLA overdue',
  3: 'SLA overdue by more than 7 days',
};

/**
 * Periodic SLA job (worker:dsr-sla, default every 15 minutes).
 *  - Organizations come from the reviewed SECURITY DEFINER function dsr_sweep_organization_ids();
 *    each is then processed in its own tenant transaction under the normal app-role RLS policies.
 *  - A transaction-scoped advisory lock per organization makes concurrent workers safe: a second
 *    worker skips an organization that is already being swept (idempotent; no double escalation).
 *  - A workflow changed concurrently by staff (optimistic-version conflict) is skipped and picked up
 *    on the next run instead of rolling back the whole organization.
 *  - Notifications go to STAFF only and are sent after commit. No data subject is contacted here.
 */
export async function runSlaSweep(now = new Date()): Promise<SlaSweepSummary> {
  const integ = getIntegration();
  const orgIds = await integ.listActiveOrganizationIds(now);
  const summary: SlaSweepSummary = {
    organizations: 0, skippedLocked: 0, evaluated: 0, statusChanged: 0, escalated: 0, remindersSent: 0, conflicts: 0, errors: 0,
  };

  for (const organizationId of orgIds) {
    try {
      await withTenant(organizationId, async (tx) => {
        const [lock] = await tx.$queryRaw<Array<{ ok: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext(${'dsr-sla-sweep:' + organizationId})) AS ok`;
        if (!lock?.ok) {
          summary.skippedLocked++;
          return;
        }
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
          const escalate = level > wf.escalationLevel;
          if (escalate) data.escalationLevel = level;
          if (!Object.keys(data).length) continue;
          try {
            await updateWorkflow(tx, wf, data); // version-guarded: the claim that makes escalation idempotent
          } catch (err) {
            if (err instanceof DomainError && err.code === 'CONFLICT') {
              summary.conflicts++;
              continue;
            }
            throw err;
          }
          if (data.slaStatus) summary.statusChanged++;
          if (!escalate) continue;
          const recipients = await integ.listRequestStakeholders(tx, organizationId, wf.requestId);
          await tx.dsrEscalation.create({
            data: {
              organizationId, requestId: wf.requestId, level, triggeredBy: 'SYSTEM',
              reason: ESCALATION_REASON[level] ?? 'SLA escalation', escalatedToId: recipients[0] ?? null,
            },
          });
          await recordAudit(tx, {
            organizationId, requestId: wf.requestId, actorType: 'SYSTEM',
            action: 'dsr.sla.escalated', entityType: 'DsrWorkflow', entityId: wf.id,
            metadata: { level, slaStatus: ev.status, recipients: recipients.length },
          });
          notifyStaffAfterCommit(tx, { organizationId, requestId: wf.requestId, event: `dsr.sla.escalation_level_${level}`, userIds: recipients });
          summary.escalated++;
        }

        const due = await tx.dsrReminder.findMany({
          where: { organizationId, status: 'SCHEDULED', scheduledFor: { lte: now } },
          orderBy: { scheduledFor: 'asc' },
          take: 500,
        });
        for (const r of due) {
          const claimed = await tx.dsrReminder.updateMany({
            where: { id: r.id, organizationId, status: 'SCHEDULED' },
            data: { status: 'SENT', sentAt: now },
          });
          if (claimed.count !== 1) continue;
          const recipients = await integ.listRequestStakeholders(tx, organizationId, r.requestId);
          await recordAudit(tx, {
            organizationId, requestId: r.requestId, actorType: 'SYSTEM',
            action: 'dsr.reminder.sent', entityType: 'DsrReminder', entityId: r.id,
            metadata: { kind: r.kind, recipients: recipients.length },
          });
          notifyStaffAfterCommit(tx, { organizationId, requestId: r.requestId, event: `dsr.reminder.${r.kind.toLowerCase()}`, userIds: recipients });
          summary.remindersSent++;
        }
      });
    } catch (err) {
      summary.errors++;
      integ.reportError?.(err, { organizationId, phase: 'sla_sweep' });
    }
  }
  return summary;
}
