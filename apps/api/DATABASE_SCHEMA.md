# ConsentOS — Database Schema

PostgreSQL 16 · Prisma ORM · RLS per ADR-0002. Status: **design**. Phase 1 tables are specified column-by-column and will be implemented as migrations in Phase 1; later domains are specified at entity/relationship level and refined in their phase.

## Conventions

- Primary keys: `uuid` generated as **UUIDv7** in the application (time-ordered → better B-tree locality than v4).
- Every tenant-owned table: `organization_id uuid NOT NULL`, `UNIQUE (organization_id, id)`, composite FKs to tenant-owned parents, RLS `ENABLE` + `FORCE`, index leading with `organization_id`.
- Timestamps: `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at` where mutable. Soft delete (`deleted_at`) only where restore is a product requirement; otherwise hard delete + audit log.
- Secrets and tokens stored only as hashes (SHA-256 for high-entropy tokens, Argon2id for passwords). TOTP secrets encrypted (envelope, AES-256-GCM).
- Append-only tables (`consent_events`, `audit_logs`, `security_events`): app role has `INSERT, SELECT` only + trigger rejecting UPDATE/DELETE.
- Enums as PostgreSQL enums for stable sets (statuses); lookup tables where tenants can extend (roles, cookie categories).
- PII minimisation: no email/name duplication outside `users` and `data_subjects`; references by ID.

Legend in diagrams: **T** = tenant-owned (RLS), **G** = global, **A** = append-only.

## 1. Platform & identity (Phase 1)

```mermaid
erDiagram
  users ||--o{ memberships : "has"
  organizations ||--o{ memberships : "has"
  organizations ||--o{ roles : "defines"
  roles ||--o{ role_permissions : ""
  permissions ||--o{ role_permissions : ""
  memberships }o--|| roles : "assigned"
  organizations ||--o{ invitations : ""
  roles ||--o{ invitations : "grants"
  users ||--o{ sessions : ""
  sessions ||--o{ refresh_tokens : "family"
  users ||--o{ mfa_recovery_codes : ""
  users ||--o{ auth_tokens : "verify/reset"
  users ||--o{ login_events : ""
  organizations ||--o{ audit_logs : ""
  organizations ||--o{ security_events : ""
  organizations ||--o{ outbox_events : ""

  users {
    uuid id PK
    citext email UK
    timestamptz email_verified_at
    text password_hash "argon2id"
    text display_name
    text platform_role "null|super_admin|platform_support"
    text status "active|suspended|disabled"
    bytea mfa_secret_enc "nullable"
    timestamptz mfa_enabled_at
    int failed_login_count
    timestamptz locked_until
    timestamptz created_at
    timestamptz updated_at
  }
  organizations {
    uuid id PK
    text name
    citext slug UK
    text data_region "in|eu|us immutable"
    text status "active|suspended"
    jsonb branding
    uuid created_by FK
    timestamptz created_at
    timestamptz updated_at
  }
  memberships {
    uuid id PK
    uuid organization_id FK "T"
    uuid user_id FK
    uuid role_id FK "composite (org, role)"
    text status "active|suspended"
    timestamptz created_at
  }
  roles {
    uuid id PK
    uuid organization_id FK "T"
    text key "org_admin | custom slug"
    text name
    bool is_system
  }
  permissions {
    text key PK "G e.g. consent:write"
    text description
  }
  role_permissions {
    uuid organization_id FK "T"
    uuid role_id FK
    text permission_key FK
  }
  invitations {
    uuid id PK
    uuid organization_id FK "T"
    citext email
    uuid role_id FK
    bytea token_hash UK
    uuid invited_by FK
    timestamptz expires_at
    timestamptz accepted_at
    timestamptz revoked_at
  }
  sessions {
    uuid id PK
    uuid user_id FK "G"
    text user_agent_summary
    inet ip_truncated
    timestamptz last_seen_at
    timestamptz expires_at "absolute cap"
    timestamptz revoked_at
    text revoked_reason
  }
  refresh_tokens {
    uuid id PK
    uuid session_id FK
    uuid family_id
    bytea token_hash UK
    uuid replaced_by_id FK
    timestamptz expires_at
    timestamptz used_at
    timestamptz revoked_at
  }
  auth_tokens {
    uuid id PK
    uuid user_id FK
    text purpose "email_verify|password_reset|mfa_challenge"
    bytea token_hash UK
    timestamptz expires_at
    timestamptz consumed_at
  }
  mfa_recovery_codes {
    uuid id PK
    uuid user_id FK
    text code_hash
    timestamptz used_at
  }
  login_events {
    uuid id PK
    uuid user_id FK "A nullable"
    text result "success|bad_password|locked|mfa_failed"
    inet ip_truncated
    text user_agent_summary
    timestamptz created_at
  }
  audit_logs {
    uuid id PK
    uuid organization_id FK "T A nullable=platform"
    bigint seq
    uuid actor_user_id
    text actor_type "user|api_key|system|support"
    text action
    text resource_type
    text resource_id
    text result
    text request_id
    inet source_ip_truncated
    jsonb metadata "redacted allow-list"
    bytea prev_hash
    bytea hash
    timestamptz created_at
  }
  security_events {
    uuid id PK
    uuid organization_id "nullable A"
    uuid user_id
    text type "token_reuse|mfa_disabled|lockout..."
    text severity
    jsonb details
    timestamptz created_at
  }
  outbox_events {
    uuid id PK
    uuid organization_id "T"
    text type
    jsonb payload
    timestamptz created_at
    timestamptz dispatched_at
    int attempts
  }
```

