# ADR-0006: Hand-written SQL migrations in Prisma format, with a catalogue drift test

**Status:** Accepted · **Date:** 2026-11-03

## Context
Tenant isolation depends on objects Prisma cannot model: RLS policies, `FORCE ROW LEVEL SECURITY`, grants, append-only and invariant triggers, helper functions, composite FKs and partial unique indexes. Prisma Migrate would generate only part of the DDL and drop or ignore the rest. Separately, the Prisma schema engine binary could not be downloaded in the development sandbox (Prisma 7's client generation works offline via WASM; Migrate does not).

## Decision
1. `prisma/migrations/<timestamp>_<name>/migration.sql` files are **hand-written and authoritative**. `schema.prisma` is used to generate the client.
2. Production and CI apply them with `prisma migrate deploy`. `src/database/migrator.ts` applies the same files and records them in Prisma's own `_prisma_migrations` ledger format (SHA-256 checksum), so the two tools are interchangeable. It takes an advisory lock, runs each migration in a transaction, and refuses to proceed if an applied file has changed.
3. `tests/integration/schema-drift.test.ts` compares Prisma's DMMF against the live catalogue (tables, columns, types, nullability, enum values, FK columns and ON DELETE). It replaces `prisma migrate diff`, which would flag the intentional SQL-only objects.
4. **Migrations are immutable once shared** (merged to `main` or applied to any shared environment). Corrections are new migrations. Unshared local migrations may be edited, followed by a local database reset.

## Verification
- Runner: fresh database, idempotency, ledger format, checksum tamper refusal, full rollback of a failing migration (`migrations.test.ts`).
- Drift test was mutation-tested: an unmodelled column and a reverted ON DELETE rule were both detected with precise messages.
- **Not verified in the sandbox:** `prisma migrate deploy` compatibility. CI runs it against a fresh database on every build.

## Consequences
+ All security-relevant DDL is reviewable SQL in one place.
− Every model change needs a matching SQL change; the drift test enforces it.
− The drift test does not check indexes or check constraints; those are covered by behaviour tests where they matter.
