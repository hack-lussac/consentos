-- Trust Center: one public page per company, showing only what the company chooses to publish. Additive only.
CREATE TABLE IF NOT EXISTS trust_centers (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  enabled         boolean NOT NULL DEFAULT false,
  headline        text NOT NULL DEFAULT '' CHECK (char_length(headline) <= 120),
  about           text NOT NULL DEFAULT '' CHECK (char_length(about) <= 1500),
  contact_email   text NOT NULL DEFAULT '' CHECK (char_length(contact_email) <= 254),
  officer_name    text NOT NULL DEFAULT '' CHECK (char_length(officer_name) <= 120),
  rights_website_id uuid REFERENCES websites(id) ON DELETE SET NULL,
  updated_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trust_centers_website_fk_idx ON trust_centers (rights_website_id);
CREATE INDEX IF NOT EXISTS trust_centers_updated_by_fk_idx ON trust_centers (updated_by);

CREATE TABLE IF NOT EXISTS trust_center_vendors (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id       uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  PRIMARY KEY (organization_id, vendor_id)
);
CREATE INDEX IF NOT EXISTS trust_center_vendors_vendor_fk_idx ON trust_center_vendors (vendor_id);

CREATE TABLE IF NOT EXISTS trust_center_documents (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id     uuid NOT NULL REFERENCES library_documents(id) ON DELETE CASCADE,
  PRIMARY KEY (organization_id, document_id)
);
CREATE INDEX IF NOT EXISTS trust_center_documents_doc_fk_idx ON trust_center_documents (document_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['trust_centers', 'trust_center_vendors', 'trust_center_documents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO consentos_app', t);
  END LOOP;
END $$;

-- The public page knows only a web address. This reviewed function turns it into a company id, and only when the company
-- is active and has switched its Trust Center on. It returns nothing else.
CREATE OR REPLACE FUNCTION trust_center_org(p_slug text)
RETURNS TABLE(organization_id uuid, organization_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT o.id, o.name::text FROM public.organizations o JOIN public.trust_centers t ON t.organization_id = o.id
   WHERE o.slug = p_slug::citext AND o.status = 'active' AND t.enabled;
$$;
REVOKE ALL ON FUNCTION trust_center_org(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION trust_center_org(text) TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
