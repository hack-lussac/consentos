import type { Prisma } from '../../../../database/index.js';
import { computeAuditHash } from '../domain/auditChain.js';
import type { ActorType } from '../domain/types.js';
import { sanitizeMetadata } from '../domain/visibility.js';
import type { Tx } from './integration.js';

export interface AuditInput {
  organizationId: string;
  requestId?: string | null;
  actorId?: string | null;
  actorType?: ActorType;
  action: string; // e.g. "dsr.approval.decided"
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Appends an immutable, hash-chained audit event in the caller's transaction,
 * so the audit record commits or rolls back together with the change itself.
 */
export async function recordAudit(tx: Tx, input: AuditInput) {
  // Serialise chain appends per organization.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'dsr-audit:' + input.organizationId}))`;

  const last = await tx.dsrAuditEvent.findFirst({
    where: { organizationId: input.organizationId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { hash: true, createdAt: true },
  });

  // Monotonic per organization: the chain is verified in (createdAt, id) order, so a clock that
  // stalls (same millisecond) or steps backwards (NTP, multiple nodes) must never reorder events.
  // The advisory lock above serialises appends, so last.createdAt is authoritative.
  const now = Date.now();
  const createdAt = new Date(last && last.createdAt.getTime() >= now ? last.createdAt.getTime() + 1 : now);
  const metadata = (sanitizeMetadata(input.metadata ?? {}) ?? {}) as Record<string, unknown>;
  const payload = {
    organizationId: input.organizationId,
    requestId: input.requestId ?? null,
    actorId: input.actorId ?? null,
    actorType: input.actorType ?? 'USER',
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    metadata,
    createdAt: createdAt.toISOString(),
  };
  const prevHash = last?.hash ?? null;

  return tx.dsrAuditEvent.create({
    data: {
      ...payload,
      metadata: metadata as Prisma.InputJsonValue,
      createdAt,
      prevHash,
      hash: computeAuditHash(prevHash, payload),
    },
  });
}