Key constraints (Phase 1):
- `memberships`: `UNIQUE (organization_id, user_id)`; FK `(organization_id, role_id) → roles(organization_id, id)` so a membership cannot reference another org's role.
- `roles`: `UNIQUE (organization_id, key)`.
- Guard trigger: an organization must always retain ≥1 active `org_admin` membership (prevents lock-out by self-demotion or removal).
- `invitations`: partial unique `(organization_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL`.
- `refresh_tokens`: index `(family_id)`; `sessions` index `(user_id) WHERE revoked_at IS NULL`.
- `audit_logs`: `UNIQUE (organization_id, seq)`; monthly partitions from Phase 6 onward.

## 2. SaaS / billing (Phase 7; `subscriptions` row created in Phase 1)

```mermaid
erDiagram
  plans ||--o{ plan_entitlements : ""
  plans ||--o{ subscriptions : ""
  organizations ||--|| subscriptions : "current"
  subscriptions ||--o{ invoices : ""
  organizations ||--o{ usage_metrics : ""
  organizations ||--o{ feature_entitlements : "overrides"
  plans { uuid id PK
    text key UK "free|starter|professional|enterprise"
    int version }
  plan_entitlements { uuid plan_id FK
    text feature_key
    jsonb limit_value }
  subscriptions { uuid id PK
    uuid organization_id "T"
    uuid plan_id FK
    text status "trialing|active|past_due|grace|canceled"
    text provider "razorpay|stripe|manual"
    text provider_ref
    timestamptz current_period_end }
  invoices { uuid id PK
    uuid organization_id "T"
    text provider_invoice_id
    bigint amount_minor
    char currency
    text status }
  usage_metrics { uuid organization_id "T"
    text metric "consent_events|websites|scans"
    date period_start
    bigint value }
  feature_entitlements { uuid organization_id "T"
    text feature_key
    jsonb value
    text source "plan|override" }
```

## 3. Consent & cookies (Phases 2–3)

```mermaid
erDiagram
  organizations ||--o{ websites : ""
  websites ||--o{ website_domains : "verified"
  websites ||--o{ consent_configurations : "versioned"
  organizations ||--o{ consent_purposes : ""
  consent_purposes ||--o{ consent_versions : "text versions"
  privacy_notice_versions ||--o{ consent_versions : "referenced"
  data_subjects ||--o{ consent_events : ""
  consent_versions ||--o{ consent_events : ""
  websites ||--o{ consent_events : ""
  data_subjects ||--o{ consent_records : "projection"
  consent_purposes ||--o{ consent_records : ""
  consent_events ||--o| consent_receipts : ""
  websites ||--|| consent_chain_heads : ""
  websites ||--o{ preference_configurations : ""
  websites ||--o{ cookie_scans : ""
  cookie_scans ||--o{ cookie_scan_results : ""
  websites ||--o{ cookie_inventory : ""
  cookie_categories ||--o{ cookie_inventory : ""
  cookie_categories }o--|| consent_purposes : "maps to"

  websites { uuid id PK
    uuid organization_id "T"
    text public_key UK
    text name
    text status }
  consent_purposes { uuid id PK
    uuid organization_id "T"
    text key
    text legal_basis
    bool is_essential }
  consent_versions { uuid id PK
    uuid organization_id "T"
    uuid purpose_id FK
    int version
    text locale
    text text_hash }
  data_subjects { uuid id PK
    uuid organization_id "T"
    bytea subject_ref_hmac UK "pseudonymous" }
  consent_events { uuid id PK
    uuid organization_id "T A"
    uuid website_id
    bigint seq
    uuid data_subject_id
    uuid purpose_id
    uuid consent_version_id
    uuid notice_version_id
    text action "grant|deny|withdraw|renew|expire"
    text method "banner|preference_center|api|import"
    text jurisdiction
    text sdk_version
    bytea ip_hash "optional"
    bytea prev_hash
    bytea hash
    timestamptz occurred_at }
  consent_records { uuid organization_id "T"
    uuid data_subject_id
    uuid purpose_id
    text status
    uuid last_event_id
    timestamptz expires_at }
  consent_receipts { uuid id PK
    uuid organization_id "T"
    uuid consent_event_id
    text s3_key
    bytea signature }
  cookie_inventory { uuid id PK
    uuid organization_id "T"
    uuid website_id
    text name
    text domain
    uuid category_id
    text provider
    interval duration
    text review_status }
```

