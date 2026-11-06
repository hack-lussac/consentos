# ConsentOS — DSR Fulfillment & Approval Workflow

An extension module for the existing Privacy Operations / DSR module. It adds no parallel DSR system: every new table hangs off your existing `DataSubjectRequest`.

```
prisma/
  dsr-workflow.prisma                         13 models + enums to merge into schema.prisma
  migrations/manual/dsr_workflow_rls_and_audit.sql   RLS, audit immutability, CHECK constraints
backend/src/modules/privacy/dsr-workflow/
  domain/      pure rules (SLA, state machine, SoD, checklists, visibility, audit chain, file policy)
  infra/       integration adapter, tenant transactions, audit writer, encrypted storage
  services/    workflow, SLA policy, approvals/extensions, tasks/discovery, fulfillment,
               communication, evidence/export grants, audit
  http/        Express routes + Zod schemas + safe error handler
  jobs/        SLA sweep (status refresh, escalation, reminders)
backend/tests/
  unit/        61 tests on domain + storage
  integration/ rls.db.test.ts (real PostgreSQL), workflow.e2e.test.ts (real services + Prisma)
frontend/src/features/privacy/dsr-workflow/
  api/ hooks/ components/ dsr-workflow.css
frontend/tests/components.test.tsx            8 UI tests
```

## 1. Existing implementation assessment

Phase 1 could not be performed against your repository because it was not available in this session. The module is built against explicit assumptions instead, each of which you must confirm:

| Assumption | Where to adjust |
|---|---|
| Existing DSR model is `DataSubjectRequest` with `id`, `organizationId`, `type`, `receivedAt`, optional `jurisdiction` | `prisma/dsr-workflow.prisma` relations, `getRequest` adapter |
| Identity verification result is queryable per request | `isIdentityVerified` adapter |
| RLS policies read `current_setting('app.current_organization_id')` | migration SQL and `infra/tenant.ts` (must match) |
| JWT middleware exposes user id, org id, permission list | `resolveActor` adapter |
| RBAC can return a user's permissions for an org | `getUserPermissions` adapter |
| Backend is Express; frontend is React 18 | `http/routes.ts`; components |

All wiring lives in one place: `infra/integration.ts` (see `index.ts` for a full example).

## 2. Missing functionality this module adds

SLA policies and deadline tracking; extensions with approval; escalation history; reminder scheduling; a workflow state machine; approvals with separation of duties; tasks and manual discovery records; per-type fulfillment checklists with reviewer verification; erasure exceptions and deletion confirmation; encrypted evidence storage; time-limited export downloads; internal vs requester-visible messaging; and a hash-chained audit trail.

## 3. Architecture and workflow

```
INTAKE_VERIFIED ──► DISCOVERY ──► FULFILLMENT ──► PENDING_APPROVAL ──(approve)──► APPROVED ──► RESPONDED ──► CLOSED
      │                 │  ▲            │   ▲              │(reject)                              (completion notice)
      │                 │  └────────────┘   └──────────────┘
      ├─────────────────┴──► AWAITING_SUBJECT_INFO (optional SLA pause) ──► CLOSED (with reason)
      └─────────────────┴──► PENDING_REJECTION_APPROVAL ──(approve)──► REJECTED ──(rejection notice)──► CLOSED
```

Guards enforced server-side:
- **Into FULFILLMENT:** no open discovery tasks, and at least one system search recorded.
- **Into PENDING_APPROVAL:** no open fulfillment tasks; fulfillment is reviewer-verified or a documented exception.
- **APPROVED / REJECTED:** reachable only through an approval decision.
- **RESPONDED:** needs an approved final response and a sent completion notice.
- **Closing a rejection:** needs a sent rejection notice.
- **Closing an abandoned request:** needs a reason.

Approval stages:
- `FINAL_RESPONSE`
- `REQUEST_REJECTION`
- `DEADLINE_EXTENSION`
- `ERASURE_EXECUTION` (extra permission)
- `EXPORT_RELEASE` (extra permission, bound to one file)

Separation of duties (on by default, configurable per SLA policy):
- The submitter, preparer and reviewer cannot approve.
- The reviewer cannot be the preparer.
- A conflicted approver cannot be pre-assigned.

Layering: `domain/` is pure and unit-tested. Services run every operation in `withTenant()`, a transaction that sets the RLS variable, and *also* filter by `organizationId`. Each audit event is written in the same transaction as the change it records. Workflow updates use optimistic concurrency (`version`).

## 4. Database schema and migration

New tables (all have `organizationId`, RLS enabled and forced):

