import { describe, expect, it } from 'vitest';
import { allowedNextStages, assertTransition, TransitionContext } from '../../src/modules/privacy/dsr-workflow/domain/workflow';
import { assertTaskTransition } from '../../src/modules/privacy/dsr-workflow/domain/tasks';
import { assertFulfillmentTransition } from '../../src/modules/privacy/dsr-workflow/domain/fulfillment';

const ok: TransitionContext = {
  openDiscoveryTasks: 0, openFulfillmentTasks: 0, discoveryRecordCount: 1, fulfillmentStatus: 'VERIFIED',
  approvedFinalResponse: true, subjectNotifiedOfOutcome: true,
};

describe('workflow transitions', () => {
  it('allows the happy path', () => {
    expect(() => assertTransition('INTAKE_VERIFIED', 'DISCOVERY', ok)).not.toThrow();
    expect(() => assertTransition('DISCOVERY', 'FULFILLMENT', ok)).not.toThrow();
    expect(() => assertTransition('FULFILLMENT', 'PENDING_APPROVAL', ok)).not.toThrow();
    expect(() => assertTransition('PENDING_APPROVAL', 'APPROVED', { ...ok, viaApprovalDecision: true })).not.toThrow();
    expect(() => assertTransition('APPROVED', 'RESPONDED', ok)).not.toThrow();
    expect(() => assertTransition('RESPONDED', 'CLOSED', ok)).not.toThrow();
  });
  it('rejects skipping stages', () => {
    expect(() => assertTransition('INTAKE_VERIFIED', 'APPROVED', ok)).toThrow(/Cannot move/);
    expect(() => assertTransition('DISCOVERY', 'RESPONDED', ok)).toThrow();
    expect(() => assertTransition('CLOSED', 'DISCOVERY', ok)).toThrow();
  });
  it('APPROVED/REJECTED only via approval decision', () => {
    expect(() => assertTransition('PENDING_APPROVAL', 'APPROVED', ok)).toThrow(/approval decision/);
    expect(() => assertTransition('PENDING_REJECTION_APPROVAL', 'REJECTED', ok)).toThrow(/approval decision/);
  });
  it('requires discovery completion before fulfillment', () => {
    expect(() => assertTransition('DISCOVERY', 'FULFILLMENT', { ...ok, openDiscoveryTasks: 2 })).toThrow(/discovery task/);
    expect(() => assertTransition('DISCOVERY', 'FULFILLMENT', { ...ok, discoveryRecordCount: 0 })).toThrow(/system search/);
  });
  it('requires reviewer verification before approval', () => {
    expect(() => assertTransition('FULFILLMENT', 'PENDING_APPROVAL', { ...ok, fulfillmentStatus: 'IN_PROGRESS' })).toThrow(/verified/);
    expect(() => assertTransition('FULFILLMENT', 'PENDING_APPROVAL', { ...ok, fulfillmentStatus: 'EXCEPTION' })).not.toThrow();
  });
  it('requires approval and subject notice before RESPONDED', () => {
    expect(() => assertTransition('APPROVED', 'RESPONDED', { ...ok, approvedFinalResponse: false })).toThrow(/approved/);
    expect(() => assertTransition('APPROVED', 'RESPONDED', { ...ok, subjectNotifiedOfOutcome: false })).toThrow(/completion notice/);
  });
  it('rejected request needs rejection notice before closing', () => {
    expect(() => assertTransition('REJECTED', 'CLOSED', { ...ok, subjectNotifiedOfOutcome: false })).toThrow(/rejection notice/);
  });
  it('closing an abandoned request needs a reason', () => {
    expect(() => assertTransition('AWAITING_SUBJECT_INFO', 'CLOSED', ok)).toThrow(/reason/);
    expect(() => assertTransition('AWAITING_SUBJECT_INFO', 'CLOSED', { ...ok, closedReason: 'No response after 30 days' })).not.toThrow();
  });
  it('hides decision-only stages from the UI', () => {
    expect(allowedNextStages('PENDING_APPROVAL')).toEqual(['FULFILLMENT']);
  });
});

describe('task & fulfillment transitions', () => {
  it('task rules', () => {
    expect(() => assertTaskTransition('OPEN', 'COMPLETED')).not.toThrow();
    expect(() => assertTaskTransition('CANCELLED', 'OPEN')).toThrow();
    expect(() => assertTaskTransition('COMPLETED', 'IN_PROGRESS')).not.toThrow();
  });
  it('fulfillment rules', () => {
    expect(() => assertFulfillmentTransition('IN_PROGRESS', 'PENDING_REVIEW')).not.toThrow();
    expect(() => assertFulfillmentTransition('IN_PROGRESS', 'VERIFIED')).toThrow();
    expect(() => assertFulfillmentTransition('COMPLETED', 'IN_PROGRESS')).toThrow();
  });
});