## 4. Privacy operations (Phase 4)

```mermaid
erDiagram
  data_subjects ||--o{ dsr_requests : ""
  dsr_requests ||--o{ dsr_events : "timeline"
  dsr_requests ||--o{ dsr_attachments : ""
  privacy_notices ||--o{ privacy_notice_versions : ""
  processing_activities }o--o{ data_categories : "processes"
  processing_activities }o--o{ data_processors : "uses"
  processing_activities }o--o| retention_schedules : ""
  processing_activities ||--o{ transfer_records : ""
  processing_activities ||--o{ privacy_assessments : "DPIA"
  processing_activities }o--o{ consent_purposes : "mapped"
  dsr_requests { uuid id PK
    uuid organization_id "T"
    text type "access|correction|erasure|portability|withdrawal|grievance|objection|restriction"
    text jurisdiction
    text status
    timestamptz due_at
    uuid assignee_id }
  processing_activities { uuid id PK
    uuid organization_id "T"
    text name
    text legal_basis
    text controller_role }
  data_processors { uuid id PK
    uuid organization_id "T"
    text name
    text country
    text dpa_status }
```

## 5. Compliance (Phase 5)

Frameworks/versions/controls exist at two levels: a **global library** (`organization_id IS NULL`, read-only to tenants, content per §11 of ARCHITECTURE.md) and **tenant instances** (adopted copies with status, owners and evidence).

```mermaid
erDiagram
  compliance_frameworks ||--o{ framework_versions : ""
  framework_versions ||--o{ compliance_controls : ""
  compliance_controls ||--o{ control_mappings : "source"
  compliance_controls ||--o{ control_mappings : "target"
  organizations ||--o{ org_frameworks : "adopts"
  framework_versions ||--o{ org_frameworks : ""
  org_frameworks ||--o{ org_controls : ""
  compliance_controls ||--o{ org_controls : ""
  org_controls ||--o{ control_owners : ""
  org_controls }o--o{ control_evidence : "evidence_links"
  control_evidence ||--o{ evidence_versions : ""
  policies ||--o{ policy_versions : ""
  policy_versions ||--o{ policy_acknowledgements : ""
  audit_plans ||--o{ audits : ""
  audits ||--o{ audit_findings : ""
  audit_findings ||--o{ corrective_actions : ""
  risks ||--o{ risk_treatments : ""
  risks }o--o{ org_controls : "mitigated by"
  org_controls { uuid id PK
    uuid organization_id "T"
    uuid control_id FK
    text status "not_started|in_progress|implemented|partially_implemented|not_applicable|needs_review"
    date next_review_at
    text risk_rating }
  control_evidence { uuid id PK
    uuid organization_id "T"
    text title
    text status
    date expires_at
    uuid owner_id }
  evidence_versions { uuid id PK
    uuid organization_id "T"
    text s3_key
    bytea sha256
    text scan_status }
  risks { uuid id PK
    uuid organization_id "T"
    int likelihood
    int impact
    int inherent_score
    int residual_score
    text treatment }
```

## 6. Integrations & notifications (Phase 7)

```mermaid
erDiagram
  organizations ||--o{ api_keys : ""
  organizations ||--o{ webhooks : ""
  webhooks ||--o{ webhook_deliveries : ""
  outbox_events ||--o{ webhook_deliveries : "source"
  organizations ||--o{ integrations : ""
  users ||--o{ notifications : ""
  api_keys { uuid id PK
    uuid organization_id "T"
    text prefix "visible e.g. cos_live_ab12"
    bytea secret_hash
    text_array scopes
    timestamptz expires_at
    timestamptz revoked_at }
  webhooks { uuid id PK
    uuid organization_id "T"
    text url
    text_array event_types
    bytea signing_secret_enc
    text status }
  webhook_deliveries { uuid id PK
    uuid organization_id "T"
    uuid webhook_id
    uuid event_id
    int attempt
    int response_status
    timestamptz next_attempt_at }
```

Webhook target URLs are subject to the same SSRF validation as the cookie scanner and are delivered from the isolated egress path.
