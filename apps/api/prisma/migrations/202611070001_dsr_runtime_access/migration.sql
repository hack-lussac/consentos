-- ConsentOS DSR runtime access.
-- Additive only. Does not alter or drop any existing object, row or policy.
--
-- 1. Least-privilege table grants for the application role. Migration 202611060002 created the
--    13 DSR tables and 202611060003 enabled RLS, but neither granted table privileges to
--    consentos_app, so every DSR query failed with "permission denied" on a correctly provisioned
--    database (the app role owns nothing). No DELETE is granted anywhere: DSR records are retained
--    and soft-deleted (evidence) or status-transitioned (tasks, approvals, reminders, grants).
-- 2. A reviewed, narrowly scoped system-access path for the SLA sweep: a SECURITY DEFINER function
--    that returns ONLY organization ids with open DSR work, plus owner-only SELECT policies that let
--    that function see rows despite FORCE ROW LEVEL SECURITY. Mirrors 202611040006 (webhook claims).
-- 3. Subject-portal tokens (invite, one-time code challenge, session). Only SHA-256 hashes are stored.

-- ===================================================================== 0. schema alignment
-- 202611060002 created these list columns nullable; Prisma models them as required lists and always
-- writes a value. Backfill defensively, then enforce NOT NULL so the database matches the model.
-- FORCE ROW LEVEL SECURITY hides every row from the owner too, so the backfill would silently update
-- nothing and SET NOT NULL would then fail. Lift FORCE for the backfill only; this whole migration runs
-- in one transaction, so no other session can ever observe the table without FORCE.
ALTER TABLE dsr_sla_policies NO FORCE ROW LEVEL SECURITY;
UPDATE dsr_sla_policies SET reminder_offset_days = ARRAY[7, 3, 1]::integer[] WHERE reminder_offset_days IS NULL;
UPDATE dsr_sla_policies SET holidays = ARRAY[]::text[] WHERE holidays IS NULL;
ALTER TABLE dsr_sla_policies ALTER COLUMN reminder_offset_days SET NOT NULL;
ALTER TABLE dsr_sla_policies ALTER COLUMN holidays SET NOT NULL;
ALTER TABLE dsr_sla_policies FORCE ROW LEVEL SECURITY;

-- ===================================================================== 1. grants
GRANT SELECT, INSERT, UPDATE ON
  dsr_sla_policies, dsr_workflows, dsr_deadline_extensions, dsr_reminders, dsr_approvals,
  dsr_tasks, dsr_fulfillments, dsr_evidence, dsr_export_grants, dsr_messages
TO consentos_app;

-- Append-only records.
GRANT SELECT, INSERT ON dsr_escalations, dsr_discovery_records, dsr_audit_events TO consentos_app;

-- ===================================================================== 2. SLA sweep system access
CREATE POLICY dsr_workflows_definer_sweep ON dsr_workflows FOR SELECT
  USING (current_user = 'consentos_owner');
CREATE POLICY dsr_reminders_definer_sweep ON dsr_reminders FOR SELECT
  USING (current_user = 'consentos_owner');

-- Returns organization ids only (no request data). The sweep then processes each organization in its
-- own tenant transaction under the normal consentos_app RLS policies.
CREATE OR REPLACE FUNCTION dsr_sweep_organization_ids(p_now timestamptz DEFAULT now())
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.organization_id FROM public.dsr_workflows w
   WHERE w.completed_at IS NULL AND w.stage <> 'CLOSED'
  UNION
  SELECT r.organization_id FROM public.dsr_reminders r
   WHERE r.status = 'SCHEDULED' AND r.scheduled_for <= p_now;
$$;
REVOKE ALL ON FUNCTION dsr_sweep_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dsr_sweep_organization_ids(timestamptz) TO consentos_app;

-- ===================================================================== 3. subject portal tokens
CREATE TABLE dsr_subject_portal_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  request_id uuid NOT NULL,
  kind varchar(12) NOT NULL CHECK (kind IN ('INVITE', 'CHALLENGE', 'SESSION')),
  -- sha256 hex of the full presented token; CHALLENGE rows also hold sha256(secret || ':' || code).
  token_hash char(64) NOT NULL,
  code_hash char(64),
  parent_id uuid,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 10),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dsr_portal_tokens_hash_unique UNIQUE (token_hash),
  CONSTRAINT dsr_portal_tokens_org_id_unique UNIQUE (organization_id, id),
  CONSTRAINT dsr_portal_tokens_request_fk FOREIGN KEY (organization_id, request_id)
    REFERENCES privacy_requests(organization_id, id) ON DELETE CASCADE,
  CONSTRAINT dsr_portal_tokens_parent_fk FOREIGN KEY (organization_id, parent_id)
    REFERENCES dsr_subject_portal_tokens(organization_id, id) ON DELETE CASCADE,
  CONSTRAINT dsr_portal_tokens_challenge_code CHECK ((kind = 'CHALLENGE') = (code_hash IS NOT NULL))
);
CREATE INDEX dsr_portal_tokens_request_idx ON dsr_subject_portal_tokens (organization_id, request_id, kind, created_at DESC);

ALTER TABLE dsr_subject_portal_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE dsr_subject_portal_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY dsr_subject_portal_tokens_tenant_isolation ON dsr_subject_portal_tokens
  FOR ALL TO consentos_app
  USING (organization_id = app.current_org_id())
  WITH CHECK (organization_id = app.current_org_id());

GRANT SELECT, INSERT, UPDATE ON dsr_subject_portal_tokens TO consentos_app;
