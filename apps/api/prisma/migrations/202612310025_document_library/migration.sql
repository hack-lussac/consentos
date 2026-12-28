-- Document library: company documents with versions, expiry dates and optional links to a privacy request or a vendor. Additive only.
CREATE TABLE IF NOT EXISTS library_documents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title            text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 160),
  category         text NOT NULL DEFAULT 'other' CHECK (category IN ('policy', 'agreement', 'certificate', 'audit_evidence', 'notice', 'other')),
  description      text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  link_type        text NOT NULL DEFAULT 'none' CHECK (link_type IN ('none', 'privacy_request', 'vendor')),
  link_id          uuid,
  expires_on       date,
  remind_days      integer NOT NULL DEFAULT 30 CHECK (remind_days BETWEEN 1 AND 365),
  reminder_stage   integer NOT NULL DEFAULT 0 CHECK (reminder_stage BETWEEN 0 AND 3),
  last_reminded_on date,
  current_version  integer NOT NULL DEFAULT 1,
  archived_at      timestamptz,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((link_type = 'none') = (link_id IS NULL))
);
CREATE INDEX IF NOT EXISTS library_documents_org_idx ON library_documents (organization_id, archived_at, expires_on);
CREATE INDEX IF NOT EXISTS library_documents_link_idx ON library_documents (organization_id, link_type, link_id);
CREATE INDEX IF NOT EXISTS library_documents_created_by_fk_idx ON library_documents (created_by);

CREATE TABLE IF NOT EXISTS library_document_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id     uuid NOT NULL REFERENCES library_documents(id) ON DELETE CASCADE,
  version         integer NOT NULL CHECK (version >= 1),
  file_name       text NOT NULL,
  content_type    text NOT NULL,
  size_bytes      integer NOT NULL CHECK (size_bytes > 0),
  sha256          text NOT NULL,
  content         bytea NOT NULL,
  scan_engine     text NOT NULL,
  scan_note       text NOT NULL DEFAULT '',
  change_note     text NOT NULL DEFAULT '' CHECK (char_length(change_note) <= 500),
  uploaded_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version)
);
CREATE INDEX IF NOT EXISTS library_document_versions_org_idx ON library_document_versions (organization_id);
CREATE INDEX IF NOT EXISTS library_document_versions_uploaded_by_fk_idx ON library_document_versions (uploaded_by);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['library_documents', 'library_document_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO consentos_app', t);
  END LOOP;
END $$;

-- The reminder worker runs without a company, so it asks this reviewed function which companies have documents to remind about.
CREATE OR REPLACE FUNCTION document_expiry_organization_ids(p_now timestamptz DEFAULT now())
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT d.organization_id FROM public.library_documents d
   WHERE d.archived_at IS NULL AND d.expires_on IS NOT NULL
     AND d.expires_on <= (p_now AT TIME ZONE 'UTC')::date + d.remind_days;
$$;
REVOKE ALL ON FUNCTION document_expiry_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION document_expiry_organization_ids(timestamptz) TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
