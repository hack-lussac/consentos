import type { ApprovalStage } from './types.js';
/**
 * Permission keys used by the DSR workflow. Register these in your existing
 * RBAC permission catalogue and assign them to roles; this module never
 * invents its own role system.
 */
export const DsrPermissions = {
  READ: 'dsr:read',
  MANAGE: 'dsr:manage', // tasks, discovery, fulfillment, stage moves
  SLA_POLICY_MANAGE: 'dsr:sla_manage',
  EXTENSION_REQUEST: 'dsr:extension_request',
  APPROVE: 'dsr:approve',
  APPROVE_ERASURE: 'dsr:approve_erasure',
  APPROVE_EXPORT: 'dsr:approve_export',
  REVIEW: 'dsr:resolve', // reviewer verification of fulfillment
  EVIDENCE_READ: 'evidence:read',
  EVIDENCE_UPLOAD: 'evidence:upload',
  EVIDENCE_DELETE: 'evidence:delete',
  COMMUNICATE: 'dsr:communicate', // send subject-visible messages
  AUDIT_READ: 'audit:read',
  ERASURE_CONFIRM: 'dsr:erasure_confirm',
} as const;

export type DsrPermission = (typeof DsrPermissions)[keyof typeof DsrPermissions];

/** Extra permission required per approval stage, on top of APPROVE. */
export const APPROVAL_STAGE_PERMISSION: Record<ApprovalStage, DsrPermission> = {
  FINAL_RESPONSE: DsrPermissions.APPROVE,
  REQUEST_REJECTION: DsrPermissions.APPROVE,
  DEADLINE_EXTENSION: DsrPermissions.APPROVE,
  ERASURE_EXECUTION: DsrPermissions.APPROVE_ERASURE,
  EXPORT_RELEASE: DsrPermissions.APPROVE_EXPORT,
};
