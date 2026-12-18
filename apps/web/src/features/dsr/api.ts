import { api, ApiError } from "../../lib/api";
import { fmtDate as fmtDay, fmtDateTime as fmtStamp } from "../../lib/format";

/** Typed client for /organizations/:orgId/privacy-workflow. Display types only; the API is authoritative. */
export const REQUEST_TYPES = ["ACCESS", "DATA_PORTABILITY", "RECTIFICATION", "ERASURE", "RESTRICTION", "OBJECTION", "GRIEVANCE", "NOMINATION"] as const;
export const STAGES = ["INTAKE_VERIFIED", "DISCOVERY", "AWAITING_SUBJECT_INFO", "FULFILLMENT", "PENDING_APPROVAL", "PENDING_REJECTION_APPROVAL", "APPROVED", "REJECTED", "RESPONDED", "CLOSED"] as const;
export const SLA_STATUSES = ["ON_TRACK", "AT_RISK", "OVERDUE", "PAUSED", "MET", "BREACHED"] as const;
export const EVIDENCE_CATEGORIES = ["APPROVAL", "FULFILLMENT", "EXPORT", "DELETION", "DISCOVERY", "COMMUNICATION", "OTHER"] as const;

export interface RegisterRow {
  id: string; type: string; status: string; subjectName: string; subjectEmail: string; jurisdiction: string | null;
  dueAt: string | null; assignedTo: string | null; createdAt: string; identityVerificationRequired: boolean;
  workflowStage: string | null; slaStatus: string | null; workflowDueAt: string | null; escalationLevel: number | null;
  identityDecision: string | null;
}
export interface Member { userId: string; displayName: string; email: string; roleName: string; canRead: boolean; canManage: boolean; canReview: boolean; approvalStages: string[] }
export interface DashboardItem { requestId: string; stage: string; dueAt: string; slaStatus: string; remainingMs: number; elapsedPct: number; escalationLevel: number; policyName: string }
export interface Dashboard { items: DashboardItem[]; nextCursor: string | null; summary: { bySlaStatus: Record<string, number>; byStage: Record<string, number>; pendingApprovals: number } }
export interface Task { id: string; requestId: string; type: string; title: string; description: string | null; department: string | null; systemName: string | null; assigneeId: string | null; status: string; dueAt: string | null; completedAt: string | null; createdAt: string }
export interface Discovery { id: string; taskId: string | null; systemName: string; systemIdentifier: string | null; searchCriteriaSummary: string; result: string; recordCountEstimate: number | null; notes: string | null; searchedById: string; searchedAt: string }
export interface Approval { id: string; requestId: string; stage: string; status: string; requestedById: string; assignedApproverId: string | null; decidedById: string | null; decisionNote: string | null; rejectionReason: string | null; requestedAt: string; decidedAt: string | null; subjectEntityId: string | null }
export interface Extension { id: string; extensionDays: number; justification: string; status: string; previousDueAt: string; newDueAt: string | null; createdAt: string; requestedById: string }
export interface Escalation { id: string; level: number; reason: string; triggeredBy: string; createdAt: string }
export interface ChecklistItem { key: string; label: string; required: boolean; done: boolean; doneById?: string | null; doneAt?: string | null; note?: string | null }
export interface Fulfillment { id: string; requestType: string; status: string; checklist: ChecklistItem[]; completionNotes: string | null; preparedById: string | null; verifiedById: string | null; verificationNote: string | null; exceptions: Array<{ systemName: string; legalBasis: string; details: string; retainedUntil?: string | null }>; exceptionLegalBasis: string | null; deletionConfirmedAt: string | null }
export interface Workspace {
  workflow: { id: string; requestId: string; stage: string; version: number; dueAt: string; originalDueAt: string; slaStartedAt: string; pausedAt: string | null; completedAt: string | null; slaStatus: string; escalationLevel: number; separationOfDutiesRequired: boolean; closedReason: string | null };
  sla: { status: string; remainingMs: number; elapsedPct: number; overdueMs: number; policy: { id: string; name: string; responseDays: number; dayType: string; allowClockPause: boolean; maxExtensions: number; maxExtensionDays: number } };
  allowedNextStages: string[];
  readiness: { openDiscoveryTasks: number; openFulfillmentTasks: number; discoveryRecordCount: number; fulfillmentStatus: string | null; approvedFinalResponse: boolean; subjectNotifiedOfOutcome: boolean };
  tasks: Task[]; discoveries: Discovery[]; approvals: Approval[]; extensions: Extension[]; escalations: Escalation[];
  fulfillment: Fulfillment | null; evidenceCount: number;
}
export interface Message { id: string; visibility: string; direction: string; kind: string; body: string; authorId: string | null; authorType: string; deliveryStatus: string; deliveredAt: string | null; createdAt: string }
export interface Evidence { id: string; category: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string; description: string | null; isSubjectDeliverable: boolean; uploadedById: string; createdAt: string }
export interface ExportGrant { id: string; evidenceId: string; expiresAt: string; maxDownloads: number; downloadCount: number; revokedAt: string | null; createdAt: string }
export interface PortalAccess { invites: Array<{ id: string; expiresAt: string; revokedAt: string | null; createdAt: string; status: string }>; activeSessions: number; lastSignInAt: string | null }
export interface AuditEvent { id: string; actorId: string | null; actorType: string; action: string; entityType: string; entityId: string | null; metadata: Record<string, unknown>; createdAt: string; hash: string }
export interface SlaPolicy { id: string; requestType: string; jurisdiction: string; name: string; responseDays: number; dayType: string; atRiskThresholdPct: number; allowClockPause: boolean; maxExtensions: number; maxExtensionDays: number; reminderOffsetDays: number[]; holidays: string[]; requireSeparationOfDuties: boolean; isActive: boolean }
export interface SummaryReport {
  window: { from: string; to: string };
  totals: { workflows: number; open: number; completed: number; slaComplianceRate: number | null; averageDaysToRespond: number | null };
  byType: Record<string, { total: number; open: number; met: number; breached: number }>;
  byStage: Record<string, number>; bySlaStatus: Record<string, number>;
  extensions: Record<string, number>; escalations: Record<string, number>;
  approvals: Array<{ stage: string; status: string; count: number }>;
}

