# DSR Deployment and Rollback

Nothing in this delivery has been applied to any of your environments. Follow these steps in order,
in a staging environment first.

## 1. Pre-deployment checklist

- [ ] `pnpm install --frozen-lockfile && pnpm verify` passes in CI.
- [ ] Integration suite passes against a disposable database (see TEST_AND_BUILD_RESULTS.md).
- [ ] **Back up the production database** (snapshot or `pg_dump -Fc`) and record the time.
- [ ] Confirm migrations `202611050003` … `202611060003` are already applied:
      `SELECT migration_name FROM _prisma_migrations ORDER BY migration_name;`
- [ ] Secrets in your secrets manager (never in files): `DSR_EVIDENCE_KEY` (new if not set;
      `openssl rand -base64 32`), and existing `JWT_SIGNING_KEY`, `PASSWORD_PEPPER`, `MFA_ENCRYPTION_KEY`,
      `SUBJECT_REF_KEY`, `CONSENTOS_INTEGRATION_ENCRYPTION_KEY`, `RESEND_API_KEY`.
- [ ] `DSR_EVIDENCE_DIR`: absolute path on a private, encrypted, backed-up volume, outside any web root,
      writable only by the API user. Multi-instance deployments need a shared volume (see residual risks).
- [ ] `EMAIL_TRANSPORT=resend` and `PUBLIC_WEB_URL=https://…` (portal links are built from it).
- [ ] Reverse proxy routes `/public/v1/*` to the API and `/portal` to the web app, same origin.
- [ ] Decide who approves (SECURITY_REVIEW.md, residual risk 1) and configure roles.

## 2. Deploy

```bash
# 1. Apply the single new, additive migration (runs as consentos_owner, one transaction)
pnpm --filter @consentos/api db:migrate            # or: prisma migrate deploy
# 2. Verify (read-only)
psql "$DATABASE_MIGRATION_URL" -c "SELECT table_name, string_agg(privilege_type, ',') FROM information_schema.role_table_grants WHERE grantee='consentos_app' AND table_name LIKE 'dsr_%' GROUP BY 1"
# 3. Deploy API and web builds (rolling); check /health/ready
# 4. Start the SLA worker under your supervisor (one or more instances are safe)
pnpm --filter @consentos/api worker:dsr-sla        # or DSR_SLA_SWEEP_ONCE=1 from cron every 15 min
```

## 3. Post-deployment smoke test

1. As an admin: Privacy Operations → create a test ACCESS request → submit and (as a second user) approve
   identity verification. This step previously always failed (fixed).
2. DSR Management → SLA policies → create an ACCESS policy → Requests → Start workflow.
3. Communication → Invite subject → open the emailed link in a private window → enter the code.
4. Evidence → upload a small PDF → download it.
5. Worker log shows `DSR SLA sweep completed` with `errors: 0`.

## 4. Rollback

The migration is additive. Choose the least invasive option:

**A. Application rollback only (recommended).** Redeploy the previous API/web build and stop the
`worker:dsr-sla` process. The new grants, function and table are harmless to the previous code (the previous
code could not use DSR tables at all without these grants). No data loss.

**B. Remove the new database objects** (only if required; destroys portal tokens, nothing else):

```sql
BEGIN;
DROP TABLE IF EXISTS dsr_subject_portal_tokens;
DROP FUNCTION IF EXISTS dsr_sweep_organization_ids(timestamptz);
DROP POLICY IF EXISTS dsr_workflows_definer_sweep ON dsr_workflows;
DROP POLICY IF EXISTS dsr_reminders_definer_sweep ON dsr_reminders;
REVOKE SELECT, INSERT, UPDATE ON dsr_sla_policies, dsr_workflows, dsr_deadline_extensions, dsr_reminders,
  dsr_approvals, dsr_tasks, dsr_fulfillments, dsr_evidence, dsr_export_grants, dsr_messages FROM consentos_app;
REVOKE SELECT, INSERT ON dsr_escalations, dsr_discovery_records, dsr_audit_events FROM consentos_app;
ALTER TABLE dsr_sla_policies ALTER COLUMN reminder_offset_days DROP NOT NULL, ALTER COLUMN holidays DROP NOT NULL;
DELETE FROM _prisma_migrations WHERE migration_name = '202611070001_dsr_runtime_access';
COMMIT;
```

**C. Full restore** from the pre-deployment backup (loses all writes after the backup time).

Evidence files in `DSR_EVIDENCE_DIR` are unaffected by A and B. Keep `DSR_EVIDENCE_KEY` — without it they
cannot be decrypted.

## 5. Code rollback

The delivery is a git history on the canonical tree: `git log` shows five commits from
`baseline: canonical tree`. `git revert` individual commits or `git checkout <baseline> -- <path>`.
