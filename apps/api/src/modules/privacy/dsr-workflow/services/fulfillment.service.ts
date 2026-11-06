import type { Prisma } from '../../../../database/index.js';
import {
  assertFulfillmentTransition,
  assertReadyForReview,
  assertReviewerIndependent,
  ChecklistItem,
  ErasureException,
  PROTECTED_ITEMS,
  validateException,
} from '../domain/fulfillment.js';
import { DsrPermissions } from '../domain/permissions.js';
import { Actor, Errors, FulfillmentStatus } from '../domain/types.js';
import { recordAudit } from '../infra/audit.js';
import type { Tx } from '../infra/integration.js';
import { withTenant } from '../infra/tenant.js';
import { assertOpen, loadWorkflow, requirePermission } from './context.js';

const asItems = (j: Prisma.JsonValue) => j as unknown as ChecklistItem[];
const asJson = (v: unknown) => v as Prisma.InputJsonValue;

async function load(tx: Tx, actor: Actor, requestId: string) {
  const wf = await loadWorkflow(tx, actor, requestId);
  const f = await tx.dsrFulfillment.findFirst({ where: { organizationId: actor.organizationId, requestId } });
  if (!f) throw Errors.notFound('Fulfillment');
  return { wf, f };
}

const EDITABLE_STAGES = new Set(['DISCOVERY', 'FULFILLMENT']);

export function getFulfillment(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => (await load(tx, actor, requestId)).f);
}

/** Moves NOT_STARTED → IN_PROGRESS on first edit and marks the preparer. */
async function ensureStarted(tx: Tx, actor: Actor, f: { id: string; status: string; preparedById: string | null }) {
  if (f.status === 'NOT_STARTED') {
    await tx.dsrFulfillment.update({ where: { id: f.id }, data: { status: 'IN_PROGRESS', preparedById: f.preparedById ?? actor.id } });
  } else if (!f.preparedById) {
    await tx.dsrFulfillment.update({ where: { id: f.id }, data: { preparedById: actor.id } });
  }
}

export function updateChecklistItem(actor: Actor, requestId: string, key: string, input: { done: boolean; note?: string | null }) {
  requirePermission(actor, DsrPermissions.MANAGE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const { wf, f } = await load(tx, actor, requestId);
    assertOpen(wf);
    if (!EDITABLE_STAGES.has(wf.stage)) throw Errors.conflict(`Checklist cannot be edited during ${wf.stage}`);
    if (!['NOT_STARTED', 'IN_PROGRESS', 'EXCEPTION'].includes(f.status)) throw Errors.conflict(`Fulfillment is ${f.status}`);
    if (PROTECTED_ITEMS.has(key)) throw Errors.validation(`"${key}" is completed by its dedicated action`);
    const items = asItems(f.checklist);
    const item = items.find((i) => i.key === key);
    if (!item) throw Errors.notFound('Checklist item');
    item.done = input.done;
    item.doneById = input.done ? actor.id : null;
    item.doneAt = input.done ? new Date().toISOString() : null;
    if (input.note !== undefined) item.note = input.note?.trim() || null;
    await ensureStarted(tx, actor, f);
    const updated = await tx.dsrFulfillment.update({ where: { id: f.id }, data: { checklist: asJson(items) } });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId, actorId: actor.id,
      action: 'dsr.fulfillment.checklist_updated', entityType: 'DsrFulfillment', entityId: f.id,
      metadata: { itemKey: key, done: input.done },
    });
    return updated;
  });
}

export function submitForReview(actor: Actor, requestId: string, completionNotes: string) {
  requirePermission(actor, DsrPermissions.MANAGE);
  if (completionNotes.trim().length < 10) throw Errors.validation('Completion notes are required');
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const { wf, f } = await load(tx, actor, requestId);
    assertOpen(wf);
    if (wf.stage !== 'FULFILLMENT') throw Errors.conflict('Request must be in FULFILLMENT');
    const from = f.status as FulfillmentStatus;
    const effectiveFrom = from === 'NOT_STARTED' ? 'IN_PROGRESS' : from;
    assertFulfillmentTransition(effectiveFrom as FulfillmentStatus, 'PENDING_REVIEW');
    assertReadyForReview(asItems(f.checklist));
    const updated = await tx.dsrFulfillment.update({
      where: { id: f.id },
      data: { status: 'PENDING_REVIEW', completionNotes: completionNotes.trim(), submittedForReviewAt: new Date(), preparedById: f.preparedById ?? actor.id },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId, actorId: actor.id,
      action: 'dsr.fulfillment.submitted_for_review', entityType: 'DsrFulfillment', entityId: f.id,
    });
    return updated;
  });
}

export function reviewFulfillment(actor: Actor, requestId: string, input: { verified: boolean; note: string }) {
  requirePermission(actor, DsrPermissions.REVIEW);
  if (input.note.trim().length < 5) throw Errors.validation('A review note is required');
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const { wf, f } = await load(tx, actor, requestId);
    assertOpen(wf);
    assertReviewerIndependent(actor.id, f.preparedById, wf.separationOfDutiesRequired);
    const to: FulfillmentStatus = input.verified ? 'VERIFIED' : 'IN_PROGRESS';
    assertFulfillmentTransition(f.status as FulfillmentStatus, to);
    const updated = await tx.dsrFulfillment.update({
      where: { id: f.id },
      data: input.verified
        ? { status: 'VERIFIED', verifiedById: actor.id, verifiedAt: new Date(), verificationNote: input.note.trim() }
        : { status: 'IN_PROGRESS', verifiedById: null, verifiedAt: null, verificationNote: input.note.trim() },
    });
    // Reviewer feedback is internal only.
    await tx.dsrMessage.create({
      data: {
        organizationId: actor.organizationId, requestId, visibility: 'INTERNAL', direction: 'INTERNAL',
        kind: 'REVIEWER_NOTE', body: input.note.trim(), authorId: actor.id, authorType: 'USER',
      },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId, actorId: actor.id,
      action: input.verified ? 'dsr.fulfillment.verified' : 'dsr.fulfillment.returned', entityType: 'DsrFulfillment', entityId: f.id,
    });
    return updated;
  });
}