const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export function dsrApi(orgId: string) {
  const b = `/organizations/${orgId}/privacy-workflow`;
  return {
    register: (q: { limit?: number; offset?: number; type?: string; q?: string }) =>
      api.get<{ data: RegisterRow[]; total: number; limit: number; offset: number }>(`${b}/dsr-requests${qs(q)}`),
    members: () => api.get<{ data: Member[] }>(`${b}/dsr-workflow/members`).then((r) => r.data),
    dashboard: (q: { stage?: string; slaStatus?: string; assignedToMe?: boolean; limit?: number }) =>
      api.get<Dashboard>(`${b}/dsr-workflow/dashboard${qs({ ...q, assignedToMe: q.assignedToMe ? "true" : undefined })}`),
    myTasks: () => api.get<Task[]>(`${b}/dsr-workflow/my-tasks`),
    myApprovals: () => api.get<Approval[]>(`${b}/dsr-workflow/my-approvals`),
    initialize: (requestId: string) => api.post(`${b}/dsrs/${requestId}/workflow`, {}),
    workspace: (requestId: string) => api.get<Workspace>(`${b}/dsrs/${requestId}/workflow`),
    transition: (requestId: string, body: { to: string; reason?: string; expectedVersion?: number }) => api.post(`${b}/dsrs/${requestId}/workflow/transition`, body),
    requestExtension: (requestId: string, body: { extensionDays: number; justification: string; assignedApproverId?: string | null }) => api.post(`${b}/dsrs/${requestId}/extensions`, body),
    requestApproval: (requestId: string, body: { stage: string; assignedApproverId?: string | null; subjectEntityId?: string | null; reason?: string }) => api.post(`${b}/dsrs/${requestId}/approvals`, body),
    decide: (approvalId: string, body: { decision: "APPROVE" | "REJECT"; note?: string; rejectionReason?: string }) => api.post(`${b}/dsr-approvals/${approvalId}/decision`, body),
    cancelApproval: (approvalId: string) => api.post(`${b}/dsr-approvals/${approvalId}/cancel`, {}),
    createTask: (requestId: string, body: Record<string, unknown>) => api.post<Task>(`${b}/dsrs/${requestId}/tasks`, body),
    updateTask: (taskId: string, body: Record<string, unknown>) => api.patch<Task>(`${b}/dsr-tasks/${taskId}`, body),
    recordDiscovery: (requestId: string, body: Record<string, unknown>) => api.post(`${b}/dsrs/${requestId}/discovery`, body),
    checklist: (requestId: string, key: string, body: { done: boolean; note?: string | null }) => api.patch(`${b}/dsrs/${requestId}/fulfillment/checklist/${key}`, body),
    submitForReview: (requestId: string, completionNotes: string) => api.post(`${b}/dsrs/${requestId}/fulfillment/submit`, { completionNotes }),
    review: (requestId: string, body: { verified: boolean; note: string }) => api.post(`${b}/dsrs/${requestId}/fulfillment/review`, body),
    addException: (requestId: string, body: Record<string, unknown>) => api.post(`${b}/dsrs/${requestId}/fulfillment/exceptions`, body),
    wholeException: (requestId: string, body: { legalBasis: string; details: string }) => api.post(`${b}/dsrs/${requestId}/fulfillment/whole-exception`, body),
    confirmDeletion: (requestId: string, body: { systems: string[]; evidenceIds: string[]; note: string }) => api.post(`${b}/dsrs/${requestId}/fulfillment/confirm-deletion`, body),
    messages: (requestId: string) => api.get<Message[]>(`${b}/dsrs/${requestId}/messages`),
    addNote: (requestId: string, body: { kind: "COMMENT" | "REVIEWER_NOTE"; body: string }) => api.post(`${b}/dsrs/${requestId}/notes`, body),
    sendSubject: (requestId: string, body: { kind: string; body: string; pauseForInfo?: boolean }) => api.post<Message>(`${b}/dsrs/${requestId}/subject-messages`, body),
    resend: (messageId: string) => api.post(`${b}/dsr-messages/${messageId}/resend`, {}),
    evidence: (requestId: string) => api.get<Evidence[]>(`${b}/dsrs/${requestId}/evidence`),
    uploadEvidence: (requestId: string, form: FormData) => api.request<Evidence>("POST", `${b}/dsrs/${requestId}/evidence`, form),
    downloadEvidence: (evidenceId: string) => api.getBlob(`${b}/dsr-evidence/${evidenceId}/download`),
    deleteEvidence: (evidenceId: string) => api.del(`${b}/dsr-evidence/${evidenceId}`),
    grants: (requestId: string) => api.get<ExportGrant[]>(`${b}/dsrs/${requestId}/export-grants`),
    createGrant: (evidenceId: string, body: { ttlHours: number; maxDownloads: number; notifySubject: boolean }) =>
      api.post<{ grantId: string; token: string; expiresAt: string; maxDownloads: number }>(`${b}/dsr-evidence/${evidenceId}/export-grants`, body),
    revokeGrant: (grantId: string) => api.post(`${b}/dsr-export-grants/${grantId}/revoke`, {}),
    portalAccess: (requestId: string) => api.get<PortalAccess>(`${b}/dsrs/${requestId}/portal-access`),
    invitePortal: (requestId: string) => api.post<{ inviteId: string; expiresAt: string }>(`${b}/dsrs/${requestId}/portal-invitations`, {}),
    revokePortal: (requestId: string) => api.post<{ revoked: number }>(`${b}/dsrs/${requestId}/portal-access/revoke`, {}),
    audit: (requestId: string) => api.get<{ items: AuditEvent[]; nextCursor: string | null }>(`${b}/dsrs/${requestId}/audit?limit=200`),
    verifyAudit: () => api.get<{ valid: boolean; brokenAtId?: string; eventsChecked: number }>(`${b}/dsr-audit/verify`),
    policies: () => api.get<SlaPolicy[]>(`${b}/dsr-sla-policies`),
    upsertPolicy: (body: Record<string, unknown>) => api.request<SlaPolicy>("PUT", `${b}/dsr-sla-policies`, body),
    deactivatePolicy: (policyId: string) => api.post(`${b}/dsr-sla-policies/${policyId}/deactivate`, {}),
    summary: (q: { from?: string; to?: string }) => api.get<SummaryReport>(`${b}/dsr-workflow/reports/summary${qs(q)}`),
    csv: (q: { from?: string; to?: string }) => api.getBlob(`${b}/dsr-workflow/reports/workflows.csv${qs(q)}`),
  };
}
export type DsrApi = ReturnType<typeof dsrApi>;

