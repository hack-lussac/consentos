import { z } from "zod";

export const orgParams = z.object({ orgId: z.string().uuid() });
export const itemParams = z.object({ orgId: z.string().uuid(), itemId: z.string().uuid() });

export const activityBody = z.strictObject({
  name: z.string().trim().min(2).max(180),
  purpose: z.string().trim().min(3).max(3000),
  lawfulBasis: z.enum(["CONSENT","CONTRACT","LEGAL_OBLIGATION","VITAL_INTERESTS","PUBLIC_TASK","LEGITIMATE_INTERESTS","OTHER"]),
  dataSubjects: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  personalData: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
  recipients: z.array(z.string().trim().min(1).max(180)).max(50).default([]),
  transfers: z.string().max(3000).nullable().optional(),
  retention: z.string().max(1000).nullable().optional(),
  securityMeasures: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  owner: z.string().uuid().nullable().optional(),
  status: z.enum(["DRAFT","ACTIVE","UNDER_REVIEW","ARCHIVED"]).default("DRAFT"),
});

export const dpiaBody = z.strictObject({
  title: z.string().trim().min(2).max(180),
  activityId: z.string().uuid().nullable().optional(),
  description: z.string().trim().min(10).max(5000),
  necessity: z.string().max(5000).default(""),
  proportionality: z.string().max(5000).default(""),
  risks: z.array(z.object({
    description: z.string().trim().min(3).max(1000),
    likelihood: z.number().int().min(1).max(5),
    impact: z.number().int().min(1).max(5),
    mitigation: z.string().max(2000).default(""),
    owner: z.string().max(180).nullable().optional()
  })).max(100).default([]),
  status: z.enum(["DRAFT","IN_REVIEW","APPROVED","REQUIRES_ACTION","CLOSED"]).default("DRAFT"),
});

export const riskBody = z.strictObject({
  title: z.string().trim().min(2).max(180),
  description: z.string().trim().min(5).max(3000),
  category: z.enum(["DATA_BREACH","UNLAWFUL_PROCESSING","EXCESSIVE_COLLECTION","RETENTION","THIRD_PARTY","CROSS_BORDER_TRANSFER","ACCESS_CONTROL","OTHER"]),
  likelihood: z.number().int().min(1).max(5),
  impact: z.number().int().min(1).max(5),
  treatment: z.enum(["MITIGATE","ACCEPT","TRANSFER","AVOID"]).default("MITIGATE"),
  mitigation: z.string().max(3000).default(""),
  owner: z.string().uuid().nullable().optional(),
  status: z.enum(["OPEN","IN_TREATMENT","ACCEPTED","CLOSED"]).default("OPEN"),
});

export const assessmentBody = z.strictObject({
  name: z.string().trim().min(2).max(180),
  framework: z.enum(["DPDP_INDIA","GDPR","ISO_27701","CUSTOM"]),
  scope: z.string().trim().min(5).max(5000),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  status: z.enum(["DRAFT","IN_PROGRESS","READY_FOR_REVIEW"]).default("DRAFT"),
});
export const findingBody = z.strictObject({
  title: z.string().trim().min(2).max(180),
  description: z.string().trim().min(5).max(3000),
  severity: z.enum(["CRITICAL","HIGH","MEDIUM","LOW","OBSERVATION"]),
  recommendation: z.string().max(3000).default(""),
  owner: z.string().uuid().nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  status: z.enum(["OPEN","IN_PROGRESS","REMEDIATED","ACCEPTED"]).default("OPEN"),
});
export const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });

export const evidenceBody = z.strictObject({
  title: z.string().trim().min(2).max(180),
  description: z.string().max(3000).default(""),
  evidenceType: z.enum(["DOCUMENT_REFERENCE","SYSTEM_RECORD","SCREENSHOT_REFERENCE","POLICY_REFERENCE","INTERVIEW_NOTE","OTHER"]),
  externalReference: z.string().url().max(2000).refine((value) => new URL(value).protocol === "https:", "Evidence references must use HTTPS").nullable().optional(),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).nullable().optional(),
  capturedAt: z.string().datetime({ offset: true }).nullable().optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  entityType: z.enum(["ACTIVITY","DPIA","RISK","ASSESSMENT","FINDING"]).nullable().optional(),
  entityId: z.string().uuid().nullable().optional(),
});

export const controlMapBody = z.strictObject({
  controlCode: z.string().trim().min(2).max(80),
  status: z.enum(["NOT_ASSESSED","NOT_APPLICABLE","NOT_IMPLEMENTED","PARTIALLY_IMPLEMENTED","IMPLEMENTED"]).default("NOT_ASSESSED"),
  notes: z.string().max(3000).default(""),
  owner: z.string().uuid().nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
});

export const approvalBody = z.strictObject({
  decision: z.enum(["APPROVE","REJECT"]),
  comment: z.string().trim().min(3).max(3000),
});

export const frameworkQuery = z.object({ framework: z.enum(["DPDP_INDIA","GDPR","ISO_27701","CUSTOM"]).optional() });
export const evidenceQuery = z.object({ entityType: z.enum(["ACTIVITY","DPIA","RISK","ASSESSMENT","FINDING"]).optional(), entityId: z.string().uuid().optional() });
