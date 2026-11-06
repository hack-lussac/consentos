import { z } from "zod";

export const privacyRequestType = z.enum([
  "ACCESS", "RECTIFICATION", "ERASURE", "DATA_PORTABILITY", "RESTRICTION", "OBJECTION", "GRIEVANCE", "NOMINATION", "OTHER",
]);
export const privacyRequestStatus = z.enum([
  "SUBMITTED", "IDENTITY_VERIFICATION", "UNDER_REVIEW", "IN_PROGRESS", "AWAITING_INFORMATION", "APPROVAL_PENDING", "COMPLETED", "REJECTED", "CANCELLED",
]);
export const orgParams = z.object({ orgId: z.string().uuid() });
export const requestParams = z.object({ orgId: z.string().uuid(), requestId: z.string().uuid() });
export const createRequestBody = z.strictObject({
  type: privacyRequestType,
  subjectName: z.string().trim().min(1).max(160),
  subjectEmail: z.string().trim().email().max(254),
  description: z.string().trim().min(10).max(5000),
  jurisdiction: z.string().trim().min(2).max(16).optional(),
  dueAt: z.string().datetime({ offset: true }).optional(),
  identityVerificationRequired: z.boolean().default(false),
});
export const updateRequestBody = z.strictObject({
  status: privacyRequestStatus.optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  resolutionNote: z.string().trim().max(3000).nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");
export const commentBody = z.strictObject({ body: z.string().trim().min(1).max(5000), visibility: z.enum(["INTERNAL", "SUBJECT_VISIBLE"]).default("INTERNAL") });

export const listQuery = z.object({ status: privacyRequestStatus.optional(), type: privacyRequestType.optional() });

export const verificationMethod = z.enum([
  "EMAIL_CONFIRMATION",
  "ACCOUNT_AUTHENTICATION",
  "DOCUMENT_REVIEW",
  "MANUAL_REVIEW",
  "OTHER",
]);

export const verificationDecision = z.enum(["VERIFIED", "REJECTED"]);

export const verificationParams = z.object({
  orgId: z.string().uuid(),
  requestId: z.string().uuid(),
  verificationId: z.string().uuid(),
});

export const createVerificationBody = z.strictObject({
  method: verificationMethod,
  evidenceReference: z.string().trim().min(1).max(500).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
});

export const reviewVerificationBody = z.strictObject({
  decision: verificationDecision,
  reviewerNote: z.string().trim().min(3).max(3000),
});