| Table | Purpose |
|---|---|
| DsrSlaPolicy | per org × request type × jurisdiction: days, calendar/business, holidays, at-risk %, pause, extension limits, reminder offsets, SoD flag |
| DsrWorkflow | one per DSR: stage, SLA clock, due dates, pause, escalation level, version |
| DsrDeadlineExtension | extension requests, justification, before/after deadline |
| DsrEscalation, DsrReminder | escalation history; scheduled staff reminders |
| DsrApproval | stage, assigned approver, decision, mandatory rejection reason, timestamps |
| DsrTask, DsrDiscoveryRecord | tasks by department/system; manual search results (`isAutomated` never set by the API) |
| DsrFulfillment | checklist JSON, notes, preparer/reviewer, exceptions, deletion confirmation |
| DsrEvidence, DsrExportGrant | file metadata only (bytes in private storage); hashed download tokens |
| DsrMessage | visibility forced by kind; delivery status |
| DsrAuditEvent | append-only, SHA-256 hash-chained |

Apply non-destructively:
1. Merge `dsr-workflow.prisma` into your schema and add the back-relations listed at the top of the file.
2. Run `npx prisma migrate dev --create-only --name dsr_workflow`.
3. Review the generated SQL. It must contain only `CREATE` statements plus added foreign keys, with no `DROP` and no `ALTER` of existing columns.
4. Append `migrations/manual/dsr_workflow_rls_and_audit.sql` to that migration.
5. Apply to a test database first.

The app must connect as a role **without** `SUPERUSER` or `BYPASSRLS`, otherwise RLS is not enforced.

## 5. API endpoints

Mounted under `/api/privacy` behind existing JWT middleware. All IDs are UUIDs and all bodies are strictly validated (unknown fields are rejected).

| Method | Path | Permission |
|---|---|---|
| GET / PUT | /dsr-sla-policies | read / sla_policy.manage |
| POST | /dsr-sla-policies/:policyId/deactivate | sla_policy.manage |
| GET | /dsr-workflow/dashboard?stage&slaStatus&assignedToMe&cursor | read |
| GET | /dsr-workflow/my-tasks, /dsr-workflow/my-approvals | read / approve |
| POST / GET | /dsrs/:requestId/workflow | manage / read |
| POST | /dsrs/:requestId/workflow/transition `{to, reason?, expectedVersion?}` | manage |
| POST | /dsrs/:requestId/extensions `{extensionDays, justification}` | extension.request |
| POST | /dsrs/:requestId/approvals `{stage, assignedApproverId?, subjectEntityId?, reason?}` | manage |
| POST | /dsr-approvals/:approvalId/decision `{decision, note?, rejectionReason?}` | approve (+stage perm) |
| POST | /dsr-approvals/:approvalId/cancel | requester or approve |
| GET / POST | /dsrs/:requestId/tasks | read / manage |
| PATCH | /dsr-tasks/:taskId | manage, or assignee (status only) |
| GET / POST | /dsrs/:requestId/discovery | read / manage or task assignee |
| GET | /dsrs/:requestId/fulfillment | read |
| PATCH | /dsrs/:requestId/fulfillment/checklist/:key | manage |
| POST | /dsrs/:requestId/fulfillment/submit, /review | manage / review |
| POST | /dsrs/:requestId/fulfillment/exceptions, /whole-exception | manage |
| POST | /dsrs/:requestId/fulfillment/confirm-deletion | erasure.confirm + approved erasure |
| GET | /dsrs/:requestId/messages | read (reviewer notes: review/approve) |
| POST | /dsrs/:requestId/notes `{kind: COMMENT\|REVIEWER_NOTE}` | read / review |
| POST | /dsrs/:requestId/subject-messages | communicate |
| GET / POST | /dsrs/:requestId/evidence (multipart `file`) | evidence.read / evidence.upload |
| GET | /dsr-evidence/:evidenceId/download | evidence.read (audited) |
| DELETE | /dsr-evidence/:evidenceId | evidence.delete (blocked after approval) |
| POST | /dsr-evidence/:evidenceId/export-grants `{ttlHours, maxDownloads}` | manage + approved export release |
| POST | /dsr-export-grants/:grantId/revoke | manage |
| GET | /dsrs/:requestId/audit, /dsr-audit/verify | audit.read |

Separate routers:
- `buildSubjectPortalRouter()`: GET and POST `/messages`, using your existing portal session.
- `buildExportDownloadRouter()`: GET `/:token`. This route is public and must be rate-limited.

Errors are returned as `{ error: { code, message, details? } }` with no stack traces. Cross-tenant IDs return 404, not 403.

## 6. Frontend

The feature folder plugs into your existing navigation and request detail page:
- `DsrOverviewDashboard`: SLA tiles that double as filters, plus stage and "assigned to me" filters, overdue rows, escalation flags and paging.
- `DsrWorkspace`: deadline meter, stage actions with blockers explained, and the Tasks, Discovery, Fulfillment, Approvals, Evidence, Messages and Audit tabs.

Styling uses `--dsr-*` tokens mapped to your design tokens in one block at the top of `dsr-workflow.css`. The UI hides actions the user can't take, but the server remains the authority.