export const errorText = (e: unknown) => {
  if (!(e instanceof ApiError)) return "The action could not be completed.";
  const missing = (e as ApiError & { fieldErrors: Array<{ path: string; message: string }> }).fieldErrors;
  return missing.length ? `${e.message} (${missing.map((f) => `${f.path}: ${f.message}`).join("; ")})` : e.message;
};

export const label = (v: string | null | undefined) => (v ? v.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()) : "—");
export const fmtDate = (v: string | null | undefined) => (v ? fmtDay(v) || "—" : "—");
export const fmtDateTime = (v: string | null | undefined) => (v ? fmtStamp(v) || "—" : "—");
export const slaTone = (s: string | null | undefined): "neutral" | "notary" | "caution" | "danger" =>
  s === "OVERDUE" || s === "BREACHED" ? "danger" : s === "AT_RISK" || s === "PAUSED" ? "caution" : s === "MET" || s === "ON_TRACK" ? "notary" : "neutral";
export const remaining = (ms: number) => {
  const days = Math.round(Math.abs(ms) / 86_400_000);
  const hours = Math.round(Math.abs(ms) / 3_600_000);
  const v = days >= 1 ? `${days} day${days === 1 ? "" : "s"}` : `${hours} hour${hours === 1 ? "" : "s"}`;
  return ms >= 0 ? `${v} left` : `${v} overdue`;
};

export async function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
