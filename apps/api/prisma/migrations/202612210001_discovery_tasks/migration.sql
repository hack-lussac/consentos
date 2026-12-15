-- Data discovery, part 2: email alerts for new serious findings, and fix tasks (owner, due date, done) on findings.
ALTER TABLE discovery_findings
  ADD COLUMN IF NOT EXISTS fix_status text NOT NULL DEFAULT 'NONE' CHECK (fix_status IN ('NONE', 'OPEN', 'DONE')),
  ADD COLUMN IF NOT EXISTS fix_owner uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fix_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS fix_action text,
  ADD COLUMN IF NOT EXISTS fix_done_at timestamptz,
  ADD COLUMN IF NOT EXISTS fix_reminded_at timestamptz,
  ADD COLUMN IF NOT EXISTS alerted_at timestamptz;
CREATE INDEX IF NOT EXISTS discovery_findings_fix_idx ON discovery_findings (organization_id, fix_status, fix_due_at) WHERE fix_status = 'OPEN';

CREATE TABLE IF NOT EXISTS discovery_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  email_alerts    text NOT NULL DEFAULT 'HIGH' CHECK (email_alerts IN ('ALL', 'HIGH', 'NONE')),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE discovery_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE discovery_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS discovery_settings_tenant_policy ON discovery_settings;
CREATE POLICY discovery_settings_tenant_policy ON discovery_settings USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON discovery_settings TO consentos_app;

-- The worker finds organizations that have fix tasks due soon (ids only), then works inside each one as usual.
DROP POLICY IF EXISTS discovery_findings_definer ON discovery_findings;
CREATE POLICY discovery_findings_definer ON discovery_findings FOR SELECT USING (current_user = 'consentos_owner');
CREATE OR REPLACE FUNCTION discovery_task_organization_ids(p_now timestamptz)
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT f.organization_id FROM public.discovery_findings f
   WHERE f.fix_status = 'OPEN' AND f.fix_due_at IS NOT NULL AND f.fix_due_at < p_now + interval '2 days'
     AND (f.fix_reminded_at IS NULL OR f.fix_reminded_at < p_now - interval '3 days') LIMIT 200;
$$;
REVOKE ALL ON FUNCTION discovery_task_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION discovery_task_organization_ids(timestamptz) TO consentos_app;
