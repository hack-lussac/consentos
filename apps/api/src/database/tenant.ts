import { z } from "zod";
import type { Db, TenantTx } from "./client.js";

const uuid = z.string().uuid();

export interface TenantContext {
  /** Organization the request is scoped to. Must already be authorised for the user (orgContext middleware). */
  organizationId: string;
  /** Authenticated user, or null for system jobs acting on behalf of a tenant. */
  userId: string | null;
}

export interface TxOptions {
  timeoutMs?: number;
  isolationLevel?: "ReadCommitted" | "RepeatableRead" | "Serializable";
}

export class TenantContextError extends Error {}

async function setContext(tx: TenantTx, orgId: string | null, userId: string | null): Promise<void> {
  // set_config(..., true) is transaction-local: it cannot leak to the next user of a pooled connection
  // (verified in docs/adr/spikes/0001 and tests/integration/tenant-isolation.test.ts).
  await tx.$queryRaw`SELECT set_config('app.current_org_id', ${orgId ?? ""}, true), set_config('app.current_user_id', ${userId ?? ""}, true)`;
}

/**
 * Run `fn` inside a transaction scoped to one tenant. ALL tenant data access goes through here;
 * repositories should still filter by organizationId explicitly (defence in depth).
 */
export async function withTenant<T>(
  db: Db,
  ctx: TenantContext,
  fn: (tx: TenantTx) => Promise<T>,
  opts: TxOptions = {},
): Promise<T> {
  if (!uuid.safeParse(ctx.organizationId).success) throw new TenantContextError("organizationId must be a UUID");
  if (ctx.userId !== null && !uuid.safeParse(ctx.userId).success)
    throw new TenantContextError("userId must be a UUID or null");
  return db.$transaction(
    async (tx) => {
      await setContext(tx, ctx.organizationId, ctx.userId);
      return fn(tx);
    },
    { timeout: opts.timeoutMs ?? 10_000, ...(opts.isolationLevel ? { isolationLevel: opts.isolationLevel } : {}) },
  );
}

/**
 * User-scoped (no tenant) transaction: lets a user list their own memberships/organizations
 * across tenants and create a new organization. Tenant tables remain invisible except via
 * the explicit membership-based policies.
 */
export async function withUser<T>(
  db: Db,
  userId: string,
  fn: (tx: TenantTx) => Promise<T>,
  opts: TxOptions = {},
): Promise<T> {
  if (!uuid.safeParse(userId).success) throw new TenantContextError("userId must be a UUID");
  return db.$transaction(
    async (tx) => {
      await setContext(tx, null, userId);
      return fn(tx);
    },
    { timeout: opts.timeoutMs ?? 10_000 },
  );
}
