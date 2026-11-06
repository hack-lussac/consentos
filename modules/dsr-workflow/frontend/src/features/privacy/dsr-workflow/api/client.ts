import type {
  ApprovalStage, AuditEvent, Dashboard, DiscoveryResult, Evidence, EvidenceCategory, Fulfillment,
  Message, Task, TaskStatus, TaskType, Workspace, WorkflowStage,
} from './types';

/**
 * Wire to your EXISTING API client once (base URL, JWT header, CSRF, refresh):
 *   configureDsrApi({ request: (path, init) => apiClient.raw(path, init) })
 * The default uses fetch with same-origin credentials.
 */
type RequestFn = (path: string, init: RequestInit) => Promise<Response>;
let requestFn: RequestFn = (path, init) => fetch(`/api/privacy${path}`, { credentials: 'same-origin', ...init });
export function configureDsrApi(opts: { request: RequestFn }) {
  requestFn = opts.request;
}

export class DsrApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await requestFn(path, {
    ...init,
    headers: { ...(isForm || !init.body ? {} : { 'Content-Type': 'application/json' }), Accept: 'application/json', ...(init.headers ?? {}) },
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = body?.error;
    throw new DsrApiError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? `Request failed (${res.status})`, e?.details);
  }
  return body as T;
}
const json = (method: string, body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });
const qs = (o: Record<string, string | number | boolean | undefined>) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => v !== undefined && v !== '' && p.set(k, String(v)));
  const s = p.toString();
  return s ? `?${s}` : '';
};

async function download(path: string, fallbackName: string) {
  const res = await requestFn(path, { method: 'GET' });
  if (!res.ok) throw new DsrApiError(res.status, 'DOWNLOAD_FAILED', 'Download failed');
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const dsrApi = {
  dashboard: (q: { stage?: WorkflowStage; slaStatus?: string; assignedToMe?: boolean; cursor?: string; limit?: number }) =>
    call<Dashboard>(`/dsr-workflow/dashboard${qs(q)}`),
  initialize: (requestId: string) => call<unknown>(`/dsrs/${requestId}/workflow`, json('POST')),
  workspace: (requestId: string) => call<Workspace>(`/dsrs/${requestId}/workflow`),
  transition: (requestId: string, to: WorkflowStage, reason?: string, expectedVersion?: number) =>
    call<unknown>(`/dsrs/${requestId}/workflow/transition`, json('POST', { to, reason, expectedVersion })),

  requestExtension: (requestId: string, b: { extensionDays: number; justification: string; assignedApproverId?: string | null }) =>
    call<unknown>(`/dsrs/${requestId}/extensions`, json('POST', b)),
  requestApproval: (requestId: string, b: { stage: Exclude<ApprovalStage, 'DEADLINE_EXTENSION'>; assignedApproverId?: string | null; subjectEntityId?: string | null; reason?: string }) =>
    call<unknown>(`/dsrs/${requestId}/approvals`, json('POST', b)),
  decide: (approvalId: string, b: { decision: 'APPROVE' | 'REJECT'; note?: string; rejectionReason?: string }) =>
    call<unknown>(`/dsr-approvals/${approvalId}/decision`, json('POST', b)),
  cancelApproval: (approvalId: string) => call<void>(`/dsr-approvals/${approvalId}/cancel`, json('POST')),

  createTask: (requestId: string, b: { type: TaskType; title: string; description?: string; department?: string; systemName?: string; assigneeId?: string | null; dueAt?: string | null }) =>
    call<Task>(`/dsrs/${requestId}/tasks`, json('POST', b)),
  updateTask: (taskId: string, b: { status?: TaskStatus; assigneeId?: string | null }) => call<Task>(`/dsr-tasks/${taskId}`, json('PATCH', b)),
  recordDiscovery: (requestId: string, b: { taskId?: string | null; systemName: string; searchCriteriaSummary: string; result: DiscoveryResult; recordCountEstimate?: number | null; notes?: string }) =>
    call<unknown>(`/dsrs/${requestId}/discovery`, json('POST', b)),

  setChecklistItem: (requestId: string, key: string, done: boolean, note?: string) =>
    call<Fulfillment>(`/dsrs/${requestId}/fulfillment/checklist/${key}`, json('PATCH', { done, note })),
  submitForReview: (requestId: string, completionNotes: string) => call<Fulfillment>(`/dsrs/${requestId}/fulfillment/submit`, json('POST', { completionNotes })),
  review: (requestId: string, verified: boolean, note: string) => call<Fulfillment>(`/dsrs/${requestId}/fulfillment/review`, json('POST', { verified, note })),
  addException: (requestId: string, b: { systemName: string; legalBasis: string; details: string; retainedUntil?: string | null }) =>
    call<Fulfillment>(`/dsrs/${requestId}/fulfillment/exceptions`, json('POST', b)),
  wholeException: (requestId: string, b: { legalBasis: string; details: string }) => call<Fulfillment>(`/dsrs/${requestId}/fulfillment/whole-exception`, json('POST', b)),
  confirmDeletion: (requestId: string, b: { systems: string[]; evidenceIds: string[]; note: string }) =>
    call<Fulfillment>(`/dsrs/${requestId}/fulfillment/confirm-deletion`, json('POST', b)),

  messages: (requestId: string) => call<Message[]>(`/dsrs/${requestId}/messages`),
  addNote: (requestId: string, kind: 'COMMENT' | 'REVIEWER_NOTE', body: string) => call<Message>(`/dsrs/${requestId}/notes`, json('POST', { kind, body })),
  sendToSubject: (requestId: string, kind: 'STATUS_UPDATE' | 'SUBJECT_MESSAGE' | 'INFO_REQUEST' | 'COMPLETION_NOTICE' | 'REJECTION_NOTICE', body: string, pauseForInfo?: boolean) =>
    call<Message>(`/dsrs/${requestId}/subject-messages`, json('POST', { kind, body, pauseForInfo })),

  evidence: (requestId: string) => call<Evidence[]>(`/dsrs/${requestId}/evidence`),
  uploadEvidence: (requestId: string, file: File, meta: { category: EvidenceCategory; description?: string; isSubjectDeliverable?: boolean }) => {
    const fd = new FormData();
    fd.append('category', meta.category);
    if (meta.description) fd.append('description', meta.description);
    if (meta.isSubjectDeliverable) fd.append('isSubjectDeliverable', 'true');
    fd.append('file', file);
    return call<Evidence>(`/dsrs/${requestId}/evidence`, { method: 'POST', body: fd });
  },
  downloadEvidence: (e: Evidence) => download(`/dsr-evidence/${e.id}/download`, e.fileName),
  deleteEvidence: (evidenceId: string) => call<void>(`/dsr-evidence/${evidenceId}`, json('DELETE')),
  createExportGrant: (evidenceId: string, ttlHours: number, maxDownloads: number) =>
    call<{ grantId: string; token: string; expiresAt: string }>(`/dsr-evidence/${evidenceId}/export-grants`, json('POST', { ttlHours, maxDownloads })),

  audit: (requestId: string, cursor?: string) => call<{ items: AuditEvent[]; nextCursor: string | null }>(`/dsrs/${requestId}/audit${qs({ cursor })}`),
};
