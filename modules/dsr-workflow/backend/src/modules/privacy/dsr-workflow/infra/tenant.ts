import { withTenant as consentOsWithTenant } from '../../../../../../../../apps/api/src/database/index.js';
import type { TenantTx } from '../../../../../../../../apps/api/src/database/index.js';
import { Errors } from '../domain/types.js';
import { getIntegration } from './integration.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

/**
 * DSR tenant transactions MUST use ConsentOS's canonical context variables:
 * app.current_org_id and app.current_user_id. Staff actions supply a user id;
 * system/subject jobs explicitly use null and are not exposed through staff routes.
 */
export function withTenant<T>(organizationId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
export function withTenant<T>(organizationId: string, userId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
export function withTenant<T>(
  organizationId: string,
  userIdOrFn: string | ((tx: TenantTx) => Promise<T>),
  maybeFn?: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  const userId = typeof userIdOrFn === 'string' ? userIdOrFn : null;
  const fn = typeof userIdOrFn === 'function' ? userIdOrFn : maybeFn;
  if (!fn) throw new Error('Tenant transaction callback is required');
  if (!isUuid(organizationId)) throw Errors.forbidden('Invalid organization context');
  if (userId !== null && !isUuid(userId)) throw Errors.forbidden('Invalid user context');
  const { prisma } = getIntegration();
  return consentOsWithTenant(prisma, { organizationId, userId }, fn, { timeoutMs: 20_000 });
}
