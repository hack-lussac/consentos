# Development Progress

Legend: ✅ done & verified by tests · 🟡 in progress · ⬜ not started · 📐 designed only

| Phase | Scope | Status |
|---|---|---|
| 0 | Environment inspection, architecture, ER design, monorepo skeleton, Phase 1 plan | ✅ |
| 1 | SaaS foundation (auth, MFA, orgs, RBAC, tenant isolation, audit, web auth screens) | ✅ Complete (v0.1.0) |
| 2 | Consent engine | 📐 |
| 3 | Cookies, banner, preference center, SDK | 📐 |
| 4 | Privacy operations & DSR | 📐 |
| 5 | Compliance management | 📐 |
| 6 | Reporting | ⬜ |
| 7 | Billing, API keys, webhooks, integrations | 📐 |
| 8 | Production readiness & AWS | 📐 |

## Phase 0 — 2026-11-03

**Environment found:** empty workspace, no existing repository. Node 22.22.2, git 2.43. Installed: pnpm 9.15.0, PostgreSQL 16.15, Redis 7 (native; Docker is not available in this sandbox).

**Delivered**
- Monorepo skeleton (pnpm workspaces), `@consentos/tsconfig`, `@consentos/shared-types` with the RBAC permission catalogue and default role grants.
- ARCHITECTURE.md, DATABASE_SCHEMA.md (6 ER diagrams), ADRs 0001–0005, Phase 1 plan with per-step test gates.
- docker-compose.yml with role-separation init script; `.env.example`; `.gitignore`.

**Verified**
- `pnpm install && pnpm -r build` succeeds.
- RLS tenant-isolation spike (ADR-0002) against PostgreSQL 16.15 as non-owner role: 7/7 assertions pass.

**Not verified / limitations**
- `docker-compose.yml` not executed (no Docker here) — to be validated in CI.
- No application code, migrations, CI workflow or tests yet; those start in Phase 1.
- Mermaid diagrams not rendered/validated in this environment.

## Phase 1 — Steps 1.1–1.3 — 2026-11-03

| Step | Status | Evidence |
|---|---|---|
| 1.1 Tooling | ✅ | Boundary lint rule (19 tests), shared validation (27), CI with SHA-pinned actions, checksum-verified gitleaks, actionlint clean |
| 1.2 API skeleton | ✅ | 38 unit tests (errors, validation, CORS, headers, request IDs, log hygiene, health, config, UUIDv7); 5 readiness integration tests; compiled server smoke test with 13 ms graceful shutdown |
| 1.3 Database & tenant context | ✅ | 2 migrations, 17 tables, 9 RLS-forced; `withTenant`/`withUser`; 68 DB integration tests (isolation, RLS/grant coverage, triggers, migration runner, schema drift) |

**Totals:** 84 unit + 73 integration = 157 tests passing against PostgreSQL 16.15 and Redis 7.

**Notable findings fixed**
- Dependency audit: 20 vulnerabilities (4 critical) reduced to 2 moderate (Zod 3→4, Vitest 2→5, Vite 7, ESLint 9.39).
- Design flaw: tenant transactions could see a multi-org user's rows in other orgs. Policies fixed; invariant documented in ADR-0002.
- `audit_logs`/`security_events` FKs defaulted to `ON DELETE SET NULL`, which conflicts with append-only. Changed to `RESTRICT`.
- UUIDv7 generator shared monotonic state process-wide. Refactored into isolated generators.

**Limitations / not verified here**
- `prisma migrate deploy` cannot run in the sandbox (engine host blocked). CI verifies it.
- Docker Compose is still unexecuted here; CI uses service containers instead.
- `pnpm typecheck`/`build` need `PRISMA_SCHEMA_ENGINE_BINARY` set to a stub in offline environments (client generation itself is offline-capable).

## Phase 1 — Step 1.4 Authentication — 2026-11-03

**Delivered:** registration, email verification (+resend), login with progressive lockout and per-IP/per-email rate limits, Ed25519 access tokens, rotating refresh tokens with reuse detection and a concurrent-refresh grace window, logout, password reset, session list/revoke, login history, per-request session validation, CSRF protection for cookie endpoints, console/capture email transports, migration 0003 (platform reader role).

**Tests:** 110 unit + 102 integration = 212 passing. New: 23 auth-primitive unit tests (incl. `alg:none`, HMAC confusion, foreign key, tampering), 27 auth integration tests.

**Mutation-tested:** disabling reuse detection, per-request session checks, CSRF, or lockout each made the suite fail (1, 4, 1 and 1 failures). Smoke-tested on the compiled server over HTTP; no secrets in logs.

**Findings fixed during this step**
- Platform-level security events (no organization) were unreadable by every role under FORCE RLS. Added `consentos_platform_reader` (migration 0003).
- A first version of that fix let the reader spoof a tenant context and read any tenant's security events and audit logs. A test reproduced the leak; RESTRICTIVE policies closed it; the coverage meta-test now requires them.

