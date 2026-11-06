import { Errors, FulfillmentStatus, WorkflowStage } from './types.js';

export const TRANSITIONS: Record<WorkflowStage, readonly WorkflowStage[]> = {
  INTAKE_VERIFIED: ['DISCOVERY', 'AWAITING_SUBJECT_INFO', 'PENDING_REJECTION_APPROVAL'],
  DISCOVERY: ['FULFILLMENT', 'AWAITING_SUBJECT_INFO', 'PENDING_REJECTION_APPROVAL'],
  AWAITING_SUBJECT_INFO: ['DISCOVERY', 'FULFILLMENT', 'CLOSED'],
  FULFILLMENT: ['PENDING_APPROVAL', 'AWAITING_SUBJECT_INFO', 'DISCOVERY'],
  PENDING_APPROVAL: ['APPROVED', 'FULFILLMENT'],
  PENDING_REJECTION_APPROVAL: ['REJECTED', 'DISCOVERY'],
  APPROVED: ['RESPONDED'],
  REJECTED: ['CLOSED'],
  RESPONDED: ['CLOSED'],
  CLOSED: [],
};

/** Stages that can only be entered as a side effect of an approval decision. */
export const DECISION_ONLY_STAGES: ReadonlySet<WorkflowStage> = new Set([
  'APPROVED',
  'REJECTED',
]);

export const TERMINAL_STAGES: ReadonlySet<WorkflowStage> = new Set(['CLOSED']);

/** Stages in which the SLA clock is considered "stopped" (response delivered). */
export const SLA_COMPLETE_STAGES: ReadonlySet<WorkflowStage> = new Set(['RESPONDED', 'REJECTED', 'CLOSED']);

export interface TransitionContext {
  openDiscoveryTasks: number;
  openFulfillmentTasks: number;
  discoveryRecordCount: number;
  fulfillmentStatus: FulfillmentStatus | null;
  approvedFinalResponse: boolean;
  subjectNotifiedOfOutcome: boolean;
  closedReason?: string | null;
  viaApprovalDecision?: boolean;
}

export function assertTransition(from: WorkflowStage, to: WorkflowStage, ctx: TransitionContext): void {
  if (!TRANSITIONS[from].includes(to)) throw Errors.invalidTransition(from, to);

  if (DECISION_ONLY_STAGES.has(to) && !ctx.viaApprovalDecision)
    throw Errors.invalidTransition(from, to, 'this stage is set only by an approval decision');

  if (from === 'PENDING_APPROVAL' && to === 'FULFILLMENT' && !ctx.viaApprovalDecision)
    throw Errors.invalidTransition(from, to, 'withdraw or decide the pending approval instead');

  if (from === 'PENDING_REJECTION_APPROVAL' && to === 'DISCOVERY' && !ctx.viaApprovalDecision)
    throw Errors.invalidTransition(from, to, 'decide the pending rejection approval instead');

  if (to === 'FULFILLMENT') {
    if (ctx.openDiscoveryTasks > 0)
      throw Errors.invalidTransition(from, to, `${ctx.openDiscoveryTasks} discovery task(s) still open`);
    if (ctx.discoveryRecordCount === 0)
      throw Errors.invalidTransition(from, to, 'record at least one system search first');
  }

  if (to === 'PENDING_APPROVAL') {
    if (ctx.openFulfillmentTasks > 0)
      throw Errors.invalidTransition(from, to, `${ctx.openFulfillmentTasks} fulfillment task(s) still open`);
    if (ctx.fulfillmentStatus !== 'VERIFIED' && ctx.fulfillmentStatus !== 'EXCEPTION')
      throw Errors.invalidTransition(from, to, 'fulfillment must be reviewer-verified first');
  }

  if (to === 'RESPONDED') {
    if (!ctx.approvedFinalResponse)
      throw Errors.invalidTransition(from, to, 'final response has not been approved');
    if (!ctx.subjectNotifiedOfOutcome)
      throw Errors.invalidTransition(from, to, 'send the completion notice to the data subject first');
  }

  if (to === 'CLOSED' && from === 'REJECTED' && !ctx.subjectNotifiedOfOutcome)
    throw Errors.invalidTransition(from, to, 'send the rejection notice to the data subject first');

  if (to === 'CLOSED' && from === 'AWAITING_SUBJECT_INFO' && !ctx.closedReason?.trim())
    throw Errors.invalidTransition(from, to, 'a closure reason is required');
}

export function allowedNextStages(from: WorkflowStage): WorkflowStage[] {
  return TRANSITIONS[from].filter((s) => !DECISION_ONLY_STAGES.has(s));
}
