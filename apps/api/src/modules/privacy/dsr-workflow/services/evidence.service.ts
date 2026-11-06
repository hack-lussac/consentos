import { createHash, randomBytes } from 'node:crypto';
import { validateEvidenceFile } from '../domain/evidencePolicy.js';
import { DsrPermissions } from '../domain/permissions.js';
import { Actor, Errors } from '../domain/types.js';
import { recordAudit } from '../infra/audit.js';
import { getIntegration } from '../infra/integration.js';
import { newStorageKey } from '../infra/storage.js';
import { isUuid, withTenant } from '../infra/tenant.js';
import { assertOpen, loadWorkflow, requirePermission } from './context.js';
import { markExportPrepared } from './fulfillment.service.js';
import { sendSystemSubjectNotice } from './communication.service.js';

type Category = 'APPROVAL' | 'FULFILLMENT' | 'EXPORT' | 'DELETION' | 'DISCOVERY' | 'COMMUNICATION' | 'OTHER';

const SAFE_SELECT = {
  id: true, requestId: true, category: true, fileName: true, mimeType: true, sizeBytes: true,
  sha256: true, description: true, isSubjectDeliverable: true, uploadedById: true, createdAt: true,
} as const; // storageKey is never returned to clients

export async function uploadEvidence(
  actor: Actor,
  requestId: string,
  input: { category: Category; fileName: string; mimeType: string; data: Buffer; description?: string | null; isSubjectDeliverable?: boolean },
) {
  requirePermission(actor, DsrPermissions.EVIDENCE_UPLOAD);
  const meta = validateEvidenceFile(input);
  if (input.isSubjectDeliverable && input.category !== 'EXPORT')
    throw Errors.validation('Only EXPORT evidence can be a subject deliverable');

  const storage = getIntegration().storage;
  const storageKey = newStorageKey(actor.organizationId, requestId);

  // Validate the request exists in this tenant BEFORE writing bytes.
  await withTenant(actor.organizationId, actor.id, async (tx) => assertOpen(await loadWorkflow(tx, actor, requestId)));
  await storage.put(storageKey, input.data);
  try {
    return await withTenant(actor.organizationId, actor.id, async (tx) => {
      const wf = await loadWorkflow(tx, actor, requestId);
      assertOpen(wf);
      const ev = await tx.dsrEvidence.create({
        data: {
          organizationId: actor.organizationId, requestId, category: input.category, storageKey,
          ...meta, description: input.description?.trim() || null,
          isSubjectDeliverable: !!input.isSubjectDeliverable, uploadedById: actor.id,
        },
        select: SAFE_SELECT,
      });
      if (ev.isSubjectDeliverable) await markExportPrepared(tx, actor, requestId);
      await recordAudit(tx, {
        organizationId: actor.organizationId, requestId, actorId: actor.id,
        action: 'dsr.evidence.uploaded', entityType: 'DsrEvidence', entityId: ev.id,
        metadata: { category: ev.category, mimeType: ev.mimeType, sizeBytes: ev.sizeBytes, sha256: ev.sha256, subjectDeliverable: ev.isSubjectDeliverable },
      });
      return ev;
    });
  } catch (e) {
    await storage.remove(storageKey).catch(() => undefined); // no orphaned bytes
    throw e;
  }
}

export function listEvidence(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.EVIDENCE_READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    await loadWorkflow(tx, actor, requestId);
    return tx.dsrEvidence.findMany({
      where: { organizationId: actor.organizationId, requestId, deletedAt: null },
      select: SAFE_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  });
}

