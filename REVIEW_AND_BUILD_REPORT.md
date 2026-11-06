# ConsentOS Review & Build Candidate Report
Date: 2026-11-06
Input: ConsentOS_Latest_DSR_Build(1).zip

## Executive summary
The uploaded source contains a substantial ConsentOS application and DSR workflow implementation. The DSR work is partially integrated, but this is not yet a verified production build. The source tree was reviewed statically; dependencies could not be installed in this environment because the package manager download from the npm registry failed due to DNS/network unavailability.

## What is present
- pnpm monorepo with `apps/api`, `apps/web`, SDK packages and shared packages.
- Existing privacy request workflow and identity verification in the API.
- DSR workflow module under `modules/dsr-workflow`.
- ConsentOS adapter at `apps/api/src/modules/privacy/dsr-consentos-adapter.ts`.
- DSR database models in `apps/api/prisma/schema.prisma` (including workflow, approval, task, evidence, export grant, reminder and audit entities).
- Prior security assessment records 144 API unit tests passing, 11 authorization tests passing, shared-types build, API build, TypeScript validation and ESLint. This is historical evidence from the included report, not a fresh execution in this environment.

## Blocking findings
1. DSR module is outside the pnpm workspace globs (`apps/*`, `packages/*`) and outside the API build boundary (`apps/api/tsconfig.build.json` includes only `src`).
2. The DSR integration adapter imports implementation/types from `../../../../../modules/dsr-workflow/...`, which is outside the API `rootDir` (`src`). It is not currently wired into the active privacy router.
3. Existing API privacy routes use authenticated JWT middleware, organization context and privacy permissions. Keep that as the enforcement boundary.
4. The adapter's `listActiveOrganizationIds()` returns an empty list. Consequently, an SLA sweep wired to it would not process tenants. A privileged, explicitly scoped job context is still required.
5. Subject portal and public export-download endpoints are not mounted. Keep them disabled until dedicated authentication, rate limiting, download authorization, expiry, and audit tests are complete.
6. Evidence storage is injected as an interface; no production encrypted object-storage implementation is configured in the adapter. Do not enable evidence upload without private storage, malware/content validation, encryption, retention and audited retrieval.
7. The adapter accepts only the explicit DSR request type allowlist. Verify that the ConsentOS `PrivacyRequest.request_type` enum values and DSR workflow types map exactly; reject unsupported values rather than coercing them.
8. Identity verification checks the latest verification decision and expiry. Add tests for missing, rejected, expired, and superseded verification records before allowing fulfillment.

## Security-critical finding: exposed development credentials
The uploaded archive contains `.env.backup-*` files with populated database credentials and application secrets, including signing/encryption/pepper material. These files are deliberately excluded from this build candidate.
- Treat every populated secret in those backups as compromised if it was ever used outside a disposable local environment.
- Rotate JWT signing keys, password pepper, MFA encryption key, subject reference key, integration encryption key and database credentials as applicable.
- Remove secret-bearing backups from source control and shared archives. Keep only `.env.example` with placeholders.
- Do not deploy using any values from those backups.

## Build execution
- Node.js v22.16.0 is available.
- `pnpm` was not installed. Corepack attempted to download pnpm 9.15.0, but registry access failed with `EAI_AGAIN registry.npmjs.org`.
- Therefore dependency installation, a fresh compile, lint, and test run could not be completed here.
- No database migration was run and no production routes were enabled.

## Recommended next implementation sequence
1. Move the DSR workflow source into `apps/api/src/modules/dsr-workflow` (or create a dedicated workspace package and declare it correctly); update imports and TypeScript boundaries.
2. Add a dedicated ConsentOS DSR router factory that mounts only staff workflow routes behind `authenticate`, `orgContext`, and granular DSR permission checks.
3. Use the existing `PrivacyRequest` and identity verification records through the adapter; document and test the enum mapping.
4. Implement least-privilege permissions for view, triage, verify, fulfill, approve erasure, approve export, and download evidence. Require separation of duties for destructive/export approvals.
5. Implement a tenant-scoped job runner for SLA processing. Do not use an empty tenant enumerator or a global unscoped DB client.
6. Implement private encrypted object storage for evidence and exports; short-lived, one-time or tightly scoped download grants; malware/content checks; audit events.
7. Add unit tests, API authorization tests, RLS/cross-tenant negative tests, identity-verification tests, approval separation tests, export-download expiry tests, and SLA idempotency tests.
8. Run `pnpm install --frozen-lockfile`, `pnpm verify`, and disposable-DB integration tests in the developer environment; review and deploy migrations only after backup and approval.

## Release decision
**Build candidate only — not production-ready.** The archive is a sanitized source snapshot with this review report. It is not represented as a compiled or deployed application.
