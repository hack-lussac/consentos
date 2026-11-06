# ConsentOS — Architecture

Status: **Draft v0.1** (Phase 0 — design). Decisions marked *(verified)* were proven against a running system; everything else is design intent and will be validated in the phase that implements it.

> ConsentOS supports privacy and compliance *activities and evidence*. It does not certify or make any organization compliant with GDPR, DPDP, CCPA/CPRA, ISO/IEC 27001, SOC 2 or any other regime. Regulatory content in the product is configurable, versioned, and must be reviewed by qualified professionals.

---

## 1. System context

```mermaid
flowchart LR
  subgraph Customers
    Admin[Org users<br/>admins, DPOs, auditors]
    Visitor[Website visitors /<br/>data subjects]
  end
  subgraph ConsentOS["ConsentOS (per region cell)"]
    Web[Web app<br/>React SPA]
    API[API<br/>Express modular monolith]
    Ingest[Public ingest API<br/>SDK + preference center]
    Workers[Workers<br/>outbox, email, webhooks, reports]
    Scanner[Cookie scanner<br/>isolated, SSRF-hardened]
    PG[(PostgreSQL<br/>RLS)]
    Redis[(Redis)]
    S3[(S3 private<br/>evidence, receipts)]
    SQS[[SQS]]
  end
  CDN[CloudFront<br/>SDK + web assets]
  Pay[Billing providers<br/>Razorpay / Stripe]
  SES[AWS SES]
  Hooks[Customer webhooks]

  Admin --> Web --> API
  Visitor --> CDN --> Ingest
  API --> PG & Redis & S3
  Ingest --> PG & Redis
  API -- outbox --> SQS --> Workers
  Workers --> SES & Hooks & S3
  Workers --> Scanner
  API <--> Pay
```

## 2. Architectural style

**Modular monolith** in one deployable API, with three runtime *roles* of the same codebase so hot paths scale independently without splitting the code:

| Runtime role | Entrypoint | Traffic | Scales on |
|---|---|---|---|
| `api` | `server.ts --role=api` | authenticated admin UI + REST API | CPU / request count |
| `ingest` | `server.ts --role=ingest` | public SDK, banner config, consent writes, preference center | consent events/sec |
| `worker` | `worker.ts` | SQS consumers: outbox relay, email, webhooks, exports, scheduled jobs | queue depth |
| `scanner` | separate image | cookie scanning (headless Chromium) | scan queue depth |

The scanner is a **separate image and ECS service** from day one, not just a role: it fetches attacker-controllable URLs and must run in its own network segment with its own IAM role (§7.4).

### 2.1 Module boundaries

Each folder under `apps/api/src/modules/<name>` owns its routes, services, repositories, validation schemas and tests. Rules, enforced by lint (`eslint-plugin-boundaries`) from Phase 1:

1. A module may import another module only through that module's `index.ts` public API (service interfaces + DTO types). No reaching into another module's repositories or Prisma models.
2. Cross-module side effects go through **domain events** written to the outbox in the same transaction (e.g. `consent.withdrawn` → notifications, webhooks, audit), never direct calls from deep inside a transaction.
3. Shared kernel (`common/`): tenant context, errors, logger, request context, pagination, audit writer, outbox writer. Nothing domain-specific.

This makes later extraction a matter of replacing an in-process interface with an HTTP/queue client.

```
auth ─┬─> users
      └─> sessions/refresh tokens
organizations ─> memberships ─> roles ─> permissions
consent ─> (websites, purposes, events, receipts) ──events──> integrations, notifications, audit
cookies ─> consent (purposes/categories)        ──jobs────> scanner
privacy ─> consent (read), notifications
compliance ─> (frameworks, controls, evidence, policies, audits, risks)
billing ─> organizations (entitlements read by everyone via EntitlementService)
audit  <── every module (append-only writer)
```

## 3. Multi-tenancy *(core mechanism verified — see ADR-0002)*

Defence in depth, three layers. Any one failing must not expose another tenant's data.

**Layer 1 — Request authorization.** `orgContext` middleware resolves the organization from the route (`/api/v1/organizations/:orgId/...` or `X-Organization-Id`), then loads the caller's **membership from the database** and their effective permissions. A browser-supplied org ID is only a *selector*; it grants nothing. `requirePermission('consent:write')` guards each route. Platform staff access goes through an explicit, audited "support access" grant, not an RLS bypass.

**Layer 2 — Tenant-scoped data access.** Services never receive a raw Prisma client. They receive `TenantDb`, obtained by `withTenant(ctx, fn)`, which opens an interactive transaction and runs `SELECT set_config('app.current_org_id', $1, true)` (and `app.current_user_id`) as the first statement. Repositories also filter on `organization_id` explicitly, so a missing policy is not silently relied upon.

**Layer 3 — PostgreSQL RLS.** Every tenant-owned table has `ENABLE` + `FORCE ROW LEVEL SECURITY` and a policy comparing `organization_id` to `current_setting('app.current_org_id', true)`. The API connects as `consentos_app`, a role that owns nothing and cannot alter policies. Migrations run as `consentos_owner`. Verified properties (spike `docs/adr/spikes/0001-*`):

