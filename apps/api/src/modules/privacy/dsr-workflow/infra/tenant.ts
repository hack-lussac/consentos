import { withTenant as consentOsWithTenant } from '../../../../database/index.js';
import type { TenantTx } from '../../../../database/index.js';
import { Errors } from '../domain/types.js';
import { getIntegration } from './integration.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

type AfterCommit = () => Promise<void>;
const pending = new WeakMap<TenantTx, AfterCommit[]>();

/**
 * Schedules side effects (email, notifications) to run only after the surrounding tenant
 * transaction COMMITS. External I/O never runs inside a database transaction, and a rolled-back
 * transaction never produces a message. Hooks are best-effort: failures are reported via the
 * integration's error reporter and recorded by the hook itself (e.g. delivery_status = FAILED).
 */
export function afterCommit(tx: TenantTx, fn: AfterCommit): void {
  const queue = pending.get(tx);
  if (!queue) throw new Error('afterCommit() must be called inside a DSR withTenant transaction');
  queue.push(fn);
}

/**
 * DSR tenant transactions MUST use ConsentOS's canonical context variables:
 * app.current_org_id and app.current_user_id. Staff actions supply a user id;
 * system/subject flows explicitly use null and are not exposed through staff routes.
 */
export function withTenant<T>(organizationId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
export function withTenant<T>(organizationId: string, userId: string | null, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
export async function withTenant<T>(
  organizationId: string,
  userIdOrFn: string | null | ((tx: TenantTx) => Promise<T>),
  maybeFn?: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  const userId = typeof userIdOrFn === 'string' ? userIdOrFn : null;
  const fn = typeof userIdOrFn === 'function' ? userIdOrFn : maybeFn;
  if (!fn) throw new Error('Tenant transaction callback is required');
  if (!isUuid(organizationId)) throw Errors.forbidden('Invalid organization context');
  if (userId !== null && !isUuid(userId)) throw Errors.forbidden('Invalid user context');
  const integ = getIntegration();
  const queue: AfterCommit[] = [];
  const result = await consentOsWithTenant(
    integ.prisma,
    { organizationId, userId },
    async (tx) => {
      pending.set(tx, queue);
      return fn(tx);
    },
    { timeoutMs: 20_000 },
  );
  for (const hook of queue) {
    try {
      await hook();
    } catch (err) {
      integ.reportError?.(err, { organizationId, phase: 'afterCommit' });
    }
  }
  return result;
}
