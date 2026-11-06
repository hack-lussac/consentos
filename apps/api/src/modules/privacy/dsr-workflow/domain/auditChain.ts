import { createHash } from 'node:crypto';

export interface AuditPayload {
  organizationId: string;
  requestId: string | null;
  actorId: string | null;
  actorType: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: unknown;
  createdAt: string; // ISO
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
}

export function computeAuditHash(prevHash: string | null, payload: AuditPayload): string {
  return createHash('sha256')
    .update(prevHash ?? 'GENESIS')
    .update('|')
    .update(canonical(payload))
    .digest('hex');
}

export interface StoredAuditEvent extends AuditPayload {
  id: string;
  prevHash: string | null;
  hash: string;
}

/** Verifies an organization's chain, ordered oldest → newest. */
export function verifyAuditChain(events: StoredAuditEvent[]): { valid: boolean; brokenAtId?: string } {
  let prev: string | null = null;
  for (const e of events) {
    const { id, hash, prevHash, ...payload } = e;
    if (prevHash !== prev) return { valid: false, brokenAtId: id };
    if (computeAuditHash(prev, payload) !== hash) return { valid: false, brokenAtId: id };
    prev = hash;
  }
  return { valid: true };
}