/** Records a per-system exception (e.g. legal retention for erasure). */
export function addException(actor: Actor, requestId: string, input: Partial<ErasureException>) {
  requirePermission(actor, DsrPermissions.MANAGE);
  const exc = validateException(input);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const { wf, f } = await load(tx, actor, requestId);
    assertOpen(wf);
    if (!EDITABLE_STAGES.has(wf.stage)) throw Errors.conflict(`Exceptions cannot be added during ${wf.stage}`);
    const list = [...((f.exceptions as unknown as ErasureException[]) ?? []), { ...exc, recordedById: actor.id, recordedAt: new Date().toISOString() }];
    await ensureStarted(tx, actor, f);
    const updated = await tx.dsrFulfillment.update({ where: { id: f.id }, data: { exceptions: asJson(list) } });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId, actorId: actor.id,
      action: 'dsr.fulfillment.exception_recorded', entityType: 'DsrFulfillment', entityId: f.id,
      metadata: { systemName: exc.systemName, legalBasisProvided: true },
    });
    return updated;
  });
}

/** Whole-request exception: fulfillment cannot proceed (e.g. legal hold). */
export function markWholeRequestException(actor: Actor, requestId: string, input: { legalBasis: string; details: string }) {
  requirePermission(actor, DsrPermissions.MANAGE);
  if (input.legalBasis.trim().length < 5 || input.details.trim().length < 20)
    throw Errors.validation('Legal basis and a detailed explanation are required');
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const { wf, f } = await load(tx, actor, requestId);
    assertOpen(wf);
    assertFulfillmentTransition(f.status as FulfillmentStatus, 'EXCEPTION');
    const updated = await tx.dsrFulfillment.update({
      where: { id: f.id },
      data: { status: 'EXCEPTION', exceptionLegalBasis: input.legalBasis.trim(), exceptionDetails: input.details.trim(), preparedById: f.preparedById ?? actor.id },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId, actorId: actor.id,
      action: 'dsr.fulfillment.marked_exception', entityType: 'DsrFulfillment', entityId: f.id,
    });
    return updated;
  });
}

/**
 * Human confirmation that deletion was executed in the listed systems.
 * Requires an APPROVED ERASURE_EXECUTION approval. ConsentOS does not delete
 * data in external systems itself; this records the attestation.
 */
export function confirmDeletion(actor: Actor, requestId: string, input: { systems: string[]; evidenceIds: string[]; note: string }) {
  requirePermission(actor, DsrPermissions.ERASURE_CONFIRM);
  if (!input.systems.length) throw Errors.validation('List the systems where deletion was executed');
  if (input.note.trim().length < 10) throw Errors.validation('A confirmation note is required');
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const { wf, f } = await load(tx, actor, requestId);
    assertOpen(wf);
    if (f.requestType !== 'ERASURE') throw Errors.validation('Deletion confirmation applies only to ERASURE requests');
    if (f.deletionConfirmedAt) throw Errors.conflict('Deletion has already been confirmed');
    const approved = await tx.dsrApproval.findFirst({
      where: { organizationId: actor.organizationId, requestId, stage: 'ERASURE_EXECUTION', status: 'APPROVED' },
    });
    if (!approved) throw Errors.forbidden('Erasure execution has not been approved');

    if (input.evidenceIds.length) {
      const ev = await tx.dsrEvidence.count({
        where: { id: { in: input.evidenceIds }, organizationId: actor.organizationId, requestId, category: 'DELETION', deletedAt: null },
      });
      if (ev !== new Set(input.evidenceIds).size) throw Errors.validation('Every evidence id must be DELETION evidence on this request');
    }

    const items = asItems(f.checklist);
    const now = new Date().toISOString();
    for (const i of items)
      if (i.key === 'deletion_confirmed' || i.key === 'deletion_executed') Object.assign(i, { done: true, doneById: actor.id, doneAt: now });

    const updated = await tx.dsrFulfillment.update({
      where: { id: f.id },
      data: { checklist: asJson(items), deletionConfirmedById: actor.id, deletionConfirmedAt: new Date() },
    });
    await tx.dsrMessage.create({
      data: {
        organizationId: actor.organizationId, requestId, visibility: 'INTERNAL', direction: 'INTERNAL', kind: 'COMMENT',
        body: `Deletion confirmed in: ${input.systems.join(', ')}. ${input.note.trim()}`, authorId: actor.id, authorType: 'USER',
      },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId, actorId: actor.id,
      action: 'dsr.erasure.deletion_confirmed', entityType: 'DsrFulfillment', entityId: f.id,
      metadata: { systems: input.systems, evidenceIds: input.evidenceIds, approvalId: approved.id },
    });
    return updated;
  });
}

/** Called by evidence service when a subject deliverable is uploaded. */
export async function markExportPrepared(tx: Tx, actor: Actor, requestId: string) {
  const f = await tx.dsrFulfillment.findFirst({ where: { organizationId: actor.organizationId, requestId } });
  if (!f) return;
  const items = asItems(f.checklist);
  const item = items.find((i) => i.key === 'export_prepared');
  if (!item || item.done) return;
  Object.assign(item, { done: true, doneById: actor.id, doneAt: new Date().toISOString() });
  await ensureStarted(tx, actor, f);
  await tx.dsrFulfillment.update({ where: { id: f.id }, data: { checklist: asJson(items) } });
}
