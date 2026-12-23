# Running the API tests

Unit tests need nothing else: `pnpm test` in `apps/api`.

Integration tests need PostgreSQL 16 and Redis, and a database named `consentos_test`. The suite refuses to run against any other database name, because it migrates and seeds the one it is given.

1. Create the roles (same SQL as local development): `infrastructure/docker/postgres-init/roles.sql.in`, run against a database called `consentos_test`.
2. Set these variables. They are test-only values; never use a real database.

| Variable | Role | Used for |
| --- | --- | --- |
| `DATABASE_MIGRATION_URL` | `consentos_owner` | migrations, seeding, setting a test plan |
| `DATABASE_URL` | `consentos_app` | the API's own role, subject to row-level security |
| `DATABASE_PLATFORM_READER_URL` | `consentos_platform_reader` | platform-level security events |
| `DATABASE_SUPERUSER_URL` | `postgres` | proves that tampering by a superuser is detected |
| `REDIS_URL` | | rate limits and sessions |

The owner role needs `CREATEDB` (the migration test builds a fresh database).

3. Run `pnpm test:integration`.

Organizations created by tests start on a small trial plan, and plan limits are enforced in the database. Tests that need more members or custom roles call `grantPlan(orgId)` from `tests/helpers/fixtures.ts`, which sets the Business plan as the operator would.

When a migration adds a table, `rls-coverage.test.ts` fails until the table is classified there. That is intended: it forces a decision about tenancy and access.
