import { DsrPermissions } from '../domain/permissions.js';
import { Actor, DsrRequestType, Errors } from '../domain/types.js';
import { recordAudit } from '../infra/audit.js';
import type { Tx } from '../infra/integration.js';
import { withTenant } from '../infra/tenant.js';
import { requirePermission } from './context.js';

export interface SlaPolicyInput {
  requestType: DsrRequestType;
  jurisdiction?: string;
  name: string;
  responseDays: number;
  dayType: 'CALENDAR' | 'BUSINESS';
  atRiskThresholdPct: number;
  allowClockPause: boolean;
  maxExtensions: number;
  maxExtensionDays: number;
  reminderOffsetDays: number[];
  holidays: string[];
  requireSeparationOfDuties: boolean;
}

export function listPolicies(actor: Actor) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, (tx) =>
    tx.dsrSlaPolicy.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ requestType: 'asc' }, { jurisdiction: 'asc' }],
    }),
  );
}

export function upsertPolicy(actor: Actor, input: SlaPolicyInput) {
  requirePermission(actor, DsrPermissions.SLA_POLICY_MANAGE);
  const jurisdiction = input.jurisdiction?.trim() || 'DEFAULT';
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const existing = await tx.dsrSlaPolicy.findFirst({
      where: { organizationId: actor.organizationId, requestType: input.requestType, jurisdiction },
    });
    const data = { ...input, jurisdiction, isActive: true };
    const policy = existing
      ? await tx.dsrSlaPolicy.update({ where: { id: existing.id }, data })
      : await tx.dsrSlaPolicy.create({
          data: { ...data, organizationId: actor.organizationId, createdById: actor.id },
        });
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: existing ? 'dsr.sla_policy.updated' : 'dsr.sla_policy.created',
      entityType: 'DsrSlaPolicy',
      entityId: policy.id,
      metadata: {
        requestType: input.requestType,
        jurisdiction,
        responseDays: input.responseDays,
        dayType: input.dayType,
        maxExtensions: input.maxExtensions,
        maxExtensionDays: input.maxExtensionDays,
      },
    });
    return policy;
  });
}

export function deactivatePolicy(actor: Actor, policyId: string) {
  requirePermission(actor, DsrPermissions.SLA_POLICY_MANAGE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const p = await tx.dsrSlaPolicy.findFirst({ where: { id: policyId, organizationId: actor.organizationId } });
    if (!p) throw Errors.notFound('SLA policy');
    // Existing workflows keep their policy; only new requests are affected.
    const updated = await tx.dsrSlaPolicy.update({ where: { id: p.id }, data: { isActive: false } });
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'dsr.sla_policy.deactivated',
      entityType: 'DsrSlaPolicy',
      entityId: p.id,
    });
    return updated;
  });
}

/** Jurisdiction-specific policy first, then the org's DEFAULT for that type. */
export async function resolvePolicy(tx: Tx, organizationId: string, requestType: string, jurisdiction?: string | null) {
  const candidates = await tx.dsrSlaPolicy.findMany({
    where: {
      organizationId,
      requestType,
      isActive: true,
      jurisdiction: { in: [jurisdiction?.trim() || 'DEFAULT', 'DEFAULT'] },
    },
  });
  const policy =
    candidates.find((c) => c.jurisdiction === (jurisdiction?.trim() || 'DEFAULT')) ??
    candidates.find((c) => c.jurisdiction === 'DEFAULT');
  if (!policy)
    throw Errors.validation(
      `No active SLA policy configured for ${requestType}. An administrator must configure one before the workflow can start.`,
    );
  return policy;
}
