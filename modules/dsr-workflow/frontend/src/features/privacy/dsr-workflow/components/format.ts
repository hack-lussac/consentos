import type { ApprovalStage, SlaStatus, WorkflowStage } from '../api/types';

export const STAGE_LABEL: Record<WorkflowStage, string> = {
  INTAKE_VERIFIED: 'Identity verified', DISCOVERY: 'Finding data', AWAITING_SUBJECT_INFO: 'Waiting on requester',
  FULFILLMENT: 'Preparing response', PENDING_APPROVAL: 'Awaiting approval', PENDING_REJECTION_APPROVAL: 'Rejection under review',
  APPROVED: 'Approved, ready to send', REJECTED: 'Rejection approved', RESPONDED: 'Response sent', CLOSED: 'Closed',
};
export const STAGE_ACTION: Partial<Record<WorkflowStage, string>> = {
  DISCOVERY: 'Start data discovery', FULFILLMENT: 'Move to fulfillment', AWAITING_SUBJECT_INFO: 'Wait on requester',
  CLOSED: 'Close request',
};
export const SLA_LABEL: Record<SlaStatus, string> = {
  ON_TRACK: 'On track', AT_RISK: 'At risk', OVERDUE: 'Overdue', PAUSED: 'Clock paused', MET: 'Met', BREACHED: 'Missed',
};
export const APPROVAL_LABEL: Record<ApprovalStage, string> = {
  FINAL_RESPONSE: 'Final response', REQUEST_REJECTION: 'Reject request', DEADLINE_EXTENSION: 'Deadline extension',
  ERASURE_EXECUTION: 'Run erasure', EXPORT_RELEASE: 'Release export',
};

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export function fmtRemaining(ms: number, status: SlaStatus): string {
  if (status === 'MET' || status === 'BREACHED') return SLA_LABEL[status];
  const abs = Math.abs(ms);
  const days = Math.floor(abs / 86_400_000);
  const hours = Math.floor((abs % 86_400_000) / 3_600_000);
  const span = days > 0 ? `${days}d ${hours}h` : `${hours}h`;
  return ms < 0 ? `${span} overdue` : `${span} left`;
}
export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);
export const humanize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
