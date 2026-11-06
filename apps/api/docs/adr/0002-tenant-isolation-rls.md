# ADR-0002: Tenant isolation — membership checks + tenant-scoped transactions + forced RLS

**Status:** Accepted (verified by spike) · **Date:** 2026-11-03

## Context
A cross-tenant leak is the most damaging failure for a privacy product. Application-level `WHERE organization_id = ?` alone fails on a single forgotten filter. Prisma has no native RLS support.

## Decision
1. Authorize every org-scoped request against a DB-loaded membership.
2. All tenant data access via `withTenant(ctx, fn)`: a Prisma interactive transaction whose first statement is `SELECT set_config('app.current_org_id', $orgId, true)`.
3. Every tenant-owned table: `ENABLE` + `FORCE ROW LEVEL SECURITY`, policy `organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid` for `USING` and `WITH CHECK`.
4. API connects as non-owner `consentos_app`; migrations as `consentos_owner`. RLS policies live in hand-written SQL inside Prisma migrations.
5. Composite FKs `(organization_id, parent_id)` → parent `UNIQUE (organization_id, id)`.

## Verification
`spikes/0001-rls-spike.sql` + `0001-rls-assert.sql`, PostgreSQL 16.15, run as `consentos_app`: 7/7 pass — fail-closed with no context; own-rows-only; cross-tenant INSERT, UPDATE and re-parenting blocked; context does not leak past COMMIT; app role cannot disable RLS.

## Consequences
+ A missing app-level filter returns nothing rather than leaking.
− Every tenant query runs inside a transaction (one extra round trip for `set_config`). Acceptable; to be measured in Phase 8 load tests.
− Background jobs must explicitly enter tenant context per job; cross-tenant platform analytics use a separate, audited `consentos_reporting` role with read-only access to aggregate views only.
− Superuser/owner sessions bypass nothing thanks to FORCE, but a PostgreSQL superuser still can; production has no superuser credentials outside break-glass.

## Refinement (2026-11-03, Phase 1.3): one tenant per transaction

Integration tests found a flaw in the first policy set. Read policies on `memberships`, `roles` and `organizations` allowed "current org **or** rows of orgs the user belongs to", and that OR also applied **inside** a tenant transaction. A multi-org user's `findFirst({ where: { userId } })` inside `withTenant(orgB)` returned their org A membership. No data leaked (the rows were the user's own), but services could silently act on the wrong tenant.

**Invariant now enforced:** inside `withTenant`, exactly one tenant is visible. Cross-org visibility (the organization switcher) exists only in `withUser` transactions, where no tenant context is set. Each permissive clause is guarded with `app.current_org_id() IS NULL`. Test: `tenant-isolation.test.ts › one tenant per transaction`.

**Organization creation under RLS:** the org UUID is generated client-side (UUIDv7) and set as the tenant context *before* the INSERT, so `INSERT … RETURNING` passes the read policy. The insert policy also requires `created_by = current user`.

**Mutation testing:** disabling RLS on one table and dropping one composite FK made 6 of 22 isolation tests fail, across reads, IDOR, writes, the FK, no-context access and member visibility.