The communication composer makes visibility explicit. Internal notes show a dashed, warning-tinted surface labeled "Only your team sees this". Messages to the requester show an accent border labeled "The requester will see this message". Delivery state is shown honestly, e.g. "Visible in portal only. No email channel is configured."

## 7. Security assessment

| Requirement | Implementation |
|---|---|
| Tenant isolation / RLS | `FORCE ROW LEVEL SECURITY` + USING/WITH CHECK on all 13 tables; transaction-local tenant variable; explicit org filters in every query |
| RBAC, server-side | permission check in every service function, before any data access |
| Separation of duties | domain rules + service lookups of preparer/reviewer/uploader; UI mirrors |
| Input validation | strict Zod schemas; DB CHECK constraints as second line |
| Evidence security | type allowlist + magic-byte sniffing + extension match; 25 MB cap; AES-256-GCM at rest; storage root refuses public/static dirs; server-generated keys; SHA-256 verified on every read; `nosniff`, sandbox CSP, `no-store` on downloads |
| Exports | require approved final response + file-specific EXPORT_RELEASE approval; token stored as hash; expiry, download cap, revocation; uniform 404 |
| Deletions | require ERASURE_EXECUTION approval + erasure.confirm permission; recorded as human attestation |
| Requester visibility | visibility forced by message kind; subject DTO allowlist strips staff IDs; reviewer notes restricted even internally |
| Audit | same-transaction writes; DB trigger blocks UPDATE/DELETE/TRUNCATE; hash chain + verify endpoint; metadata sanitizer strips personal data |
| Logging | error handler returns codes only; services log nothing containing request content |

## 8. Test results

| Suite | Result | Environment |
|---|---|---|
| Backend unit (SLA, overdue, transitions, approvals, SoD, visibility, sanitization, evidence policy, encryption, audit chain) | 61 / 61 pass | Node 20, Vitest |
| Database security (`rls.db.test.ts`) | 14 / 14 pass | PostgreSQL 16, non-superuser role |
| Mutation check: RLS disabled on one table | 8 tests correctly fail | confirms the tests detect regressions |
| Test-DB guard | refuses DB names not ending in `_test` or equal to `DATABASE_URL` | |
| Frontend UI (`components.test.tsx`) | 8 / 8 pass | jsdom |
| `tsc --strict` backend (against generated Prisma types) and frontend | 0 errors | |
| Prisma schema validation | valid | Prisma 5.22 WASM validator |
| `workflow.e2e.test.ts` (full lifecycle via services + Prisma) | **written, type-checked, not executed** | needs the Prisma query engine |

The database tests ran on DDL derived from the schema, equivalent in table and column naming to Prisma's output. Re-run them against the real migration output from `prisma migrate`.

Commands:

```bash
cd backend && npx vitest run tests/unit
DSR_TEST_DATABASE_URL=postgresql://<app_role>:<pw>@localhost/consentos_dsr_test npx vitest run tests/integration
cd frontend && npx vitest run
```

Dependencies:
- Backend: `zod`, `multer`, `express`, `@prisma/client`; dev `vitest`, `pg`.
- Frontend: dev `vitest`, `jsdom`, `@testing-library/react`.

## 9. Known limitations

- **Unverified assumptions:** Phase 1 assumptions (section 1) are not verified against your code.
- **No subject email delivery:** `subjectNotifier` defaults to `NOT_CONFIGURED`, so messages are visible in the portal only.
- **No automated discovery or deletion:** both are manual, attested records.
- **Notifications send in-transaction:** they go out inside the database transaction; use an outbox for high volume.
- **UTC deadlines:** dates are computed in UTC with configured holidays; per-org time zones are not applied.
- **Local storage:** the bundled evidence storage uses the local filesystem; use an S3/KMS implementation of `EvidenceStorage` in multi-instance deployments.
- **Audit chain throughput:** writes are serialized per org by an advisory lock, which may cap throughput for very high-volume tenants.
- **User ID fields:** the frontend uses plain user-ID inputs for assignees and approvers; replace them with your user picker.
- **Soft-deleted evidence:** bytes are kept, and no retention purge job is included.

## 10. Remaining tasks

1. Confirm the section 1 assumptions and adjust the adapters.
2. Merge the schema and generate the migration as in section 4; re-run `rls.db.test.ts` and `workflow.e2e.test.ts` on a test database.
3. Register the `privacy.dsr.*` permissions in RBAC and assign them to roles.
4. Configure SLA policies per request type and jurisdiction with your legal team.
5. Wire `staffNotifier`, then `subjectNotifier` once delivery is tested.
6. Schedule `runSlaSweep()` (e.g. every 15 minutes) and rate-limit the public export route.
7. Set `DSR_EVIDENCE_DIR` (private, absolute) and `DSR_EVIDENCE_KEY` (32-byte base64) from your secrets manager, or swap in object storage.
8. Map the CSS tokens to the ConsentOS design system and replace the ID inputs with pickers.
9. Add an evidence retention and purge job, and an outbox for notifications.
