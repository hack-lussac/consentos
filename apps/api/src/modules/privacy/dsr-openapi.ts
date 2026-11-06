import type { ZodType } from "zod";
import type { ApiOperation } from "../../openapi/types.js";
import * as S from "./dsr-workflow/http/schemas.js";

const tag = "DSR workflow";
const base = "/organizations/{orgId}/privacy-workflow";
const scoped = { 401: "Authentication required", 403: "Missing permission or separation-of-duties violation", 404: "Not found", 409: "Conflict with current state", 422: "Validation error" };
type Row = [ApiOperation["method"], string, string, string, { body?: ZodType; query?: ZodType; ok?: number; description?: string }?];

// [method, path (relative to the DSR base), summary, permission, extras]
const rows: Row[] = [
  ["get", "/dsr-requests", "DSR register (supported request types with workflow state)", "dsr:read", { query: S.registerQuerySchema }],
  ["get", "/dsr-workflow/members", "Members who can be assigned DSR work or approvals", "dsr:read"],
  ["get", "/dsr-workflow/reports/summary", "SLA compliance and throughput report (no personal data)", "dsr:read", { query: S.reportQuerySchema }],
  ["get", "/dsr-workflow/reports/workflows.csv", "CSV export of workflow metadata (no subject names or emails; audited)", "dsr:read", { query: S.reportQuerySchema }],
  ["get", "/dsr-sla-policies", "List SLA policies", "dsr:read"],
  ["put", "/dsr-sla-policies", "Create or update the SLA policy for a request type and jurisdiction", "dsr:sla_manage", { body: S.slaPolicySchema }],
  ["post", "/dsr-sla-policies/{policyId}/deactivate", "Deactivate an SLA policy (existing workflows keep theirs)", "dsr:sla_manage"],
  ["get", "/dsr-workflow/dashboard", "Workflow dashboard with SLA summary", "dsr:read", { query: S.dashboardQuerySchema }],
  ["get", "/dsr-workflow/my-tasks", "Open DSR tasks assigned to the caller", "dsr:read"],
  ["get", "/dsr-workflow/my-approvals", "Pending approvals the caller may decide", "dsr:approve"],
  ["post", "/dsrs/{requestId}/workflow", "Start the workflow for an identity-verified request (idempotent)", "dsr:manage", { ok: 201 }],
  ["get", "/dsrs/{requestId}/workflow", "Request workspace: workflow, SLA, tasks, approvals, fulfillment", "dsr:read"],
  ["post", "/dsrs/{requestId}/workflow/transition", "Move the workflow to an allowed stage", "dsr:manage", { body: S.transitionSchema }],
  ["post", "/dsrs/{requestId}/extensions", "Request a deadline extension (creates an approval)", "dsr:extension_request", { body: S.extensionSchema, ok: 201 }],
  ["post", "/dsrs/{requestId}/approvals", "Submit for approval (final response, rejection, erasure, export release)", "dsr:manage", { body: S.approvalRequestSchema, ok: 201 }],
  ["post", "/dsr-approvals/{approvalId}/decision", "Decide an approval (stage permission + separation of duties enforced)", "dsr:approve", { body: S.decisionSchema }],
  ["post", "/dsr-approvals/{approvalId}/cancel", "Cancel a pending approval", "dsr:manage", { ok: 204 }],
  ["get", "/dsrs/{requestId}/tasks", "List tasks", "dsr:read"],
  ["post", "/dsrs/{requestId}/tasks", "Create a task", "dsr:manage", { body: S.createTaskSchema, ok: 201 }],
  ["patch", "/dsr-tasks/{taskId}", "Update a task (assignees may change status only)", "dsr:manage", { body: S.updateTaskSchema }],
  ["get", "/dsrs/{requestId}/discovery", "List system discovery records", "dsr:read"],
  ["post", "/dsrs/{requestId}/discovery", "Record a system search result", "dsr:manage", { body: S.discoverySchema, ok: 201 }],
  ["get", "/dsrs/{requestId}/fulfillment", "Get the fulfillment checklist", "dsr:read"],
  ["patch", "/dsrs/{requestId}/fulfillment/checklist/{key}", "Update a checklist item", "dsr:manage", { body: S.checklistItemSchema }],
  ["post", "/dsrs/{requestId}/fulfillment/submit", "Submit fulfillment for review", "dsr:manage", { body: S.submitReviewSchema }],
  ["post", "/dsrs/{requestId}/fulfillment/review", "Reviewer verification (reviewer must differ from preparer)", "dsr:resolve", { body: S.reviewSchema }],
  ["post", "/dsrs/{requestId}/fulfillment/exceptions", "Record a per-system exception (e.g. legal retention)", "dsr:manage", { body: S.exceptionSchema }],
  ["post", "/dsrs/{requestId}/fulfillment/whole-exception", "Mark the whole request as an exception", "dsr:manage", { body: S.wholeExceptionSchema }],
  ["post", "/dsrs/{requestId}/fulfillment/confirm-deletion", "Attest deletion execution (requires approved erasure execution)", "dsr:erasure_confirm", { body: S.deletionConfirmSchema }],
  ["get", "/dsrs/{requestId}/messages", "Communication timeline (reviewer notes only for reviewers/approvers)", "dsr:read"],
  ["post", "/dsrs/{requestId}/notes", "Add an internal comment or reviewer note", "dsr:read", { body: S.internalNoteSchema, ok: 201 }],
  ["post", "/dsrs/{requestId}/subject-messages", "Send a message to the data subject (delivered after commit)", "dsr:communicate", { body: S.subjectMessageSchema, ok: 201 }],
  ["get", "/dsrs/{requestId}/evidence", "List evidence metadata", "evidence:read"],
  ["post", "/dsrs/{requestId}/evidence", "Upload evidence (multipart/form-data: file, category, description, isSubjectDeliverable)", "evidence:upload", { ok: 201, description: "multipart/form-data. Allowed types: PDF, PNG, JPEG, ZIP, JSON, CSV, TXT; max 25 MB; content is sniffed against the declared type; stored AES-256-GCM encrypted." }],
  ["get", "/dsr-evidence/{evidenceId}/download", "Download evidence (audited, integrity-checked)", "evidence:read"],
  ["delete", "/dsr-evidence/{evidenceId}", "Soft-delete evidence before approval (revokes export grants)", "evidence:delete", { ok: 204 }],
  ["post", "/dsr-evidence/{evidenceId}/export-grants", "Release an approved subject deliverable (portal download; token returned once)", "dsr:manage", { body: S.exportGrantSchema, ok: 201 }],
  ["post", "/dsr-export-grants/{grantId}/revoke", "Revoke an export grant", "dsr:manage", { ok: 204 }],
  ["get", "/dsrs/{requestId}/export-grants", "List export grants (no tokens)", "evidence:read"],
  ["post", "/dsr-messages/{messageId}/resend", "Retry delivery of a FAILED or NOT_CONFIGURED subject message", "dsr:communicate"],
  ["post", "/dsrs/{requestId}/portal-invitations", "Email the subject a portal invitation (revokes the previous link)", "dsr:communicate", { ok: 201 }],
  ["get", "/dsrs/{requestId}/portal-access", "Portal invitation and session status", "dsr:read"],
  ["post", "/dsrs/{requestId}/portal-access/revoke", "Revoke all portal invitations, codes and sessions for the request", "dsr:communicate"],
  ["get", "/dsrs/{requestId}/audit", "Hash-chained DSR audit events for the request", "audit:read", { query: S.auditQuerySchema }],
  ["get", "/dsr-audit/verify", "Verify the organization's DSR audit hash chain", "audit:read"],
];

