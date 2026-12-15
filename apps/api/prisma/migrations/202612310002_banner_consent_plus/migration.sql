-- Every published version of a website's banner, so an earlier one can be put back.
CREATE TABLE IF NOT EXISTS banner_versions (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  website_id uuid NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  version integer NOT NULL,
  settings jsonb NOT NULL,
  published_at timestamptz(6) NOT NULL DEFAULT now(),
  published_by uuid,
  note varchar(200),
  PRIMARY KEY (organization_id, website_id, version)
);
ALTER TABLE banner_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE banner_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS banner_versions_tenant_policy ON banner_versions;
CREATE POLICY banner_versions_tenant_policy ON banner_versions USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
DROP POLICY IF EXISTS banner_versions_owner ON banner_versions;
CREATE POLICY banner_versions_owner ON banner_versions FOR ALL USING (current_user = 'consentos_owner') WITH CHECK (current_user = 'consentos_owner');
GRANT SELECT, INSERT, DELETE ON banner_versions TO consentos_app;
-- Keep what is live today as the first entry.
INSERT INTO banner_versions (organization_id, website_id, version, settings, published_at, published_by, note)
SELECT organization_id, website_id, version, published, coalesce(published_at, now()), published_by, 'Live when history was turned on'
FROM website_banner_settings WHERE published IS NOT NULL AND version > 0
ON CONFLICT DO NOTHING;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
