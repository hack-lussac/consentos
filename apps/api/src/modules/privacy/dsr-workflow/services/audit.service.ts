import { verifyAuditChain } from '../domain/auditChain.js';
import { DsrPermissions } from '../domain/permissions.js';
import { Actor } from '../domain/types.js';
import { withTenant } from '../infra/tenant.js';
import { loadWorkflow, requirePermission } from './context.js';

export function listAuditForRequest(actor: Actor, requestId: string, opts: { limit?: number; cursor?: string } = {}) {
  requirePermission(actor, DsrPermissions.AUDIT_READ);
  const limit = Math.min(opts.limit ?? 100, 500);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    await loadWorkflow(tx, actor, requestId);
    const rows = await tx.dsrAuditEvent.findMany({
      where: { organizationId: actor.organizationId, requestId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    });
    return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null };
  });
}

/** Verifies the whole org chain (admin/compliance tool; O(n)). */
export function verifyOrganizationAuditChain(actor: Actor) {
  requirePermission(actor, DsrPermissions.AUDIT_READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const rows = await tx.dsrAuditEvent.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const result = verifyAuditChain(
      rows.map((r) => ({
        id: r.id, prevHash: r.prevHash, hash: r.hash, organizationId: r.organizationId, requestId: r.requestId,
        actorId: r.actorId, actorType: r.actorType, action: r.action, entityType: r.entityType, entityId: r.entityId,
        metadata: r.metadata, createdAt: r.createdAt.toISOString(),
      })),
    );
    return { ...result, eventsChecked: rows.length };
  });
}
