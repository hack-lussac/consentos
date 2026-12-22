-- Vendor approvals: optional separation of duties. Off by default, so nothing changes until an admin turns it on.
ALTER TABLE vendor_approvals ADD COLUMN IF NOT EXISTS started_by uuid;

CREATE TABLE IF NOT EXISTS vendor_control_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  separation_of_duties boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE vendor_control_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_control_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vendor_control_settings_tenant_policy ON vendor_control_settings;
CREATE POLICY vendor_control_settings_tenant_policy ON vendor_control_settings USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
DROP POLICY IF EXISTS vendor_control_settings_owner ON vendor_control_settings;
CREATE POLICY vendor_control_settings_owner ON vendor_control_settings FOR ALL USING (current_user = 'consentos_owner') WITH CHECK (current_user = 'consentos_owner');
GRANT SELECT, INSERT, UPDATE, DELETE ON vendor_control_settings TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
