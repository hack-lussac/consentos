-- Cookie management release 2a: banner settings per website (rules by region, languages, design).
-- "draft" is edited in the app; "published" is what the one-line snippet delivers.
CREATE TABLE website_banner_settings (
  organization_id uuid NOT NULL,
  website_id      uuid NOT NULL,
  draft           jsonb NOT NULL DEFAULT '{}'::jsonb,
  published       jsonb,
  version         integer NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      uuid,
  published_at    timestamptz,
  published_by    uuid,
  PRIMARY KEY (organization_id, website_id),
  FOREIGN KEY (organization_id, website_id) REFERENCES websites(organization_id, id) ON DELETE CASCADE,
  CHECK (octet_length(draft::text) < 200000),
  CHECK (published IS NULL OR octet_length(published::text) < 200000)
);
ALTER TABLE website_banner_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE website_banner_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY website_banner_settings_tenant_policy ON website_banner_settings
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE ON website_banner_settings TO consentos_app;