**Limitations**
- No production email transport: the API refuses to start with `NODE_ENV=production` until SES is added (fail closed).
- Accounts with MFA enabled cannot sign in until Step 1.5 (fail closed).
- Email delivery is fire-and-forget with error logging; durable delivery via the outbox is planned with the worker (Phase 1.7+).
- Login timing is equalised by a dummy Argon2 verification but not measured statistically.

## Phase 1 — Step 1.5 MFA — 2026-11-03

**Delivered:** TOTP enrolment (password re-authentication, pending secret, confirmation), sign-in challenges (5 min, single-use, 5 attempts), TOTP verification with ±1-step drift and atomic replay protection, 10 single-use recovery codes (HMAC-peppered), regeneration, disable (password + code), status endpoint, security events and emails for every MFA change; password reset revokes in-flight challenges but does not disable MFA.

**Design choice:** TOTP/HOTP/base32 implemented locally (no dependency), verified against RFC 6238 Appendix B (18 vectors, SHA-1/256/512), RFC 4226 Appendix D (10) and RFC 4648 (7). Secrets sealed with AES-256-GCM, bound to the user by associated data.

**Tests:** 142 unit + 124 integration = 266 passing. New: 32 MFA-primitive unit tests, 22 MFA integration tests.

**Mutation-tested:** removing the replay guard (2 failures), the per-challenge limit (1), the MFA branch in login (16), and the single-use claim. The claim mutation *initially survived*: the "single-use" test only exercised sequential reuse, which an earlier check already blocks. A new race test (four valid recovery codes against one challenge at once) now fails 3/3 when the claim is removed and passes 3/3 when restored. Without the claim one challenge could mint several sessions.

**Limitations**
- Platform roles (super_admin, platform_support) are not yet forced to use MFA; this is enforced when the admin console endpoints are built.
- Recovery-code depletion is logged but not yet emailed.
- No WebAuthn/passkeys (out of Phase 1 scope).

## Phase 1 — Step 1.6 Organizations & RBAC — 2026-11-03

**Delivered:** organizations (create, list, read, rename), members (list, change role, suspend, remove, leave), invitations (email-bound, single-use, 7-day, revoke), custom roles (create, edit, delete), `orgContext` + `requirePermission` middleware, Redis permission cache with per-organization version invalidation, anti-escalation rule, HOSTING.md with `generate-env.sh` / `setup-db.sh`.

**Tests:** 142 unit + 147 integration = 289 passing. New: 23 organization/RBAC integration tests, including a table-driven IDOR test over all 12 org-scoped routes.

**Mutation-tested (all caught):** permission check bypassed (2 failures), anti-escalation disabled (4), cache never invalidated (3), invitation not bound to email (1), membership lookup not filtered by user (10). The last shows RLS alone is not enough: the tenant context comes from the URL, so the membership check carries real weight.

**Fixed during this step**
- Request bodies were validated before membership/permission checks. Reordered to membership → permission → validation on every org route.
- Organization router authentication initially applied to all unmatched paths (unknown URLs returned 401). Scoped to the module's paths.
- **Fresh-host test** (new clone + empty PostgreSQL cluster, following HOSTING.md) found two real ordering bugs: `db:seed` needed the generated Prisma client and the compiled shared packages. `db:seed` now builds both first; all 10 hosting steps verified end to end.

**Limitations**
- Organization actions are not yet written to the audit log (Step 1.7).
- Invitation emails are fire-and-forget (outbox delivery later).
- Slug availability is observable (409 on a taken slug), accepted as slugs are public identifiers.
- Production hosting blocked by design until a real email transport exists (see HOSTING.md).

## Phase 1 — Step 1.7 Audit logging — 2026-11-03

**Delivered:** in-transaction audit writer with a per-organization SHA-256 hash chain (gapless sequence under a transaction-scoped advisory lock), metadata sanitiser (secret-looking keys dropped, strings/arrays/depth capped), 12 audited organization actions, list (filters + cursor), chain verification endpoint, CSV export with formula-injection protection.

**Tests:** 159 unit + 157 integration = 316 passing. New: 17 chain/redaction unit tests, 10 audit integration tests, including real tampering and deletion by a database superuser with triggers disabled; both detected and located.

**Mutation-tested (all caught):** advisory lock removed, an action not audited, metadata excluded from the hash.

**Limitations**
- An insider who rewrites the *entire* tail of the chain is not detectable from the chain alone; external anchoring (hash heads to write-once storage, ADR-0004) is planned.
- Auth events (login, MFA, password) go to `login_events`/`security_events`, not the org audit chain, because they are not organization-scoped.
- Verification loads one organization's full chain; batching is needed at very large volumes.

## Phase 1 — Step 1.8 OpenAPI — 2026-11-03

