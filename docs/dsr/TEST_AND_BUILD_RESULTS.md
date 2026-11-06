# Test and Build Results

Environment: Node 22.23.4, pnpm 9.15.0 (`--frozen-lockfile`), PostgreSQL 16 with the project's three
roles (owner / app NOBYPASSRLS / platform reader), Redis 7, Chromium 153 (`@sparticuz/chromium`) against
`vite preview` (production build with the production CSP) and the compiled API (`dist/server.js`).
All databases were disposable and local to the build sandbox. **No customer environment, production
configuration or running service was touched; no migration was applied anywhere except disposable test DBs.**

## Summary

| Check | Before (baseline) | After (final) |
|---|---|---|
| `pnpm verify` (lint + build + typecheck + test + security checklist) | lint failed (2 errors) | **pass** |
| API typecheck (dev + build configs) | 0 errors | 0 errors |
| API unit tests | 203 / 203 | **210 / 210** |
| API integration tests (real Postgres + Redis) | 190 / 197 | **256 / 257** |
| Web typecheck / lint / build | pass / pass / pass | pass / pass / pass |
| Web unit tests | 7 / 7 | **11 / 11** |
| Browser e2e: DSR journey (new) | — | **1 / 1 pass, 0 CSP violations** |
| Browser e2e: Phase 1/2 (existing) | could not start (missing env) | 5 / 7 — identical to baseline (see below) |
| Migration upgrade path (previous release → new) | — | **pass (11 checks)** |
| `pnpm audit --prod` | — | 1 moderate (dev tooling only) |
| Secret scan of packaged files | — | no real secrets (CI throwaway DB passwords noted) |

## Remaining failures (all pre-existing, none in DSR code)

1. `schema-drift.test.ts › every modelled relation has a matching foreign key` — only Phase 5 compliance
   and cookie-scan relations; zero DSR entries.
2. Browser e2e `phase1 › two-step sign-in` and `phase2 › website and purposes` — fail **identically on the
   untouched baseline** (verified in a separate git worktree built from the original sources).

## Integration test coverage added (`apps/api/tests/integration/dsr-workflow.test.ts`)

SLA policy RBAC; identity gate (409 → independent review → 201, idempotent start); cross-tenant 404 via both
organizations; task assignment email after commit; discovery gate; multipart only on the evidence route;
content sniffing; encrypted round-trip download with sandbox CSP; reviewer independence; SoD for requester
and reviewer; viewer 403; decision notification; cancel-after-decide 409; export release requires approval;
subject notice without token; delivery status SENT; portal invite/code/session; wrong-code counter; single-use
challenge; forged org prefix 401; revoke ends session; lockout after 5 attempts; completion stops SLA (MET);
token download + tampered token 404; audit chain valid with expected actions and no PII; summary report;
CSV without PII; member approval capabilities; concurrent SLA sweeps produce exactly one escalation;
stakeholder email.

Also updated to reflect the real schema (previously stale since Phase 3): table/RLS counts, RLS table
classification (all 50 tenant tables, append-only and no-hard-delete invariants now include DSR tables),
OpenAPI permission format, schema-drift type mapping (VarChar/Char/SmallInt/arrays).

## How to reproduce

```bash
pnpm install --frozen-lockfile
pnpm verify
# integration (requires disposable consentos_test DB with roles from infrastructure/docker/postgres-init)
export DATABASE_MIGRATION_URL=postgresql://consentos_owner:...@localhost:5432/consentos_test
export DATABASE_URL=postgresql://consentos_app:...@localhost:5432/consentos_test
export DATABASE_SUPERUSER_URL=postgresql://postgres:...@localhost:5432/consentos_test
export DATABASE_PLATFORM_READER_URL=postgresql://consentos_platform_reader:...@localhost:5432/consentos_test
export REDIS_URL=redis://localhost:6379
pnpm --filter @consentos/api test:integration
# browser e2e (after a fresh migrate + seed of the same DB)
pnpm --filter @consentos/api build && pnpm --filter @consentos/web build
CHROMIUM_PATH=/path/to/chromium pnpm --filter @consentos/web exec playwright test e2e/dsr.spec.ts
```

Note for offline builds: if `binaries.prisma.sh` is unreachable, `PRISMA_SCHEMA_ENGINE_BINARY=/bin/true`
lets `prisma generate`/`validate` run (they use WASM); `prisma migrate` still needs the real engine — the
project's own `pnpm --filter @consentos/api db:migrate` (pg-based) does not.
