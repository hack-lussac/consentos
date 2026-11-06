export declare const DSR_REQUEST_TYPES: readonly ["ACCESS", "DATA_PORTABILITY", "RECTIFICATION", "ERASURE", "RESTRICTION", "OBJECTION", "GRIEVANCE"];
export type DsrRequestType = (typeof DSR_REQUEST_TYPES)[number];
export declare const WORKFLOW_STAGES: readonly ["INTAKE_VERIFIED", "DISCOVERY", "AWAITING_SUBJECT_INFO", "FULFILLMENT", "PENDING_APPROVAL", "PENDING_REJECTION_APPROVAL", "APPROVED", "REJECTED", "RESPONDED", "CLOSED"];
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];
export type SlaStatus = 'ON_TRACK' | 'AT_RISK' | 'OVERDUE' | 'PAUSED' | 'MET' | 'BREACHED';
export type DayType = 'CALENDAR' | 'BUSINESS';
export type ApprovalStage = 'FINAL_RESPONSE' | 'REQUEST_REJECTION' | 'DEADLINE_EXTENSION' | 'ERASURE_EXECUTION' | 'EXPORT_RELEASE';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type FulfillmentStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'PENDING_REVIEW' | 'VERIFIED' | 'COMPLETED' | 'EXCEPTION';
export type ActorType = 'USER' | 'SYSTEM' | 'DATA_SUBJECT';
/** Authenticated staff user, mapped from your existing JWT payload. */
export interface Actor {
    id: string;
    organizationId: string;
    permissions: ReadonlySet<string>;
}
export declare class DomainError extends Error {
    readonly code: string;
    readonly httpStatus: number;
    readonly details?: Record<string, unknown> | undefined;
    constructor(code: string, message: string, httpStatus?: number, details?: Record<string, unknown> | undefined);
}
export declare const Errors: {
    notFound: (entity: string) => DomainError;
    forbidden: (msg?: string) => DomainError;
    invalidTransition: (from: string, to: string, reason?: string) => DomainError;
    conflict: (msg: string) => DomainError;
    validation: (msg: string, details?: Record<string, unknown>) => DomainError;
    separationOfDuties: (msg: string) => DomainError;
};
