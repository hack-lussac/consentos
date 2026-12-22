-- Vendor roles and approvers, links from vendors to the records of processing, and upload scan results. Adds only.
INSERT INTO permissions (key, description) VALUES
  ('vendor:assess', 'Send and review vendor assessments and evidence'),
  ('vendor:portal', 'Give vendors portal links'),
  ('vendor:approve_security', 'Approve vendors: security step'),
  ('vendor:approve_privacy', 'Approve vendors: privacy step'),
  ('vendor:approve_business', 'Approve vendors: business owner step'),
  ('vendor:approve_compliance', 'Approve vendors: compliance step'),
  ('vendor:approve_procurement', 'Approve vendors: procurement step')
ON CONFLICT (key) DO NOTHING;

-- Everyone who could manage vendors before keeps doing so. Remove a permission from a role on the Roles page to narrow it.
-- Row security is on for role grants, so this goes one organization at a time.
DO $$
DECLARE o uuid;
BEGIN
  FOR o IN SELECT id FROM organizations LOOP
    PERFORM set_config('app.current_org_id', o::text, true);
    INSERT INTO role_permissions (organization_id, role_id, permission_key)
    SELECT rp.organization_id, rp.role_id, p.key
      FROM role_permissions rp CROSS JOIN permissions p
     WHERE rp.organization_id = o AND rp.permission_key = 'compliance:manage' AND p.key LIKE 'vendor:%'
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.current_org_id', '', true);
END $$;

CREATE TABLE IF NOT EXISTS vendor_approvers (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  step text NOT NULL CHECK (step IN ('SECURITY', 'PRIVACY', 'BUSINESS', 'COMPLIANCE', 'PROCUREMENT')),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, step, user_id)
);

CREATE TABLE IF NOT EXISTS vendor_data_links (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  activity_id uuid NOT NULL REFERENCES processing_activities(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vendor_id, activity_id)
);
CREATE INDEX IF NOT EXISTS vendor_data_links_org_idx ON vendor_data_links (organization_id, activity_id);

ALTER TABLE vendor_evidence ADD COLUMN IF NOT EXISTS scan_engine text NOT NULL DEFAULT '' CHECK (length(scan_engine) <= 30);
ALTER TABLE vendor_evidence ADD COLUMN IF NOT EXISTS scan_note text NOT NULL DEFAULT '' CHECK (length(scan_note) <= 300);
ALTER TABLE vendor_evidence ADD COLUMN IF NOT EXISTS scanned_at timestamptz;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendor_approvers', 'vendor_data_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_owner', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (current_user = ''consentos_owner'') WITH CHECK (current_user = ''consentos_owner'')', t || '_owner', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO consentos_app', t);
  END LOOP;
END $$;

-- What a vendor receives: the kinds of data it was entered with, plus the data named in the processing activities linked to it.
DROP FUNCTION IF EXISTS vendor_all_data_types(uuid, text[]);
CREATE OR REPLACE FUNCTION vendor_all_data_types(p_vendor uuid, p_types jsonb)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
  SELECT COALESCE(jsonb_agg(m ORDER BY lower(m)), '[]'::jsonb) FROM (SELECT min(x) AS m FROM (
    SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_types) = 'array' THEN p_types ELSE '[]'::jsonb END) AS x
    UNION
    SELECT d FROM vendor_data_links l JOIN processing_activities a ON a.id = l.activity_id
      CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(a.personal_data) = 'array' THEN a.personal_data ELSE '[]'::jsonb END) d
     WHERE l.vendor_id = p_vendor) t GROUP BY lower(x)) u;
$f$;
GRANT EXECUTE ON FUNCTION vendor_all_data_types(uuid, jsonb) TO consentos_app;

DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
