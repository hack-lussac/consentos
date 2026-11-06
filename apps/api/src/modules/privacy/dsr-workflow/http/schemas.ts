import { z } from 'zod';
import { DSR_REQUEST_TYPES, WORKFLOW_STAGES } from '../domain/types.js';

const uuid = z.string().uuid();
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const params = {
  requestId: z.object({ requestId: uuid }),
  approvalId: z.object({ approvalId: uuid }),
  taskId: z.object({ taskId: uuid }),
  evidenceId: z.object({ evidenceId: uuid }),
  grantId: z.object({ grantId: uuid }),
  policyId: z.object({ policyId: uuid }),
  messageId: z.object({ messageId: uuid }),
  checklist: z.object({ requestId: uuid, key: z.string().regex(/^[a-z_]{2,50}$/) }),
};

export const slaPolicySchema = z
  .object({
    requestType: z.enum(DSR_REQUEST_TYPES),
    jurisdiction: z.string().trim().max(50).regex(/^[A-Z0-9_-]*$/i).optional(),
    name: text(3, 120),
    responseDays: z.number().int().min(1).max(365),
    dayType: z.enum(['CALENDAR', 'BUSINESS']),
    atRiskThresholdPct: z.number().int().min(1).max(99).default(80),
    allowClockPause: z.boolean().default(false),
    maxExtensions: z.number().int().min(0).max(5).default(0),
    maxExtensionDays: z.number().int().min(0).max(365).default(0),
    reminderOffsetDays: z.array(z.number().int().min(1).max(90)).max(10).default([7, 3, 1]),
    holidays: z.array(isoDate).max(400).default([]),
    requireSeparationOfDuties: z.boolean().default(true),
  })
  .strict();

export const transitionSchema = z
  .object({
    to: z.enum(WORKFLOW_STAGES),
    reason: text(1, 2000).optional(),
    expectedVersion: z.number().int().positive().optional(),
  })
  .strict();

export const extensionSchema = z
  .object({
    extensionDays: z.number().int().min(1).max(365),
    justification: text(20, 4000),
    assignedApproverId: uuid.nullish(),
  })
  .strict();

export const approvalRequestSchema = z
  .object({
    stage: z.enum(['FINAL_RESPONSE', 'REQUEST_REJECTION', 'ERASURE_EXECUTION', 'EXPORT_RELEASE']),
    assignedApproverId: uuid.nullish(),
    subjectEntityId: uuid.nullish(),
    reason: text(1, 4000).optional(),
  })
  .strict();

export const decisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    note: text(1, 4000).optional(),
    rejectionReason: text(10, 4000).optional(),
  })
  .strict()
  .refine((d) => d.decision !== 'REJECT' || !!d.rejectionReason, {
    message: 'rejectionReason is required when rejecting',
    path: ['rejectionReason'],
  });

const taskBase = {
  title: text(3, 200),
  description: text(1, 4000).nullish(),
  department: text(1, 120).nullish(),
  systemName: text(1, 120).nullish(),
  assigneeId: uuid.nullish(),
  dueAt: z.coerce.date().nullish(),
};

export const createTaskSchema = z.object({ type: z.enum(['DISCOVERY', 'FULFILLMENT', 'REVIEW', 'OTHER']), ...taskBase }).strict();

export const updateTaskSchema = z
  .object({
    status: z.enum(['OPEN', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED']).optional(),
    title: taskBase.title.optional(),
    description: taskBase.description,
    department: taskBase.department,
    systemName: taskBase.systemName,
    assigneeId: taskBase.assigneeId,
    dueAt: taskBase.dueAt,
  })
  .strict();

export const discoverySchema = z
  .object({
    taskId: uuid.nullish(),
    systemName: text(1, 120),
    systemIdentifier: text(1, 200).nullish(),
    searchCriteriaSummary: text(3, 500).refine((s) => !/[^\s@]+@[^\s@]+\.[^\s@]+/.test(s), {
      message: 'Describe the criteria (e.g. "verified email"); do not paste the actual value',
    }),
    result: z.enum(['NO_DATA_FOUND', 'DATA_FOUND', 'PARTIAL', 'ERROR']),
    recordCountEstimate: z.number().int().min(0).max(100_000_000).nullish(),
    notes: text(1, 4000).nullish(),
  })
  .strict();

export const checklistItemSchema = z.object({ done: z.boolean(), note: text(1, 2000).nullish() }).strict();
export const submitReviewSchema = z.object({ completionNotes: text(10, 8000) }).strict();
export const reviewSchema = z.object({ verified: z.boolean(), note: text(5, 4000) }).strict();
export const exceptionSchema = z
  .object({ systemName: text(1, 120), legalBasis: text(5, 500), details: text(10, 4000), retainedUntil: isoDate.nullish() })
  .strict();
export const wholeExceptionSchema = z.object({ legalBasis: text(5, 500), details: text(20, 4000) }).strict();
export const deletionConfirmSchema = z
  .object({ systems: z.array(text(1, 120)).min(1).max(100), evidenceIds: z.array(uuid).max(50).default([]), note: text(10, 4000) })
  .strict();

export const internalNoteSchema = z.object({ kind: z.enum(['COMMENT', 'REVIEWER_NOTE']), body: text(1, 10_000) }).strict();
export const subjectMessageSchema = z
  .object({
    kind: z.enum(['STATUS_UPDATE', 'SUBJECT_MESSAGE', 'INFO_REQUEST', 'COMPLETION_NOTICE', 'REJECTION_NOTICE']),
    body: text(1, 10_000),
    pauseForInfo: z.boolean().optional(),
  })
  .strict();

export const evidenceMetaSchema = z
  .object({
    category: z.enum(['APPROVAL', 'FULFILLMENT', 'EXPORT', 'DELETION', 'DISCOVERY', 'COMMUNICATION', 'OTHER']),
    // Browsers send empty multipart fields; treat "" as absent rather than failing validation.
    description: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), text(1, 1000).optional()),
    isSubjectDeliverable: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  })
  .strict();

export const exportGrantSchema = z
  .object({
    ttlHours: z.number().int().min(1).max(336).default(72),
    maxDownloads: z.number().int().min(1).max(10).default(3),
    notifySubject: z.boolean().default(true),
  })
  .strict();

export const dashboardQuerySchema = z
  .object({
    stage: z.enum(WORKFLOW_STAGES).optional(),
    slaStatus: z.enum(['ON_TRACK', 'AT_RISK', 'OVERDUE', 'PAUSED', 'MET', 'BREACHED']).optional(),
    assignedToMe: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    cursor: uuid.optional(),
  })
  .strict();

export const auditQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(500).optional(), cursor: uuid.optional() })
  .strict();

export const registerQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).max(100_000).optional(),
    type: z.enum(DSR_REQUEST_TYPES).optional(),
    q: z.string().trim().max(120).optional(),
  })
  .strict();

export const reportQuerySchema = z
  .object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() })
  .strict()
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'from must be before to', path: ['from'] })
  .refine((v) => !v.from || !v.to || v.to.getTime() - v.from.getTime() <= 366 * 86_400_000, { message: 'window may not exceed 366 days', path: ['to'] });

const portalToken = z.string().max(200);
export const portalStartSchema = z.object({ invite: portalToken }).strict();
export const portalVerifySchema = z.object({ challenge: portalToken, code: z.string().regex(/^\d{6}$/) }).strict();
export const portalMessageSchema = z.object({ body: z.string().trim().min(1).max(10_000) }).strict();
