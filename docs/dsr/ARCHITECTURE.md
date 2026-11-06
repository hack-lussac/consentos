# DSR Module — Architecture and Implementation

Status: implemented and integrated into the ConsentOS API and web app. See `IMPLEMENTATION_INVENTORY.md`
for exactly what is complete and what remains, and `TEST_AND_BUILD_RESULTS.md` for evidence.

## 1. Where the code lives

| Layer | Path |
|---|---|
| API composition (mounting) | `apps/api/src/routes/api.ts` |
| Runtime wiring shared by API and worker | `apps/api/src/modules/privacy/dsr-runtime.ts` |
| ConsentOS adapter (DB, RBAC, email) | `apps/api/src/modules/privacy/dsr-consentos-adapter.ts` |
| Domain rules (pure, unit-tested) | `apps/api/src/modules/privacy/dsr-workflow/domain/` |
| Services (transactions, authorization) | `apps/api/src/modules/privacy/dsr-workflow/services/` |
| Infrastructure (tenant tx, audit chain, storage, notify) | `apps/api/src/modules/privacy/dsr-workflow/infra/` |
| HTTP routes and schemas | `apps/api/src/modules/privacy/dsr-workflow/http/` |
| OpenAPI registry | `apps/api/src/modules/privacy/dsr-openapi.ts` |
| SLA worker | `apps/api/src/modules/privacy/dsr-sla-worker-main.ts`, `dsr-workflow/jobs/slaSweep.job.ts` |
| Migrations | `apps/api/prisma/migrations/2026110600{02,03}_*`, `202611070001_dsr_runtime_access` |
| Web: staff UI | `apps/web/src/pages/dsr.tsx`, `apps/web/src/features/dsr/` |
| Web: subject portal | `apps/web/src/pages/portal.tsx` (route `/portal`, public) |

`modules/dsr-workflow/` at the repository root is the original standalone module. It is **not built or
used**; the integrated copy under `apps/api/src/modules/privacy/dsr-workflow/` supersedes it. It is kept
only for history (see `modules/dsr-workflow/DEPRECATED.md`).

## 2. Integration with ConsentOS (no parallel systems)

- **Data model**: DSR rows attach to the existing `privacy_requests` table through composite
  `(organization_id, request_id)` foreign keys. There is no second request table.
- **Identity verification**: reuses `privacy_identity_verification_attempts/decisions`. A workflow
  cannot start unless the *latest* attempt is `VERIFIED` and unexpired.
- **Tenancy**: every DSR transaction goes through ConsentOS `withTenant(db, {organizationId, userId})`,
  which sets `app.current_org_id` / `app.current_user_id` transaction-locally. RLS (FORCE) on every DSR
  table enforces isolation; services also filter by `organizationId` (defence in depth).
- **Authentication**: staff routes are mounted behind the existing JWT `authenticate` and `orgContext`
  middleware (non-members get 404). The subject portal has its own credential (section 5).
- **Authorization**: granular permissions from the shared catalogue (`packages/shared-types`) resolved
  live from the database on every request. Each service call re-checks the permission it needs.
- **Email**: the existing `EmailSender` (console / capture / Resend) with four new templates.
- **Request types**: `ACCESS, DATA_PORTABILITY, RECTIFICATION, ERASURE, RESTRICTION, OBJECTION, GRIEVANCE`.
  `NOMINATION` and `OTHER` are never coerced; they stay in Privacy Operations.

## 3. Workflow

```
INTAKE_VERIFIED ─▶ DISCOVERY ─▶ FULFILLMENT ─▶ PENDING_APPROVAL ─(approve)─▶ APPROVED ─(completion notice)─▶ RESPONDED ─▶ CLOSED
      │                │  ▲            │              (reject)──▶ FULFILLMENT
      │                ▼  │            ▼
      └──────▶ AWAITING_SUBJECT_INFO (SLA clock may pause) ─▶ CLOSED (reason required)
INTAKE/DISCOVERY ─▶ PENDING_REJECTION_APPROVAL ─(approve)─▶ REJECTED ─(rejection notice)─▶ CLOSED
```

Gates enforced server-side (`domain/workflow.ts`): no open discovery tasks and at least one search
record before FULFILLMENT; no open fulfillment tasks and a reviewer-verified fulfillment before approval;
approved final response and an outcome notice before RESPONDED. APPROVED/REJECTED are reachable only via
an approval decision. Workflow updates use optimistic versioning (`version` column).