**Delivered:** OpenAPI 3.1 document generated from the routes' own Zod schemas (Zod 4 `toJSONSchema`), per-module operation registries next to the routes, `GET /api/v1/openapi.json` outside production, request schemas moved to `schemas.ts` files shared by routes and docs.

**Tests:** 159 unit + 161 integration = 320 passing. Contract test: the 36 routes registered in Express match the 36 documented operations exactly (both directions); document validated with @apidevtools/swagger-parser; every org-scoped operation documents bearer auth and its permission; spec returns 404 in production. Mutation-tested: an added undocumented route fails the build.

**Limitations**
- Response bodies are documented as generic objects (request schemas are exact). Typed response schemas come with the web app's API client (Step 1.9).
- No bundled Swagger UI: the page CSP forbids external scripts by design; use any OpenAPI viewer on the JSON.

## What remains (honest scope)

| | Scope | Notes |
|---|---|---|
| 1.9 | Web app: auth screens, MFA, org switcher, members, roles, sessions, audit viewer; Playwright E2E | Next |
| 1.10 | Phase 1 review: ASVS self-review, checklist evidence, tag v0.1.0 | |
| 2–8 | Consent engine, cookies/SDK, privacy ops & DSR, compliance, reporting, billing, AWS production | Each is a multi-step phase with its own tests |
| Prod blockers | SES email transport, external audit anchoring, platform-role MFA enforcement, Terraform | Tracked in SECURITY_CHECKLIST.md |

## Phase 1 — Step 1.9 Web app — 2026-11-03

**Delivered:** React 19 + Vite 7 + Tailwind web app: sign in (with MFA and recovery-code step), register, verify email, forgot/reset password, accept invitation (preserved through the sign-in redirect), organization list and creation, overview and rename, members (role change, remove, leave), invitations (send, revoke), roles (list, create custom role limited to your own permissions), audit ledger (plain-language entries with actor, chain verification, CSV export, pagination), account security (MFA enrolment with QR code and recovery codes, MFA disable, sessions, sign-in history). Light and dark mode; skip link; labelled inputs with linked error text; visible focus; reduced motion respected.

**Security properties:** access token in memory only; HttpOnly refresh cookie invisible to scripts; single-flight refresh; tokens read from URL fragments and removed from history; same Zod schemas as the API; UI permission checks are display-only (the API enforces).

**Tests:** 6 web unit tests (API client: no web storage, CSRF header, single-flight refresh, no retry loops, error mapping) and 6 Playwright end-to-end tests in real Chromium 153 against the built app, compiled API and PostgreSQL: register → verify → create org → invite → second user joins through the link → viewer blocked in UI and by the server (403) → role change appears in the audit ledger → chain verified → session survives reload with nothing in web storage → MFA enrolment → MFA sign-in. Stable over 4 consecutive runs.

**Found by the tests / review**
- E2E race: tests navigated before login completed (fixed in the helper).
- Two different actions both labelled "Sign out" (sign yourself out vs end another session): renamed to "End session" with a device-specific accessible name.
- Screenshot review: broken ledger rail, raw JSON details, missing actor. Redesigned to a continuous rail, plain-language details and actor names.
- Root `verify` ran typecheck before build, which fails on a fresh clone. Reordered.

**Limitations:** components are hand-written in the shadcn/ui style (the shadcn CLI's registry is unreachable here); no automated accessibility scan (axe) yet; the bundle is 172 kB gzipped (no code splitting yet); the in-sandbox E2E browser is @sparticuz/chromium from npm (CI uses Playwright's own Chromium).

## Phase 1 — Step 1.10 Phase review — 2026-11-03 — PHASE 1 COMPLETE (v0.1.0)

**Review:** OWASP ASVS 4.0.3 Level 2 self-review of the Phase 1 surface (V2, V3, V4, V5, V7, V8, V13, V14): `docs/reviews/phase1-asvs-review.md`. Every requirement is mapped to evidence (a test) or listed as an open item.

**Gaps found and closed before sign-off**
- ASVS 2.1.5: no password change while signed in. Added `POST /auth/password` and the Security page form (keeps this session, signs out others, notifies).
- ASVS 14.4.3/14.4.7: web app served without CSP. Added a strict CSP and security headers on the built app; an E2E test asserts zero violations in Chromium and fails when an inline script is injected.

**Process checks added**
- `scripts/check-security-checklist.mjs` (part of `pnpm verify`): fails if a ✅ checklist item cites no evidence or a missing file. Mutation-tested.
- Fresh-clone gate: install → build → verify from a clean `git clone` (see below).

**Totals:** 165 unit + 163 integration + 8 end-to-end = 336 tests passing.

**Open items carried into later phases** (none hidden; see the review): breached-password screening, platform-admin MFA enforcement, external audit anchoring, SES email transport, automated accessibility scan, independent penetration test.
