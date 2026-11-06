> **SUPERSEDED (2026-11-07).** This document describes the pre-integration state. The DSR module is now integrated, mounted and tested. See [`docs/dsr/README.md`](docs/dsr/README.md) for current status, and do not follow the instructions below.

# ConsentOS — Source Bundle & Build/Deployment Status

This bundle contains the ConsentOS monorepo source, including the web app, API, shared packages, SDKs, DSR workflow source, infrastructure definitions, migrations, scripts, and project documentation.

## Important release status

**This is a complete source snapshot, not a verified production release.** A fresh dependency install and build were not possible in the packaging environment because Corepack could not reach `registry.npmjs.org` (DNS/network failure). Do not deploy this snapshot to production until the checks below pass.

Known blockers from the source review:

1. `modules/dsr-workflow/backend` is not included by the root pnpm workspace globs and is outside `apps/api/tsconfig.build.json`'s `rootDir: src`.
2. `apps/api/src/modules/privacy/dsr-consentos-adapter.ts` imports implementation/types from outside the API source root; the DSR router is not mounted in the active API router.
3. The DSR adapter's `listActiveOrganizationIds()` returns an empty list; no SLA sweep should be enabled until a privileged, tenant-scoped job runner is implemented.
4. Production evidence/object storage is not configured. Do not enable evidence upload until private encrypted storage, content validation, retention, and audited retrieval are implemented.
5. Subject portal and export download routes are intentionally not mounted. Keep them disabled until dedicated subject authentication, rate limiting, short-lived authorization, and audit tests exist.
6. Verify the mapping between ConsentOS `PrivacyRequest` enum values and DSR workflow request types before connecting workflow operations.

## Secrets

Secret-bearing `.env.backup*` files, database dumps, and backup folders were excluded. Use `.env.example` as a template and generate fresh secrets. Rotate any credentials that appeared in the original backup files if they were ever used outside disposable development.

## Local setup

Requirements: Node.js 22+, Corepack, pnpm 9.15.0, PostgreSQL, and Redis.

```bash
corepack enable
corepack prepare pnpm@9.15.0 --activate
cp .env.example .env
# Edit .env and provide fresh local-only secrets and service URLs.
pnpm install --frozen-lockfile
pnpm --filter @consentos/api prisma:generate
pnpm build
pnpm typecheck
pnpm test
pnpm check:security
```

Start services for local development:

```bash
docker compose up -d postgres redis
pnpm dev
```

The exact environment variables and migration workflow are documented in `.env.example`, `README.md`, `DEPLOYMENT_GUIDE.md`, `HOSTING.md`, and `apps/api/README.md`.

## Before production deployment

- Resolve the DSR workspace/build boundary and mount the DSR staff router behind existing authentication, organization context, and granular DSR permissions.
- Implement and test tenant-scoped SLA job execution; do not use an unscoped/global tenant query.
- Implement private encrypted object storage for evidence and exports.
- Complete subject-session authentication and export-download grant protections before mounting public-facing routes.
- Add and pass cross-tenant negative tests, identity verification expiry/rejection tests, approval separation-of-duties tests, SLA idempotency tests, evidence authorization tests, and download-expiry tests.
- Run migrations against a disposable database, take a backup before production migration, and complete a security review.
- Build and scan production Docker images in CI, inject secrets from a secrets manager, and verify health/readiness after deployment.

## Build verification

No fresh compile, lint, test, migration, Docker build, or AWS deployment is claimed for this bundle. The environment could not download pnpm from the npm registry.
