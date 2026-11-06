import type { ApprovalStage } from './types.js';
import { requiredPermissionsFor } from './approval.js';

const STAGES: ApprovalStage[] = ['FINAL_RESPONSE', 'REQUEST_REJECTION', 'DEADLINE_EXTENSION', 'ERASURE_EXECUTION', 'EXPORT_RELEASE'];

/** Approval stages a permission set may decide (UI hint for approver pickers; the API re-checks). */
export function approvalStagePermissions(perms: ReadonlySet<string>): ApprovalStage[] {
  return STAGES.filter((s) => requiredPermissionsFor(s).every((p) => perms.has(p)));
}
