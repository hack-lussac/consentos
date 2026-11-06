# Phase 1 — SaaS Foundation: Execution Plan

Goal: a working, tested foundation where a user can register, verify email, log in with optional MFA, create an organization, invite a colleague with a role, and every action is authorized, tenant-isolated and audited — with automated proof of each.

Each step ends with a **gate**: listed tests passing locally against real PostgreSQL 16 + Redis 7, and `DEVELOPMENT_PROGRESS.md` updated. No step is marked done on code alone.

## Step 1.1 — Tooling & workspace
- `packages/tsconfig`, `packages/eslint-config` (incl. `eslint-plugin-boundaries`, `no-restricted-imports` to forbid `@prisma/client` outside `database/`), Prettier, Vitest config, `packages/validation` (shared Zod).
- `docker-compose.yml`: postgres 16, redis 7, mailpit; init SQL creating `consentos_owner` / `consentos_app` roles.
- GitHub Actions `ci.yml`: install → lint → typecheck → unit → integration (service containers) → gitleaks → `pnpm audit --prod`.
- **Gate:** `pnpm lint && pnpm typecheck && pnpm test` green on an empty test suite; CI workflow valid (`actionlint`).

## Step 1.2 — API skeleton
- Express app factory (`createApp(deps)` for testability), config loader with Zod-validated env (fail fast on missing secrets), pino logger with redaction paths, request ID middleware, helmet, CORS allow-list, body limits, central error mapper (`AppError` hierarchy → RFC 9457 problem+json), `/health/live` + `/health/ready` (DB + Redis).
- **Gate:** tests for error mapping (no stack leak), CORS rejects unknown origin, oversized body → 413, readiness fails when DB down.

## Step 1.3 — Database & tenant context
- Prisma schema for Phase 1 tables (DATABASE_SCHEMA.md §1) + `subscriptions` stub (every org gets `free`).
- Migration `0001_init` (Prisma) + `0002_rls` (hand-written SQL): RLS policies, grants for `consentos_app`, append-only triggers on `audit_logs`, `security_events`, `login_events`; last-admin guard trigger.
- `database/tenant.ts`: `withTenant({orgId, userId}, fn)` and `withUser(userId, fn)`; Prisma client created from `DATABASE_URL` (app role).
- Seed: permissions catalogue, plans, a dev super-admin only when `NODE_ENV=development`.
- **Gate:**
  - Integration: RLS meta-test — every table with `organization_id` has `relrowsecurity` and `relforcerowsecurity` true and ≥1 policy (queried from `pg_class`/`pg_policies`).
  - Integration: two-tenant isolation suite on `roles`, `memberships`, `invitations`, `audit_logs` via `TenantDb`.
  - Integration: app role cannot UPDATE/DELETE `audit_logs`; last-admin trigger blocks removal of final admin.

## Step 1.4 — Authentication
- Register, verify email, login, logout, refresh (rotation + reuse detection + concurrency grace), forgot/reset password, session list/revoke, login history, account lockout with backoff, suspension check on every refresh.
- Argon2id via `argon2` (native); tokens via `jose`; email via `EmailTransport` interface (`console`/`mailpit` locally, SES adapter stub with real SDK call behind config).
- Rate limits (Redis): login per IP+email, forgot-password per email, refresh per session.
- **Gate (unit + Supertest integration):** registration validation; no user enumeration (identical response + similar timing for unknown email on login and forgot-password); expired/used verification tokens rejected; refresh rotation issues new token; **replaying a rotated refresh token revokes the family**; parallel refresh within grace window does not; reset revokes all sessions; suspended user cannot refresh; access token rejected after 15 min (fake timers); cookie flags `HttpOnly; Secure; SameSite=Strict; Path=/` and `__Host-` prefix asserted.

## Step 1.5 — MFA
- TOTP setup (secret encrypted, otpauth URI + QR rendered client-side), confirm with code, recovery codes (shown once), login challenge flow, disable MFA (requires password + code), replay protection (reject same TOTP step twice).
- **Gate:** login with MFA requires challenge; challenge token cannot be used as an access token; reused TOTP code rejected; recovery code single-use; disabling MFA emits security event.

## Step 1.6 — Organizations, memberships, invitations, RBAC
- Endpoints per master prompt §20 (Organizations), plus `/roles` CRUD for custom roles, `/organizations/:id/invitations/:token/accept`.
- `orgContext` + `requirePermission` middleware; permission cache in Redis with invalidation on membership/role change.
- **Gate (security suite):** IDOR — user of org A gets 404 (not 403, to avoid existence disclosure) for every org B resource route; viewer cannot invite/change roles; admin cannot escalate a custom role beyond own permissions; cannot accept an invitation addressed to another email; removed member's next request fails within cache TTL (and immediately when cache invalidated); last admin cannot leave/demote.

## Step 1.7 — Audit logging
- `AuditWriter` (in-transaction, hash-chained per org with `seq` under row lock), wired into all Phase 1 mutations and auth events; `GET /audit-logs` with filters + cursor pagination; chain verification utility + test.
- **Gate:** every mutating Phase 1 endpoint produces exactly one audit row (table-driven test over a route manifest); no secrets in metadata (assert redaction); tampering with a row's metadata is detected by verifier.

## Step 1.8 — OpenAPI
- Zod → OpenAPI 3.1 via `@asteasolutions/zod-to-openapi`; Swagger UI at `/api/docs` in non-prod only.
- **Gate:** spec generated in CI and validated; contract test asserts every registered route is documented.

## Step 1.9 — Web app (auth & org screens)
- Vite + React + TS + Tailwind + shadcn/ui; layouts (public, app shell with sidebar, top bar, org switcher, breadcrumbs, dark/light); pages: login, register, verify-email, forgot/reset, MFA setup/challenge, dashboard shell (empty states, no fake metrics), organizations list/create, members, invitations, roles, sessions, audit log viewer.
- API client with in-memory access token + single-flight refresh.
- **Gate:** Vitest component tests for forms/validation; Playwright E2E: register → verify (via mailpit API) → login → create org → invite user → second user accepts → assign role → viewer cannot see invite button *and* direct API call returns 403.

## Step 1.10 — Phase review
- Update SECURITY_CHECKLIST.md items for Phase 1 with evidence links (test names); OWASP ASVS L2 V2/V3/V4 self-review; dependency audit; update ARCHITECTURE.md with any deviations; tag `v0.1.0-phase1`.

## Out of scope for Phase 1 (explicitly)
SSO/SAML, billing provider calls, AWS deployment (Terraform module skeletons only), passkeys, multi-region directory.

## Environment notes
The Claude sandbox used for development has Node 22, PostgreSQL 16 and Redis 7 installed natively but **no Docker**. Integration tests therefore run against the native services here; `docker-compose.yml` is provided for developer machines and CI service containers, and will be validated in CI rather than in this sandbox.