/** Staff download. Every access is audited. */
export async function downloadEvidence(actor: Actor, evidenceId: string) {
  requirePermission(actor, DsrPermissions.EVIDENCE_READ);
  const ev = await withTenant(actor.organizationId, actor.id, async (tx) => {
    const e = await tx.dsrEvidence.findFirst({ where: { id: evidenceId, organizationId: actor.organizationId, deletedAt: null } });
    if (!e) throw Errors.notFound('Evidence');
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId: e.requestId, actorId: actor.id,
      action: 'dsr.evidence.downloaded', entityType: 'DsrEvidence', entityId: e.id, metadata: { category: e.category },
    });
    return e;
  });
  const data = await getIntegration().storage.get(ev.storageKey);
  if (createHash('sha256').update(data).digest('hex') !== ev.sha256) throw Errors.conflict('Evidence integrity check failed');
  return { fileName: ev.fileName, mimeType: ev.mimeType, data };
}

/** Soft-deletes metadata (bytes kept for audit until retention job purges). */
export function deleteEvidence(actor: Actor, evidenceId: string) {
  requirePermission(actor, DsrPermissions.EVIDENCE_DELETE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const e = await tx.dsrEvidence.findFirst({ where: { id: evidenceId, organizationId: actor.organizationId, deletedAt: null } });
    if (!e) throw Errors.notFound('Evidence');
    const wf = await loadWorkflow(tx, actor, e.requestId);
    if (['APPROVED', 'RESPONDED', 'CLOSED', 'REJECTED'].includes(wf.stage))
      throw Errors.conflict('Evidence cannot be removed after approval');
    await tx.dsrEvidence.update({ where: { id: e.id }, data: { deletedAt: new Date(), deletedById: actor.id } });
    await tx.dsrExportGrant.updateMany({ where: { evidenceId: e.id, organizationId: actor.organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId: e.requestId, actorId: actor.id,
      action: 'dsr.evidence.deleted', entityType: 'DsrEvidence', entityId: e.id,
    });
  });
}

// ---------------------------------------------------------------------------
// Export release to the data subject
// Token format: <organizationId>.<random> — the org prefix lets the redeem
// endpoint set tenant context; only sha256(token) is stored.
// ---------------------------------------------------------------------------
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

export function createExportGrant(actor: Actor, evidenceId: string, input: { ttlHours: number; maxDownloads: number; notifySubject?: boolean }) {
  requirePermission(actor, DsrPermissions.MANAGE);
  if (input.ttlHours < 1 || input.ttlHours > 24 * 14) throw Errors.validation('ttlHours must be between 1 and 336');
  if (input.maxDownloads < 1 || input.maxDownloads > 10) throw Errors.validation('maxDownloads must be between 1 and 10');
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const ev = await tx.dsrEvidence.findFirst({
      where: { id: evidenceId, organizationId: actor.organizationId, deletedAt: null, isSubjectDeliverable: true },
    });
    if (!ev) throw Errors.notFound('Subject deliverable');
    const wf = await loadWorkflow(tx, actor, ev.requestId);
    if (!['APPROVED', 'RESPONDED'].includes(wf.stage)) throw Errors.conflict('Final response must be approved before release');
    const released = await tx.dsrApproval.findFirst({
      where: { organizationId: actor.organizationId, requestId: ev.requestId, stage: 'EXPORT_RELEASE', status: 'APPROVED', subjectEntityId: ev.id },
    });
    if (!released) throw Errors.forbidden('Export release has not been approved for this file');

    const token = `${actor.organizationId}.${randomBytes(32).toString('base64url')}`;
    const grant = await tx.dsrExportGrant.create({
      data: {
        organizationId: actor.organizationId, requestId: ev.requestId, evidenceId: ev.id, tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + input.ttlHours * 3_600_000), maxDownloads: input.maxDownloads, createdById: actor.id,
      },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId: ev.requestId, actorId: actor.id,
      action: 'dsr.export.grant_created', entityType: 'DsrExportGrant', entityId: grant.id,
      metadata: { evidenceId: ev.id, expiresAt: grant.expiresAt.toISOString(), maxDownloads: grant.maxDownloads },
    });
    // The subject downloads through the authenticated portal; the email never contains the token.
    if (input.notifySubject !== false)
      await sendSystemSubjectNotice(tx, actor, actor.organizationId, ev.requestId, 'STATUS_UPDATE',
        `A file prepared in response to your request is ready. Sign in to your request portal to download it before ${grant.expiresAt.toISOString().slice(0, 10)}.`);
    // The raw token is returned ONCE (for an out-of-band channel if required) and never stored.
    return { grantId: grant.id, token, expiresAt: grant.expiresAt, maxDownloads: grant.maxDownloads };
  });
}

