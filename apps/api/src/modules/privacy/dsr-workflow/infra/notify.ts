import type { Actor } from '../domain/types.js';
import { recordAudit } from './audit.js';
import { getIntegration, type Tx } from './integration.js';
import { afterCommit, withTenant } from './tenant.js';

/** Staff notification scheduled for after commit. Never blocks or fails the business action. */
export function notifyStaffAfterCommit(
  tx: Tx,
  params: { organizationId: string; userIds: Array<string | null | undefined>; event: string; requestId: string },
) {
  const userIds = [...new Set(params.userIds.filter((u): u is string => !!u))];
  if (!userIds.length) return;
  afterCommit(tx, () => getIntegration().staffNotifier.notify({ ...params, userIds }));
}

/**
 * Queues a subject-visible message for delivery after commit and records the delivery result in a
 * second, short transaction. A rolled-back business action never sends anything.
 */
export function deliverSubjectMessageAfterCommit(
  tx: Tx,
  actor: Actor | null,
  m: { id: string; organizationId: string; requestId: string; kind: string; body: string },
) {
  afterCommit(tx, async () => {
    const integ = getIntegration();
    let result: 'SENT' | 'FAILED' | 'NOT_CONFIGURED';
    try {
      result = await integ.subjectNotifier.send({ organizationId: m.organizationId, requestId: m.requestId, kind: m.kind, body: m.body });
    } catch (err) {
      integ.reportError?.(err, { organizationId: m.organizationId, phase: 'subject_delivery' });
      result = 'FAILED';
    }
    await withTenant(m.organizationId, actor?.id ?? null, async (t) => {
      await t.dsrMessage.updateMany({
        where: { id: m.id, organizationId: m.organizationId },
        data: { deliveryStatus: result, deliveredAt: result === 'SENT' ? new Date() : null },
      });
      await recordAudit(t, {
        organizationId: m.organizationId, requestId: m.requestId, actorId: actor?.id ?? null,
        actorType: actor ? 'USER' : 'SYSTEM', action: 'dsr.message.delivery_result',
        entityType: 'DsrMessage', entityId: m.id, metadata: { kind: m.kind, deliveryStatus: result },
      });
    });
  });
}