- no context → zero rows (fail closed);
- cross-tenant SELECT / UPDATE / INSERT / re-parent all blocked;
- `set_config(..., true)` does not leak after COMMIT — safe with pooled connections and with PgBouncer/RDS Proxy in transaction mode;
- the app role cannot disable RLS.

**Composite foreign keys.** Tenant-owned parents expose `UNIQUE (organization_id, id)`; children reference `(organization_id, parent_id)`. This makes it impossible at the schema level for a Globex consent event to point at an Acme purpose, even via a bug that bypasses RLS.

**Non-tenant tables** (`users`, `sessions`, `refresh_tokens`, `plans`, `permissions`) are accessed only by their owning modules. **One tenant per transaction:** inside `withTenant`, exactly one tenant is visible. Cross-organization visibility (a user's own memberships, the orgs and roles they belong to, needed for the organization switcher) exists only in `withUser` transactions, where no tenant context is set. New organizations get a client-generated UUIDv7 that is set as the tenant context before the INSERT (ADR-0002, refinement).

**Public (unauthenticated) ingest.** The SDK sends a *public website key*. The ingest service resolves key → `(organization_id, website_id)` server-side, verifies `Origin` against the website's verified domains, and then enters `withTenant` with that org. The public key identifies; it never authorizes admin actions.

**Automated isolation tests (required for every tenant-owned table).** A generic test harness, introduced in Phase 1, creates two orgs and, for every model registered as tenant-owned, asserts (a) RLS is enabled and forced (queried from `pg_class`), (b) a policy exists, (c) cross-tenant read/write via API and via direct `TenantDb` both fail. A CI check fails if a new table has an `organization_id` column but no policy.

## 4. Identity, sessions and RBAC

- **Passwords:** Argon2id (`m=19456 KiB, t=2, p=1` minimum per OWASP; tuned on target hardware), with a server-side pepper from Secrets Manager. Breached-password check (k-anonymity range API) is optional, behind a flag.
- **Access token:** JWT, 15 min, `EdDSA` or `ES256` with key ID, claims `sub`, `sid` (session), `iat`, `exp`, `jti`. **No org or role claims** — org permissions are resolved per request from the DB (cached in Redis ≤60s, invalidated on membership/role change) so revocation is near-immediate.
- **Refresh token:** opaque 256-bit random, stored only as SHA-256 hash, belongs to a *family*. Every refresh rotates. Presenting an already-rotated token ⇒ **reuse detected** ⇒ revoke the whole family + the session, record a security event, notify the user.
- **Browser storage:** access token held in memory only (never `localStorage`). Refresh token in cookie `__Host-cos_rt`: `HttpOnly; Secure; SameSite=Strict; Path=/`. Refresh endpoint additionally requires a custom header and an `Origin` match (CSRF defence).
- **MFA:** TOTP (RFC 6238), secret encrypted with an envelope key (KMS in AWS, env key locally), 10 single-use recovery codes stored hashed. MFA-pending login yields a short-lived, single-purpose `mfa_challenge` token, not a session.
- **Email verification / password reset:** single-use tokens, stored hashed, 30–60 min expiry. Responses never reveal whether an email exists. Password reset revokes all sessions.
- **RBAC:** permissions catalogue in `packages/shared-types`; built-in roles seeded per org; custom roles = named permission sets per org. Platform roles (`super_admin`, `platform_support`) live on the user, are MFA-mandatory, and are audited on every use.

## 5. Consent engine design (Phase 2)

- **Write model:** `consent_events` is append-only (app role has `INSERT, SELECT` only; a trigger rejects UPDATE/DELETE as a second guard). Partitioned by month.
- **Tamper evidence:** hash chain per `(organization_id, website_id)`: `hash = SHA-256(prev_hash ‖ canonical_json(event))`, with a per-chain sequence number assigned under a row lock on a `consent_chain_heads` table. Periodic checkpoints (chain head hash + sequence) are written to an S3 bucket with Object Lock (compliance mode), so even a DB admin cannot rewrite history undetected. A verifier job re-walks chains.
- **Read model:** `consent_records` is the current-state projection per `(data subject ref, purpose)`, updated in the same transaction as the event insert.
- **Delivery:** transactional outbox → relay worker → SQS → webhooks/notifications, with at-least-once semantics and idempotency keys on consumers.
- **PII minimisation:** data subjects identified by a pseudonymous reference (HMAC of the customer-supplied identifier with a per-org key). IP and user agent are optional per website configuration, truncated/hashed by default, and subject to retention jobs.

## 6. Data residency *(design; enforced in Phase 8)*

A country field does not deliver residency. ConsentOS uses **regional cells**: one full stack (VPC, ECS, RDS, Redis, S3, KMS keys) per region — initially `ap-south-1` (India), `eu-central-1` (EU), `us-east-1` (US). An organization's `data_region` is chosen at creation and immutable without a supervised migration.

A thin **global directory** (in a single region, holding only org ID → region, slug, and user email → home region for login routing; no customer personal data beyond login email) routes requests. The SDK endpoint is region-specific (`in.cdn…`, `eu.cdn…`) and embedded per website, so consent events never transit another region. Backups and KMS keys stay in-region; cross-region replication is disabled by policy (SCPs).

## 7. Security architecture

### 7.1 Request pipeline (order matters)
`requestId → helmet (CSP, HSTS, frame-ancestors) → CORS allow-list → body size limits → rate limit (Redis, per IP + per principal) → authenticate → orgContext → requirePermission → zod validate → handler → error mapper (no stack traces, no internal messages) → audit`.

### 7.2 Audit logging
Append-only `audit_logs` with hash chain per org; actor, action, resource, result, correlation ID, source IP (truncated), before/after *field names and redacted values*. A redaction allow-list (not deny-list) controls what metadata is logged; passwords, tokens, secrets and free-text PII never enter logs.

### 7.3 Files
Uploads go to a quarantine S3 prefix via presigned POST with size/content-type conditions → scanned (ClamAV in a worker, or GuardDuty Malware Protection for S3) → magic-byte validated → moved to the private evidence bucket. Downloads via ≤5 min presigned GET after a permission check. SSE-KMS with per-region CMKs.

### 7.4 Cookie scanner (SSRF-sensitive)
Runs in a dedicated subnet whose only egress is an egress proxy enforcing: deny RFC1918, loopback, link-local (incl. `169.254.169.254`), CGNAT, IPv6 ULA/link-local, and AWS metadata; DNS resolved once and pinned (defeats rebinding); every redirect re-validated; per-scan time, page, byte and memory limits; IMDSv2 hop limit 1 and no instance credentials usable by page JS; Chromium sandbox on. Scans only verified domains of the requesting org. Scanning is best effort — the product never claims full cookie discovery.

### 7.5 Secrets & keys
Secrets Manager in AWS, `.env` locally (gitignored, template in `.env.example`). Gitleaks in CI. KMS CMKs per region per data class (db, evidence, consent-checkpoints, mfa).

## 8. Infrastructure (AWS, Terraform)

Per environment (`dev`, `staging`, `prod`) and per region cell: VPC with public (ALB, NAT) / private-app (ECS) / private-data (RDS, Redis) / scanner subnets; VPC endpoints for S3, SQS, Secrets Manager, ECR, CloudWatch to minimise NAT traffic; RDS PostgreSQL Multi-AZ with PITR (prod), RDS Proxy; ElastiCache Redis (TLS, auth); S3 (private, BPA on, versioning, Object Lock for checkpoints); CloudFront for web + SDK; SES; SQS + DLQs; CloudTrail, GuardDuty, Security Hub, CloudWatch alarms. Dev is cost-trimmed: single-AZ `db.t4g.micro`, one NAT or VPC endpoints only, Fargate Spot.

## 9. Frontend

React + Vite + TypeScript, Tailwind + shadcn/ui, TanStack Query for server state, React Hook Form + Zod (schemas shared from `packages/validation`). Route guards and permission-aware UI are conveniences only; **the server is the sole authorization authority.** API client handles silent refresh with a single-flight lock.

## 10. SDK (Phase 3)

Framework-free TypeScript bundle, target <15 KB gzip, loaded from the regional CDN with SRI. Blocks non-essential scripts by requiring customers to mark them `type="text/plain" data-consentos-category="analytics"`, then activates them after consent; also exposes Google Consent Mode v2 signals. Banner gives Accept and Reject equal prominence by default (dark-pattern-resistant defaults; configuration warns when an admin makes them unequal).

## 11. Compliance content

Frameworks are stored as versioned data (`compliance_frameworks`, `framework_versions`, `compliance_controls`). ISO/IEC 27001 and AICPA TSC texts are copyrighted: ConsentOS ships control **identifiers, titles where permissible, and original guidance**; full requirement text is customer-supplied or licensed. Statutory text (GDPR, DPDP Act, CCPA) is public law but is summarised and cited rather than presented as legal advice. Every framework version records its source, review date and reviewer.

## 12. Decision records

| ADR | Title | Status |
|---|---|---|
| [0001](docs/adr/0001-modular-monolith.md) | Modular monolith with runtime roles | Accepted |
| [0002](docs/adr/0002-tenant-isolation-rls.md) | Tenant isolation: membership checks + tenant-scoped transactions + forced RLS; one tenant per transaction | Accepted (verified, refined in 1.3) |
| [0003](docs/adr/0003-token-strategy.md) | JWT access + rotating opaque refresh tokens with reuse detection | Accepted |
| [0004](docs/adr/0004-consent-event-integrity.md) | Append-only consent events, hash chains, Object-Lock checkpoints | Proposed |
| [0005](docs/adr/0005-regional-cells.md) | Data residency via regional cells | Proposed |
| [0006](docs/adr/0006-sql-first-migrations.md) | Hand-written SQL migrations in Prisma format + drift test | Accepted (verified) |
