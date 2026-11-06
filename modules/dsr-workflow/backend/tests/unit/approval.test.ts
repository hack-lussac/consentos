import { describe, expect, it } from 'vitest';
import { assertAssignableApprover, assertCanDecide, ApprovalRecord, validateDecision } from '../../src/modules/privacy/dsr-workflow/domain/approval';
import { DsrPermissions as P } from '../../src/modules/privacy/dsr-workflow/domain/permissions';
import { Actor } from '../../src/modules/privacy/dsr-workflow/domain/types';

const actor = (id: string, perms: string[]): Actor => ({ id, organizationId: 'org', permissions: new Set(perms) });
const approver = actor('approver', [P.APPROVE]);
const pending: ApprovalRecord = { id: 'a1', stage: 'FINAL_RESPONSE', status: 'PENDING', requestedById: 'preparer', assignedApproverId: null };
const sod = { separationOfDutiesRequired: true, conflictedUserIds: ['preparer', 'reviewer'] };

describe('approval decisions', () => {
  it('authorised independent approver can decide', () => expect(() => assertCanDecide(pending, approver, sod)).not.toThrow());
  it('rejects users without approval permission', () => expect(() => assertCanDecide(pending, actor('x', [P.READ]), sod)).toThrow(/permission/));
  it('blocks self-approval (separation of duties)', () =>
    expect(() => assertCanDecide(pending, actor('preparer', [P.APPROVE]), sod)).toThrow(/cannot approve a request you submitted/));
  it('blocks the reviewer from approving', () =>
    expect(() => assertCanDecide(pending, actor('reviewer', [P.APPROVE]), sod)).toThrow(/prepared or verified/));
  it('allows self-approval only when SoD is disabled by policy', () =>
    expect(() => assertCanDecide(pending, actor('preparer', [P.APPROVE]), { ...sod, separationOfDutiesRequired: false })).not.toThrow());
  it('enforces assigned approver', () =>
    expect(() => assertCanDecide({ ...pending, assignedApproverId: 'someone' }, approver, sod)).toThrow(/different approver/));
  it('erasure stage needs the erasure permission', () => {
    const e = { ...pending, stage: 'ERASURE_EXECUTION' as const };
    expect(() => assertCanDecide(e, approver, sod)).toThrow(/permission/);
    expect(() => assertCanDecide(e, actor('approver', [P.APPROVE, P.APPROVE_ERASURE]), sod)).not.toThrow();
  });
  it('cannot decide twice', () => expect(() => assertCanDecide({ ...pending, status: 'APPROVED' }, approver, sod)).toThrow(/already/));
  it('rejection requires justification', () => {
    expect(() => validateDecision('REJECT', '')).toThrow(/justification/);
    expect(() => validateDecision('REJECT', 'too short')).toThrow();
    expect(() => validateDecision('REJECT', 'Export still contains third-party data')).not.toThrow();
    expect(() => validateDecision('APPROVE')).not.toThrow();
  });
  it('cannot assign a conflicted approver', () => {
    expect(() => assertAssignableApprover('reviewer', new Set([P.APPROVE]), 'FINAL_RESPONSE', 'preparer', sod)).toThrow();
    expect(() => assertAssignableApprover('preparer', new Set([P.APPROVE]), 'FINAL_RESPONSE', 'preparer', sod)).toThrow(/yourself/);
    expect(() => assertAssignableApprover('x', new Set([P.READ]), 'FINAL_RESPONSE', 'preparer', sod)).toThrow(/lacks/);
  });
});
