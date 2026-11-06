> **SUPERSEDED (2026-11-07).** This document describes the pre-integration state. The DSR module is now integrated, mounted and tested. See [`docs/dsr/README.md`](docs/dsr/README.md) for current status, and do not follow the instructions below.

# ConsentOS DSR Integration Delivery

## What is included

This delivery is based on the uploaded `ConsentOS_Latest.zip` source tree. It preserves the existing ConsentOS application and the existing DSR workflow module. No existing source files were deleted.

## Important status

This is a **complete source bundle**, not a claim that DSR is already production-integrated. The source review found that the DSR backend still has its own Prisma integration and tenant helper, while ConsentOS uses `apps/api/src/database` and the RLS setting `app.current_org_id`. The DSR module also expects a `DataSubjectRequest` model that is not defined in its own Prisma schema. The existing ConsentOS model is `PrivacyRequest`.

It would be unsafe to auto-apply a speculative migration or bulk-rewrite every DSR service without a compile/test cycle. For that reason, this package deliberately does not enable the subject portal, public export download, or in-memory evidence upload routes in the ConsentOS API.

## Verified source facts

- ConsentOS has `PrivacyRequest` in `apps/api/prisma/schema.prisma` and SQL table `privacy_requests`.
- ConsentOS has identity verification attempts and decisions in existing privacy migrations.
- ConsentOS database exports `Db`, `TenantTx`, and `withTenant` from `apps/api/src/database/index.ts`.
- ConsentOS tenant context uses `app.current_org_id` and `app.current_user_id`.
- ConsentOS privacy routes already use JWT authentication, `orgContext`, and privacy permission middleware.
- The DSR module currently imports Prisma types from `@prisma/client` and uses `app.current_organization_id` in its own tenant helper.
- The DSR Prisma schema references `DataSubjectRequest` but does not define that model.

## Before enabling DSR routes

1. Move or include the DSR backend source under the API TypeScript build boundary, or explicitly configure the build to compile it.
2. Replace the standalone DSR Prisma client with the ConsentOS generated Prisma client types.
3. Refactor tenant helper calls so staff actions pass both `organizationId` and authenticated `userId` into ConsentOS `withTenant`. Background jobs must use a deliberately scoped system context.
4. Implement a `PrivacyRequest` adapter with an explicit mapping for request types. Do not silently map unsupported ConsentOS request types.
5. Reuse the existing identity-verification tables and enforce the verification decision/expiry checks before sensitive fulfillment.
6. Add DSR tables using snake_case names, composite tenant foreign keys, `app.current_org_id()` RLS policies, and append-only audit triggers.
7. Add granular DSR permission checks for every route/action. Do not grant erasure/export approval permissions to all organization administrators by default.
8. Replace in-memory evidence storage with a private object store, malware/content validation, short-lived authorized downloads, encryption, and audit logging.
9. Integrate the SLA sweep with the application's job runner and verify idempotency and tenant scoping.
10. Run Prisma generation, migrations on a disposable database, TypeScript build, unit/integration tests, cross-tenant negative tests, and security review before deployment.

## Local startup

Use the repository's existing development instructions in `README.md`. Do not run the DSR manual SQL migration or permission migration without reviewing and adapting it to the ConsentOS schema and RLS conventions.

## Security warning

Do not expose DSR routes in production until the items above are implemented and tested. In particular, do not mount the subject portal or public export-download router just because those router factories exist.
