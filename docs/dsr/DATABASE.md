# DSR Database Reference

Source of truth: SQL migrations in `apps/api/prisma/migrations/`. `schema.prisma` mirrors them and the
integration test `schema-drift.test.ts` verifies the DSR tables match exactly (it currently passes for all
DSR tables; remaining drift is in pre-existing compliance tables).

## Migrations

| Migration | Purpose | Status |
|---|---|---|
| `202611050003_dsr_workflow_permissions` | Registers 8 sensitive DSR permissions; grants to system `org_admin` | pre-existing |
| `202611060001_dsr_rbac_catalogue_completion` | Registers 6 more DSR permissions; grants to `org_admin` | pre-existing |
| `202611060002_dsr_workflow_schema` | 13 tables, 16 enums, indexes, composite tenant FKs | pre-existing |
| `202611060003_dsr_workflow_rls_hardening` | ENABLE+FORCE RLS, tenant policies, append-only audit trigger | pre-existing |
| **`202611070001_dsr_runtime_access`** | **New.** Grants, SLA sweep definer function, portal tokens table, NOT NULL alignment | new, additive |

Do not edit applied migrations: the migrator verifies checksums.

## What 202611070001 does

1. **Schema alignment**: backfills NULL `reminder_offset_days`/`holidays` on `dsr_sla_policies` and sets
   them NOT NULL (FORCE RLS is lifted only inside this transaction so the owner can see rows).
2. **Grants to `consentos_app`** (previously none, so all DSR queries failed):
   - `SELECT, INSERT, UPDATE`: `dsr_sla_policies, dsr_workflows, dsr_deadline_extensions, dsr_reminders,
     dsr_approvals, dsr_tasks, dsr_fulfillments, dsr_evidence, dsr_export_grants, dsr_messages,
     dsr_subject_portal_tokens`
   - `SELECT, INSERT` only (append-only): `dsr_escalations, dsr_discovery_records, dsr_audit_events`
   - No `DELETE` on any DSR table.
3. **SLA sweep system path**: `dsr_sweep_organization_ids(timestamptz)` (`SECURITY DEFINER`,
   `search_path` pinned, EXECUTE granted to the app role only) plus owner-only SELECT policies
   `dsr_workflows_definer_sweep` and `dsr_reminders_definer_sweep`. Same pattern as the existing
   `claim_webhook_deliveries`.
4. **`dsr_subject_portal_tokens`**: `kind` (INVITE/CHALLENGE/SESSION), `token_hash` (unique sha256),
   `code_hash` (challenges only, CHECK-enforced), `parent_id` (self FK), `attempts`/`max_attempts`,
   `expires_at`, `consumed_at`, `revoked_at`, `created_by`. Composite FK to `privacy_requests`
   (ON DELETE CASCADE). ENABLE+FORCE RLS with tenant policy.

## Tables (all tenant-scoped by `organization_id`, FORCE RLS)

| Table | Role |
|---|---|
| `dsr_sla_policies` | Deadline rules per (org, request type, jurisdiction) |
| `dsr_workflows` | One per request: stage, SLA clock, escalation level, version |
| `dsr_deadline_extensions` | Extension requests and outcomes |
| `dsr_escalations` | Append-only escalation history |
| `dsr_reminders` | Scheduled staff reminders (SCHEDULED → SENT/CANCELLED) |
| `dsr_approvals` | Approval requests and decisions |
| `dsr_tasks` | Discovery / fulfillment / review tasks |
| `dsr_discovery_records` | Append-only system search results |
| `dsr_fulfillments` | Checklist, review, exceptions, deletion attestation |
| `dsr_evidence` | Evidence metadata (bytes in encrypted storage; soft delete) |
| `dsr_export_grants` | Time- and count-limited releases (token hash only) |
| `dsr_messages` | Internal notes and subject communications with delivery status |
| `dsr_audit_events` | Append-only hash-chained audit log |
| `dsr_subject_portal_tokens` | Portal invites, code challenges, sessions (hashes only) |

## Verification queries (read-only)

```sql
-- grants
SELECT table_name, string_agg(privilege_type, ',' ORDER BY privilege_type)
FROM information_schema.role_table_grants WHERE grantee = 'consentos_app' AND table_name LIKE 'dsr_%' GROUP BY 1;
-- RLS forced everywhere
SELECT relname, relforcerowsecurity FROM pg_class WHERE relname LIKE 'dsr_%' AND relkind = 'r';
-- definer function exists and is not callable by PUBLIC
SELECT proname, prosecdef, proacl FROM pg_proc WHERE proname = 'dsr_sweep_organization_ids';
```
