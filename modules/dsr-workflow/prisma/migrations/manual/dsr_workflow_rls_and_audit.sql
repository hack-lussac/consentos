-- =============================================================================
-- ConsentOS — DSR workflow: RLS + audit immutability
--
-- HOW TO APPLY (non-destructive):
--   1. npx prisma migrate dev --create-only --name dsr_workflow
--      (Prisma generates CREATE TABLE statements for the new models only.)
--   2. Review the generated migration.sql — confirm it contains NO DROP or
--      ALTER of existing tables other than added FKs.
--   3. Append this file's contents to the bottom of that migration.sql.
--   4. Apply to a dedicated test database first.
--
-- ASSUMPTION: your existing RLS policies read the tenant from
--   current_setting('app.current_organization_id', true).
-- If your existing policies use a different setting name, replace it below
-- AND in infra/tenant.ts so both match exactly.
-- =============================================================================

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'DsrSlaPolicy','DsrWorkflow','DsrDeadlineExtension','DsrEscalation',
    'DsrReminder','DsrApproval','DsrTask','DsrDiscoveryRecord',
    'DsrFulfillment','DsrEvidence','DsrExportGrant','DsrMessage','DsrAuditEvent'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$
      CREATE POLICY tenant_isolation ON %I
        USING ("organizationId" = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK ("organizationId" = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
    $p$, t);
  END LOOP;
END $$;

-- Audit events are append-only. Block UPDATE, DELETE and TRUNCATE for every role.
CREATE OR REPLACE FUNCTION dsr_audit_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'DsrAuditEvent is append-only (% blocked)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS dsr_audit_no_update ON "DsrAuditEvent";
CREATE TRIGGER dsr_audit_no_update
  BEFORE UPDATE OR DELETE ON "DsrAuditEvent"
  FOR EACH ROW EXECUTE FUNCTION dsr_audit_immutable();

DROP TRIGGER IF EXISTS dsr_audit_no_truncate ON "DsrAuditEvent";
CREATE TRIGGER dsr_audit_no_truncate
  BEFORE TRUNCATE ON "DsrAuditEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION dsr_audit_immutable();

-- Sanity constraints the application also enforces.
ALTER TABLE "DsrApproval"
  ADD CONSTRAINT dsr_approval_rejection_reason
  CHECK ("status" <> 'REJECTED' OR char_length(btrim(coalesce("rejectionReason", ''))) >= 10);

ALTER TABLE "DsrApproval"
  ADD CONSTRAINT dsr_approval_decided_fields
  CHECK ("status" IN ('PENDING','CANCELLED') OR ("decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL));

ALTER TABLE "DsrDeadlineExtension"
  ADD CONSTRAINT dsr_extension_justification
  CHECK (char_length(btrim("justification")) >= 20 AND "extensionDays" > 0);

ALTER TABLE "DsrSlaPolicy"
  ADD CONSTRAINT dsr_sla_policy_bounds
  CHECK ("responseDays" > 0 AND "atRiskThresholdPct" BETWEEN 1 AND 99
         AND "maxExtensions" >= 0 AND "maxExtensionDays" >= 0
         AND "dayType" IN ('CALENDAR','BUSINESS'));
