# DSR API Reference

Generated from `apps/api/src/modules/privacy/dsr-openapi.ts` (the same registry the OpenAPI contract test
checks against the live router). In non-production environments the full OpenAPI 3.1 documents are served at
`GET /api/v1/openapi.json` and `GET /api/v1/openapi-public.json`.

## Conventions

- Staff base path: `/api/v1/organizations/{orgId}/privacy-workflow`. Auth: `Authorization: Bearer <access token>`.
  Non-members of the organization receive **404**; members lacking a permission receive **403**.
- Request bodies are JSON (`Content-Type: application/json`) except evidence upload (`multipart/form-data`).
  Schemas are strict: unknown fields are rejected (422).
- DSR errors use `{ "error": { "code", "message", "details" } }`. Codes: `NOT_FOUND`, `FORBIDDEN`,
  `SEPARATION_OF_DUTIES`, `INVALID_TRANSITION`, `CONFLICT` (incl. concurrent edits), `VALIDATION_ERROR`,
  `RATE_LIMITED` (with `Retry-After`), `INVALID_CODE`, `CODE_LOCKED`, `UNAUTHENTICATED`, `INTERNAL` (with `requestId` only).
- The permission column is the minimum; several actions additionally enforce stage permissions, assignee
  rules or separation of duties in the service layer (see ARCHITECTURE.md §3).

