# Changelog
All notable changes follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow SemVer.

## [Unreleased] — DSR module integration

### Added
- DSR workflow fully integrated: register, workspace (tasks, discovery, approvals, fulfillment, communication,
  evidence, audit), SLA policy admin, reports + PII-free CSV, subject portal (`/portal`), SLA worker
  (`worker:dsr-sla`), staff and subject email, OpenAPI for 52 DSR operations.
- Migration `202611070001_dsr_runtime_access` (grants, sweep definer function, portal tokens).
- `.env.example`.

### Fixed
- DSR tables had no grants for the app role (every DSR call failed).
- Identity-verification review always returned 500 (row lock without UPDATE privilege).
- Evidence upload rejected by the JSON-only middleware (415).
- Export tokens written to logs; emails sent inside DB transactions; audit-chain ordering; approval/grant races.
- E2E config missing required DSR variables; global preview stylesheet and external font request.

See `docs/dsr/` for details.

## [Unreleased]

## [0.1.0] - 2026-11-03 (Phase 1: SaaS foundation)
### Added
- Phase 1.10: ASVS L2 self-review; password change while signed in; strict CSP for the web app; security-checklist evidence check in `pnpm verify`.
- Phase 1.9: web app (auth, MFA, organizations, members, invitations, roles, audit ledger, account security) with Playwright end-to-end tests and a CI e2e job.
- Phase 1.8: OpenAPI 3.1 at /api/v1/openapi.json (non-production), generated from validation schemas, with a route/spec contract test.
- Phase 1.7: tamper-evident audit log (hash chain per organization), audit of all organization actions, list/verify/CSV export endpoints.
- Phase 1.6: organizations, members, email-bound invitations, custom roles, permission middleware with versioned Redis cache, anti-escalation; HOSTING.md, scripts/generate-env.sh, scripts/setup-db.sh.
- Phase 1.5: TOTP multi-factor authentication (enrolment, challenges, replay protection, recovery codes, regenerate, disable), AES-256-GCM secret storage, RFC-verified TOTP implementation.
- Phase 1.4: authentication API (register, verify, login, refresh rotation with reuse detection, logout, password reset, sessions, login history), Ed25519 access tokens, Argon2id with pepper, Redis rate limiting, progressive lockout, CSRF protection, email transports, migration 0003 platform reader role.
- Phase 1.3: Prisma 7 schema (17 tables), hand-written SQL migrations with RLS, grants, append-only/invariant triggers; tenant-scoped `withTenant`/`withUser`; migration runner compatible with Prisma's ledger; seed (42 permissions, 4 plans); UUIDv7; isolation, coverage, trigger, migration and drift test suites; ADR-0006.
- Phase 1.2: Express 5 API skeleton - Zod-validated config, RFC 9457 errors, allow-list request logging, CORS allow-list, security headers, JSON-only bodies, health/readiness, graceful shutdown.
- Phase 1.1: custom ESLint module-boundary rule, shared Zod validation package, Vitest, Prettier, CI workflow (SHA-pinned actions, gitleaks, audit, actionlint), single-source database role SQL.
- Phase 0: monorepo skeleton, shared permission catalogue, architecture docs, ER diagrams, ADRs 0001–0005, RLS spike, Phase 1 plan, local docker-compose.

### Fixed
- `db:seed` now builds workspace dependencies and generates the Prisma client first (found by fresh-host test).

### Security
- Org routes authorize before validating input; authentication scoped to module paths.
- Platform reader restricted by RESTRICTIVE policies after a test reproduced tenant-context spoofing.
- Upgraded Zod 3.23.8 → 4.6.7 (high: memory exhaustion on oversized input), Vitest 2.1.5 → 5.0.5 and Vite 5 → 7.3.7 (critical/high in test tooling), ESLint 9.15 → 9.39.5.
- Tenant read policies now see exactly one tenant inside tenant transactions (ADR-0002 refinement).
