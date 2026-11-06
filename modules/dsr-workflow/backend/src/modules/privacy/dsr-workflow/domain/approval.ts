import { APPROVAL_STAGE_PERMISSION, DsrPermissions } from './permissions.js';
import { Actor, ApprovalStage, ApprovalStatus, Errors } from './types.js';

export const MIN_REJECTION_REASON_LENGTH = 10;

export interface ApprovalRecord {
  id: string;
  stage: ApprovalStage;
  status: ApprovalStatus;
  requestedById: string;
  assignedApproverId: string | null;
}

export interface SodContext {
  separationOfDutiesRequired: boolean;
  /** Users who prepared, verified or requested the work being approved. */
  conflictedUserIds: ReadonlyArray<string | null | undefined>;
}

export function requiredPermissionsFor(stage: ApprovalStage): string[] {
  const perms = new Set<string>([DsrPermissions.APPROVE, APPROVAL_STAGE_PERMISSION[stage]]);
  return [...perms];
}

export function hasAll(actor: Actor, perms: string[]) {
  return perms.every((p) => actor.permissions.has(p));
}

/** Throws unless `actor` may decide `approval`. */
export function assertCanDecide(approval: ApprovalRecord, actor: Actor, sod: SodContext): void {
  if (approval.status !== 'PENDING') throw Errors.conflict(`Approval is already ${approval.status}`);

  if (!hasAll(actor, requiredPermissionsFor(approval.stage)))
    throw Errors.forbidden('You do not have approval permission for this stage');

  if (approval.assignedApproverId && approval.assignedApproverId !== actor.id)
    throw Errors.forbidden('This approval is assigned to a different approver');

  if (sod.separationOfDutiesRequired) {
    if (approval.requestedById === actor.id)
      throw Errors.separationOfDuties('You cannot approve a request you submitted for approval');
    if (sod.conflictedUserIds.some((u) => u && u === actor.id))
      throw Errors.separationOfDuties('You prepared or verified this work and cannot approve it');
  }
}

/** Assigning an approver must not pre-assign a conflicted user. */
export function assertAssignableApprover(
  approverId: string,
  approverPermissions: ReadonlySet<string>,
  stage: ApprovalStage,
  requestedById: string,
  sod: SodContext,
): void {
  if (!requiredPermissionsFor(stage).every((p) => approverPermissions.has(p)))
    throw Errors.validation('Assigned approver lacks approval permission for this stage');
  if (sod.separationOfDutiesRequired) {
    if (approverId === requestedById)
      throw Errors.separationOfDuties('You cannot assign yourself as approver');
    if (sod.conflictedUserIds.some((u) => u && u === approverId))
      throw Errors.separationOfDuties('Assigned approver prepared or verified this work');
  }
}

export function validateDecision(decision: 'APPROVE' | 'REJECT', rejectionReason?: string | null) {
  if (decision === 'REJECT') {
    const reason = (rejectionReason ?? '').trim();
    if (reason.length < MIN_REJECTION_REASON_LENGTH)
      throw Errors.validation(
        `A rejection justification of at least ${MIN_REJECTION_REASON_LENGTH} characters is required`,
      );
  }
}