## Staff endpoints (relative to the base path)

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/dsr-requests` | dsr:read | DSR register (supported request types with workflow state) |
| GET | `/dsr-workflow/members` | dsr:read | Members who can be assigned DSR work or approvals |
| GET | `/dsr-workflow/reports/summary` | dsr:read | SLA compliance and throughput report (no personal data) |
| GET | `/dsr-workflow/reports/workflows.csv` | dsr:read | CSV export of workflow metadata (no subject names or emails; audited) |
| GET | `/dsr-sla-policies` | dsr:read | List SLA policies |
| PUT | `/dsr-sla-policies` | dsr:sla_manage | Create or update the SLA policy for a request type and jurisdiction |
| POST | `/dsr-sla-policies/{policyId}/deactivate` | dsr:sla_manage | Deactivate an SLA policy (existing workflows keep theirs) |
| GET | `/dsr-workflow/dashboard` | dsr:read | Workflow dashboard with SLA summary |
| GET | `/dsr-workflow/my-tasks` | dsr:read | Open DSR tasks assigned to the caller |
| GET | `/dsr-workflow/my-approvals` | dsr:approve | Pending approvals the caller may decide |
| POST | `/dsrs/{requestId}/workflow` | dsr:manage | Start the workflow for an identity-verified request (idempotent) |
| GET | `/dsrs/{requestId}/workflow` | dsr:read | Request workspace: workflow, SLA, tasks, approvals, fulfillment |
| POST | `/dsrs/{requestId}/workflow/transition` | dsr:manage | Move the workflow to an allowed stage |
| POST | `/dsrs/{requestId}/extensions` | dsr:extension_request | Request a deadline extension (creates an approval) |
| POST | `/dsrs/{requestId}/approvals` | dsr:manage | Submit for approval (final response, rejection, erasure, export release) |
| POST | `/dsr-approvals/{approvalId}/decision` | dsr:approve | Decide an approval (stage permission + separation of duties enforced) |
| POST | `/dsr-approvals/{approvalId}/cancel` | dsr:manage | Cancel a pending approval |
| GET | `/dsrs/{requestId}/tasks` | dsr:read | List tasks |
| POST | `/dsrs/{requestId}/tasks` | dsr:manage | Create a task |
| PATCH | `/dsr-tasks/{taskId}` | dsr:manage | Update a task (assignees may change status only) |
| GET | `/dsrs/{requestId}/discovery` | dsr:read | List system discovery records |
| POST | `/dsrs/{requestId}/discovery` | dsr:manage | Record a system search result |
| GET | `/dsrs/{requestId}/fulfillment` | dsr:read | Get the fulfillment checklist |
| PATCH | `/dsrs/{requestId}/fulfillment/checklist/{key}` | dsr:manage | Update a checklist item |
| POST | `/dsrs/{requestId}/fulfillment/submit` | dsr:manage | Submit fulfillment for review |
| POST | `/dsrs/{requestId}/fulfillment/review` | dsr:resolve | Reviewer verification (reviewer must differ from preparer) |
| POST | `/dsrs/{requestId}/fulfillment/exceptions` | dsr:manage | Record a per-system exception (e.g. legal retention) |
| POST | `/dsrs/{requestId}/fulfillment/whole-exception` | dsr:manage | Mark the whole request as an exception |
| POST | `/dsrs/{requestId}/fulfillment/confirm-deletion` | dsr:erasure_confirm | Attest deletion execution (requires approved erasure execution) |
| GET | `/dsrs/{requestId}/messages` | dsr:read | Communication timeline (reviewer notes only for reviewers/approvers) |
| POST | `/dsrs/{requestId}/notes` | dsr:read | Add an internal comment or reviewer note |
| POST | `/dsrs/{requestId}/subject-messages` | dsr:communicate | Send a message to the data subject (delivered after commit) |
| GET | `/dsrs/{requestId}/evidence` | evidence:read | List evidence metadata |
| POST | `/dsrs/{requestId}/evidence` | evidence:upload | Upload evidence (multipart/form-data: file, category, description, isSubjectDeliverable) |
| GET | `/dsr-evidence/{evidenceId}/download` | evidence:read | Download evidence (audited, integrity-checked) |
| DELETE | `/dsr-evidence/{evidenceId}` | evidence:delete | Soft-delete evidence before approval (revokes export grants) |
| POST | `/dsr-evidence/{evidenceId}/export-grants` | dsr:manage | Release an approved subject deliverable (portal download; token returned once) |
| POST | `/dsr-export-grants/{grantId}/revoke` | dsr:manage | Revoke an export grant |
| GET | `/dsrs/{requestId}/export-grants` | evidence:read | List export grants (no tokens) |
| POST | `/dsr-messages/{messageId}/resend` | dsr:communicate | Retry delivery of a FAILED or NOT_CONFIGURED subject message |
| POST | `/dsrs/{requestId}/portal-invitations` | dsr:communicate | Email the subject a portal invitation (revokes the previous link) |
| GET | `/dsrs/{requestId}/portal-access` | dsr:read | Portal invitation and session status |
| POST | `/dsrs/{requestId}/portal-access/revoke` | dsr:communicate | Revoke all portal invitations, codes and sessions for the request |
| GET | `/dsrs/{requestId}/audit` | audit:read | Hash-chained DSR audit events for the request |
| GET | `/dsr-audit/verify` | audit:read | Verify the organization's DSR audit hash chain |

## Public endpoints (relative to `/public/v1`)

Rate limits (per truncated client IP, Redis): start 10/15 min, verify 30/15 min, portal reads 120/5 min,
messages 20/h, downloads 30/15 min, token export 20/min. Responses are `Cache-Control: no-store`,
`Referrer-Policy: no-referrer`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/dsr-portal/start` | none | Exchange a portal invitation for a one-time code emailed to the address on file |
| POST | `/dsr-portal/verify` | none | Verify the one-time code (5 attempts) and obtain a 30-minute session |
| GET | `/dsr-portal/me` | portal session | Request status, subject-visible messages and available downloads |
| POST | `/dsr-portal/messages` | portal session | Reply to the organization |
| GET | `/dsr-portal/downloads/{grantId}` | portal session | Download a released file (counts against the grant) |
| POST | `/dsr-portal/logout` | portal session | End the portal session |
| GET | `/dsr-exports/{token}` | none | Token-authorised export download (uniform 404 on any failure) |

## Example: evidence upload

```bash
curl -X POST "$API/api/v1/organizations/$ORG/privacy-workflow/dsrs/$REQ/evidence" \
  -H "Authorization: Bearer $TOKEN" \
  -F category=EXPORT -F isSubjectDeliverable=true -F description="Access package" \
  -F "file=@access-package.pdf;type=application/pdf"
```