export function revokeExportGrant(actor: Actor, grantId: string) {
  requirePermission(actor, DsrPermissions.MANAGE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const g = await tx.dsrExportGrant.findFirst({ where: { id: grantId, organizationId: actor.organizationId } });
    if (!g) throw Errors.notFound('Export grant');
    const res = await tx.dsrExportGrant.updateMany({ where: { id: g.id, organizationId: actor.organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (res.count !== 1) throw Errors.conflict('Export grant is already revoked');
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId: g.requestId, actorId: actor.id,
      action: 'dsr.export.grant_revoked', entityType: 'DsrExportGrant', entityId: g.id,
    });
  });
}

export function listExportGrants(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.EVIDENCE_READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    await loadWorkflow(tx, actor, requestId);
    return tx.dsrExportGrant.findMany({
      where: { organizationId: actor.organizationId, requestId },
      select: { id: true, evidenceId: true, expiresAt: true, maxDownloads: true, downloadCount: true, revokedAt: true, createdAt: true, createdById: true },
      orderBy: { createdAt: 'desc' },
    });
  });
}

type GrantWhere = { tokenHash: string } | { id: string; requestId: string };

/** Single redemption path for token and portal-session downloads. Uniform 404 on every failure. */
async function redeem(orgId: string, where: GrantWhere, channel: 'TOKEN' | 'PORTAL') {
  const notFound = Errors.notFound('Download');
  const ev = await withTenant(orgId, async (tx) => {
    const g = await tx.dsrExportGrant.findFirst({ where: { ...where, organizationId: orgId }, include: { evidence: true } });
    if (!g || g.revokedAt || g.expiresAt < new Date() || g.evidence.deletedAt) throw notFound;
    // Atomic, race-free download counting: two concurrent requests cannot both take the last slot.
    const upd = await tx.dsrExportGrant.updateMany({
      where: { id: g.id, organizationId: orgId, downloadCount: { lt: g.maxDownloads }, revokedAt: null },
      data: { downloadCount: { increment: 1 } },
    });
    if (upd.count !== 1) throw notFound;
    await recordAudit(tx, {
      organizationId: orgId, requestId: g.requestId, actorType: 'DATA_SUBJECT',
      action: 'dsr.export.downloaded', entityType: 'DsrExportGrant', entityId: g.id,
      metadata: { evidenceId: g.evidenceId, downloadNumber: g.downloadCount + 1, channel },
    });
    return g.evidence;
  });
  const data = await getIntegration().storage.get(ev.storageKey);
  if (createHash('sha256').update(data).digest('hex') !== ev.sha256) throw Errors.conflict('Integrity check failed');
  return { fileName: ev.fileName, mimeType: ev.mimeType, data };
}

/** Portal download: the subject session already binds organization and request. */
export function redeemExportGrantForSubject(organizationId: string, requestId: string, grantId: string) {
  if (!isUuid(grantId)) throw Errors.notFound('Download');
  return redeem(organizationId, { id: grantId, requestId }, 'PORTAL');
}

/** Subject-side token download. Uniform 404 for every failure to avoid oracle leaks. */
export async function redeemExportGrant(token: string) {
  const [orgId, secret] = token.split('.');
  if (!isUuid(orgId) || !secret || secret.length < 40) throw Errors.notFound('Download');
  return redeem(orgId, { tokenHash: hashToken(token) }, 'TOKEN');
}
