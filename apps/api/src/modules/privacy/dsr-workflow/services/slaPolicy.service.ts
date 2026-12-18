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
  let policy =
    candidates.find((c) => c.jurisdiction === (jurisdiction?.trim() || 'DEFAULT')) ??
    candidates.find((c) => c.jurisdiction === 'DEFAULT');
  if (!policy && (await seedDefaultPolicies(tx, organizationId))) {
    policy = await tx.dsrSlaPolicy.findFirst({ where: { organizationId, requestType, isActive: true, jurisdiction: 'DEFAULT' } }) ?? undefined;
  }
  if (!policy)
    throw Errors.validation(
      `No active SLA policy configured for ${requestType}. An administrator must configure one before the workflow can start.`,
    );
  return policy;
}

/**
 * A new organization has no deadlines configured, and without one a request workflow cannot start.
 * The first time one is needed, standard deadlines are added for every request type: 30 days to reply, one extension of up to 30 days
 * (60 for complaints, so the total stays inside 90 days), reminders at 7, 3 and 1 days, and a different person approves the outcome.
 * An administrator can change them any time under Request workflow > Deadlines.
 */
async function seedDefaultPolicies(tx: Tx, organizationId: string): Promise<boolean> {
  const rows = await tx.$executeRaw`
    INSERT INTO dsr_sla_policies (id, organization_id, request_type, jurisdiction, name, response_days, day_type, at_risk_threshold_pct, allow_clock_pause, max_extensions, max_extension_days, reminder_offset_days, holidays, require_separation_of_duties, is_active, created_by_id, created_at, updated_at)
    SELECT gen_random_uuid(), ${organizationId}::uuid, t.type, 'DEFAULT', 'Standard deadline (30 days)', 30, 'CALENDAR', 80, true, 1, CASE WHEN t.type = 'GRIEVANCE' THEN 60 ELSE 30 END, ARRAY[7, 3, 1], ARRAY[]::text[], true, true, m.user_id, now(), now()
    FROM unnest(ARRAY['ACCESS', 'DATA_PORTABILITY', 'RECTIFICATION', 'ERASURE', 'RESTRICTION', 'OBJECTION', 'GRIEVANCE', 'NOMINATION']) AS t(type)
    CROSS JOIN LATERAL (SELECT user_id FROM memberships WHERE organization_id = ${organizationId}::uuid AND status = 'active' ORDER BY created_at LIMIT 1) m
    ON CONFLICT (organization_id, request_type, jurisdiction) DO NOTHING`;
  return rows > 0;
}