**Approvals** (`FINAL_RESPONSE, REQUEST_REJECTION, DEADLINE_EXTENSION, ERASURE_EXECUTION, EXPORT_RELEASE`)
need `dsr:approve` plus a stage permission (`dsr:approve_erasure`, `dsr:approve_export`). With separation
of duties (default on, per SLA policy) the requester, the fulfillment preparer/reviewer and, for exports,
the uploader cannot approve. Decisions use a guarded `UPDATE … WHERE status='PENDING'` so concurrent
decide/cancel cannot both win.

**Fulfillment** uses a per-type checklist. `export_prepared` and `deletion_confirmed` can only be set by
their dedicated actions (deliverable upload; deletion attestation after an approved erasure execution).
ConsentOS records deletion attestations; it does not delete data in external systems.

## 4. SLA, reminders and escalation

- Policies per request type and optional jurisdiction (`DEFAULT` fallback); calendar or business days,
  holidays, at-risk threshold, clock pause while awaiting the subject, extension limits.
- The deadline is computed from the request's receipt time; extensions require an approval and send the
  subject a generic notice (no internal justification).
- **Worker** (`pnpm --filter @consentos/api worker:dsr-sla`): every 15 minutes (configurable), or once with
  `DSR_SLA_SWEEP_ONCE=1` for cron. It obtains organization ids through the reviewed `SECURITY DEFINER`
  function `dsr_sweep_organization_ids()` (ids only), then processes each organization in its own tenant
  transaction under normal app-role RLS.
  - `pg_try_advisory_xact_lock` per organization: concurrent workers skip rather than duplicate.
  - Escalation levels 1 (at risk), 2 (overdue), 3 (>7 days overdue) are recorded once; the version-guarded
    workflow update is the idempotency claim.
  - Due reminders are claimed with `UPDATE … WHERE status='SCHEDULED'`.
  - Recipients: open-task assignees and the request assignee; if none, all `dsr:manage` holders.

## 5. Subject portal

```
staff "Invite subject" (dsr:communicate) ── email link /portal#token=<org>.<secret> (7 days, single active)
subject POST /public/v1/dsr-portal/start {invite}          ── email 6-digit code (10 min, max 5 per 15 min)
subject POST /public/v1/dsr-portal/verify {challenge,code} ── 30-minute bearer session (5 attempts)
GET /me · POST /messages · GET /downloads/:grantId · POST /logout
```

- Tokens are `<organizationId>.<256-bit secret>`; the prefix only selects tenant context. Only SHA-256
  hashes are stored (`dsr_subject_portal_tokens`).
- Wrong-code attempts are committed before the error is returned (no free retries via rollback).
- Sessions are bearer tokens held in page memory (no cookies, no web storage → no CSRF surface).
  Revoking the invitation ends its sessions immediately.
- The portal view passes through `toSubjectView`: no internal notes, reviewer notes or staff identities.
- Portal sign-in does **not** mark identity as verified; staff verification remains the gate.

## 6. Evidence and export release

- Upload: `multipart/form-data` accepted only on the evidence route (narrow exemption in `requireJson`),
  after authentication and `evidence:upload`. Max 25 MB; allow-listed types; extension must match type;
  magic-byte sniffing; filename sanitised; SHA-256 recorded.
- Storage: `EncryptedLocalStorage` — AES-256-GCM per file, server-generated UUID paths, root must be
  absolute and outside any public/dist directory, symlink-safe, 0700/0600 permissions.
- Download: audited, SHA-256 integrity check, `Content-Disposition: attachment`, `nosniff`, sandbox CSP.
- Release: requires final-response approval and an `EXPORT_RELEASE` approval for that exact file. The grant
  has TTL (1–336 h) and a download cap (1–10) counted atomically. The subject is emailed that a file is in
  their portal; the email never contains the token. A one-time token is shown to staff once for
  out-of-band delivery (`/public/v1/dsr-exports/<token>`), never stored.

## 7. Side effects after commit

`infra/tenant.ts` collects `afterCommit` hooks per transaction. Emails and notifications run only after a
successful commit; a rolled-back action never emails anyone. Subject messages are written `QUEUED` and the
hook records `SENT`/`FAILED`/`NOT_CONFIGURED` (plus an audit event). Failed deliveries can be retried from
the UI (`POST /dsr-messages/:id/resend`).

## 8. Audit

`dsr_audit_events` is append-only (no UPDATE/DELETE grant + immutability trigger) and hash-chained per
organization under an advisory lock, with monotonic timestamps so verification order is stable. Metadata
is sanitised (emails redacted; free-text fields replaced by their length). `GET /dsr-audit/verify` checks
the whole chain.
