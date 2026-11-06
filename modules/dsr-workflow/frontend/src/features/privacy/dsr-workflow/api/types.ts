export type WorkflowStage =
  | 'INTAKE_VERIFIED' | 'DISCOVERY' | 'AWAITING_SUBJECT_INFO' | 'FULFILLMENT' | 'PENDING_APPROVAL'
  | 'PENDING_REJECTION_APPROVAL' | 'APPROVED' | 'REJECTED' | 'RESPONDED' | 'CLOSED';
export type SlaStatus = 'ON_TRACK' | 'AT_RISK' | 'OVERDUE' | 'PAUSED' | 'MET' | 'BREACHED';
export type ApprovalStage = 'FINAL_RESPONSE' | 'REQUEST_REJECTION' | 'DEADLINE_EXTENSION' | 'ERASURE_EXECUTION' | 'EXPORT_RELEASE';
export type TaskStatus = 'OPEN' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED' | 'CANCELLED';
export type TaskType = 'DISCOVERY' | 'FULFILLMENT' | 'REVIEW' | 'OTHER';
export type DiscoveryResult = 'NO_DATA_FOUND' | 'DATA_FOUND' | 'PARTIAL' | 'ERROR';
export type EvidenceCategory = 'APPROVAL' | 'FULFILLMENT' | 'EXPORT' | 'DELETION' | 'DISCOVERY' | 'COMMUNICATION' | 'OTHER';
export type MessageKind =
  | 'COMMENT' | 'REVIEWER_NOTE' | 'SUBJECT_MESSAGE' | 'INFO_REQUEST' | 'STATUS_UPDATE'
  | 'EXTENSION_NOTICE' | 'COMPLETION_NOTICE' | 'REJECTION_NOTICE';

export interface Task {
  id: string; requestId: string; type: TaskType; title: string; description: string | null;
  department: string | null; systemName: string | null; assigneeId: string | null; status: TaskStatus;
  dueAt: string | null; completedAt: string | null; createdAt: string;
}
export interface DiscoveryRecord {
  id: string; taskId: string | null; systemName: string; systemIdentifier: string | null;
  searchCriteriaSummary: string; result: DiscoveryResult; recordCountEstimate: number | null;
  notes: string | null; isAutomated: boolean; searchedById: string; searchedAt: string;
}
export interface Approval {
  id: string; stage: ApprovalStage; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  requestedById: string; assignedApproverId: string | null; decidedById: string | null;
  decisionNote: string | null; rejectionReason: string | null; requestedAt: string; decidedAt: string | null;
  subjectEntityId: string | null;
}
export interface Extension {
  id: string; extensionDays: number; justification: string; status: 'PENDING' | 'APPROVED' | 'REJECTED';
  previousDueAt: string; newDueAt: string | null; requestedById: string; createdAt: string;
}
export interface Escalation { id: string; level: number; reason: string; triggeredBy: string; createdAt: string }
export interface ChecklistItem {
  key: string; label: string; required: boolean; done: boolean; doneById?: string | null; doneAt?: string | null; note?: string | null;
}
export interface Fulfillment {
  id: string; requestType: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'PENDING_REVIEW' | 'VERIFIED' | 'COMPLETED' | 'EXCEPTION';
  checklist: ChecklistItem[]; completionNotes: string | null; preparedById: string | null;
  verifiedById: string | null; verifiedAt: string | null; verificationNote: string | null;
  exceptionLegalBasis: string | null; exceptionDetails: string | null;
  exceptions: Array<{ systemName: string; legalBasis: string; details: string; retainedUntil?: string | null }>;
  deletionConfirmedById: string | null; deletionConfirmedAt: string | null;
}
export interface Workspace {
  workflow: {
    id: string; requestId: string; stage: WorkflowStage; dueAt: string; originalDueAt: string; slaStartedAt: string;
    pausedAt: string | null; completedAt: string | null; slaStatus: SlaStatus; escalationLevel: number;
    separationOfDutiesRequired: boolean; version: number;
  };
  sla: {
    status: SlaStatus; remainingMs: number; elapsedPct: number; overdueMs: number;
    policy: { id: string; name: string; responseDays: number; dayType: string; allowClockPause: boolean; maxExtensions: number; maxExtensionDays: number };
  };
  allowedNextStages: WorkflowStage[];
  readiness: {
    openDiscoveryTasks: number; openFulfillmentTasks: number; discoveryRecordCount: number;
    fulfillmentStatus: Fulfillment['status'] | null; approvedFinalResponse: boolean; subjectNotifiedOfOutcome: boolean;
  };
  tasks: Task[]; discoveries: DiscoveryRecord[]; approvals: Approval[]; extensions: Extension[];
  escalations: Escalation[]; fulfillment: Fulfillment | null; evidenceCount: number;
}
export interface Message {
  id: string; visibility: 'INTERNAL' | 'SUBJECT_VISIBLE'; direction: 'INBOUND' | 'OUTBOUND' | 'INTERNAL';
  kind: MessageKind; body: string; authorId: string | null; authorType: 'USER' | 'SYSTEM' | 'DATA_SUBJECT';
  deliveryStatus: 'NOT_APPLICABLE' | 'QUEUED' | 'SENT' | 'FAILED' | 'NOT_CONFIGURED'; createdAt: string;
}
export interface Evidence {
  id: string; category: EvidenceCategory; fileName: string; mimeType: string; sizeBytes: number; sha256: string;
  description: string | null; isSubjectDeliverable: boolean; uploadedById: string; createdAt: string;
}
export interface AuditEvent {
  id: string; actorId: string | null; actorType: string; action: string; entityType: string;
  entityId: string | null; metadata: Record<string, unknown>; hash: string; createdAt: string;
}
export interface DashboardItem {
  requestId: string; stage: WorkflowStage; dueAt: string; slaStatus: SlaStatus; remainingMs: number;
  elapsedPct: number; escalationLevel: number; policyName: string;
}
export interface Dashboard {
  items: DashboardItem[]; nextCursor: string | null;
  summary: { bySlaStatus: Partial<Record<SlaStatus, number>>; byStage: Partial<Record<WorkflowStage, number>>; pendingApprovals: number };
}
export interface ApiErrorBody { error: { code: string; message: string; details?: unknown } }