export const dsrOperations: ApiOperation[] = rows.map(([method, path, summary, permission, x = {}]) => ({
  method,
  path: `${base}${path}`,
  tag,
  summary,
  auth: "bearer",
  permission,
  ...(x.body ? { body: x.body } : {}),
  ...(x.query ? { query: x.query } : {}),
  ...(x.description ? { description: x.description } : {}),
  responses: { [x.ok ?? 200]: summary, ...scoped },
}));

const ptag = "DSR subject portal";
const portalErr = { 401: "Session missing or expired", 404: "Invalid or expired link", 429: "Rate limited" };
/** Public operations (relative to /public/v1). Portal routes use the portal session bearer token. */
export const dsrPublicOperations: ApiOperation[] = [
  { method: "post", path: "/dsr-portal/start", tag: ptag, summary: "Exchange a portal invitation for a one-time code emailed to the address on file", auth: "none", body: S.portalStartSchema, responses: { 201: "Challenge issued", ...portalErr } },
  { method: "post", path: "/dsr-portal/verify", tag: ptag, summary: "Verify the one-time code (5 attempts) and obtain a 30-minute session", auth: "none", body: S.portalVerifySchema, responses: { 200: "Session issued", ...portalErr } },
  { method: "get", path: "/dsr-portal/me", tag: ptag, summary: "Request status, subject-visible messages and available downloads", auth: "bearer", responses: { 200: "Portal view", ...portalErr } },
  { method: "post", path: "/dsr-portal/messages", tag: ptag, summary: "Reply to the organization", auth: "bearer", body: S.portalMessageSchema, responses: { 201: "Message recorded", ...portalErr } },
  { method: "get", path: "/dsr-portal/downloads/{grantId}", tag: ptag, summary: "Download a released file (counts against the grant)", auth: "bearer", responses: { 200: "File", ...portalErr } },
  { method: "post", path: "/dsr-portal/logout", tag: ptag, summary: "End the portal session", auth: "bearer", responses: { 204: "Signed out", ...portalErr } },
  { method: "get", path: "/dsr-exports/{token}", tag: ptag, summary: "Token-authorised export download (uniform 404 on any failure)", auth: "none", responses: { 200: "File", 404: "Not found", 429: "Rate limited" } },
];
