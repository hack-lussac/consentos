export const DSR_REQUEST_TYPES = [
  'ACCESS',
  'DATA_PORTABILITY',
  'RECTIFICATION',
  'ERASURE',
  'RESTRICTION',
  'OBJECTION',
  'GRIEVANCE',
  'NOMINATION',
] as const;
export type DsrRequestType = (typeof DSR_REQUEST_TYPES)[number];

export const WORKFLOW_STAGES = [
  'INTAKE_VERIFIED',
  'DISCOVERY',
  'AWAITING_SUBJECT_INFO',
  'FULFILLMENT',
  'PENDING_APPROVAL',
  'PENDING_REJECTION_APPROVAL',
  'APPROVED',
  'REJECTED',
  'RESPONDED',
  'CLOSED',
] as const;
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];

export type SlaStatus = 'ON_TRACK' | 'AT_RISK' | 'OVERDUE' | 'PAUSED' | 'MET' | 'BREACHED';
export type DayType = 'CALENDAR' | 'BUSINESS';

export type ApprovalStage =
  | 'FINAL_RESPONSE'
  | 'REQUEST_REJECTION'
  | 'DEADLINE_EXTENSION'
  | 'ERASURE_EXECUTION'
  | 'EXPORT_RELEASE';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export type FulfillmentStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'PENDING_REVIEW'
  | 'VERIFIED'
  | 'COMPLETED'
  | 'EXCEPTION';

export type ActorType = 'USER' | 'SYSTEM' | 'DATA_SUBJECT';

/** Authenticated staff user, mapped from your existing JWT payload. */
export interface Actor {
  id: string;
  organizationId: string;
  permissions: ReadonlySet<string>;
}

export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus: number = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const Errors = {
  notFound: (entity: string) => new DomainError('NOT_FOUND', `${entity} not found`, 404),
  forbidden: (msg = 'You do not have permission to perform this action') =>
    new DomainError('FORBIDDEN', msg, 403),
  invalidTransition: (from: string, to: string, reason?: string) =>
    new DomainError(
      'INVALID_TRANSITION',
      reason ? `Cannot move from ${from} to ${to}: ${reason}` : `Cannot move from ${from} to ${to}`,
      409,
      { from, to },
    ),
  conflict: (msg: string) => new DomainError('CONFLICT', msg, 409),
  validation: (msg: string, details?: Record<string, unknown>) =>
    new DomainError('VALIDATION_ERROR', msg, 422, details),
  separationOfDuties: (msg: string) => new DomainError('SEPARATION_OF_DUTIES', msg, 403),
};
