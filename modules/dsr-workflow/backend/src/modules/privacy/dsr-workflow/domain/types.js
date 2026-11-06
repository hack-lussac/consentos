export const DSR_REQUEST_TYPES = [
    'ACCESS',
    'DATA_PORTABILITY',
    'RECTIFICATION',
    'ERASURE',
    'RESTRICTION',
    'OBJECTION',
    'GRIEVANCE',
];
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
];
export class DomainError extends Error {
    code;
    httpStatus;
    details;
    constructor(code, message, httpStatus = 400, details) {
        super(message);
        this.code = code;
        this.httpStatus = httpStatus;
        this.details = details;
        this.name = 'DomainError';
    }
}
export const Errors = {
    notFound: (entity) => new DomainError('NOT_FOUND', `${entity} not found`, 404),
    forbidden: (msg = 'You do not have permission to perform this action') => new DomainError('FORBIDDEN', msg, 403),
    invalidTransition: (from, to, reason) => new DomainError('INVALID_TRANSITION', reason ? `Cannot move from ${from} to ${to}: ${reason}` : `Cannot move from ${from} to ${to}`, 409, { from, to }),
    conflict: (msg) => new DomainError('CONFLICT', msg, 409),
    validation: (msg, details) => new DomainError('VALIDATION_ERROR', msg, 422, details),
    separationOfDuties: (msg) => new DomainError('SEPARATION_OF_DUTIES', msg, 403),
};
//# sourceMappingURL=types.js.map