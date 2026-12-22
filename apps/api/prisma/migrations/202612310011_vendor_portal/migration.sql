-- Vendor portal, evidence files, assessments with review, and alert de-duplication. Adds tables and columns only.
ALTER TABLE vendor_findings ADD COLUMN IF NOT EXISTS vendor_response text NOT NULL DEFAULT '' CHECK (length(vendor_response) <= 2000);
ALTER TABLE vendor_findings ADD COLUMN IF NOT EXISTS vendor_response_at timestamptz;
ALTER TABLE vendor_subprocessors ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'STAFF' CHECK (source IN ('STAFF', 'VENDOR'));

CREATE TABLE IF NOT EXISTS vendor_portal_links (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  sent_to text NOT NULL DEFAULT '' CHECK (length(sent_to) <= 254),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_portal_links_vendor_idx ON vendor_portal_links (organization_id, vendor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS vendor_evidence (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('CERTIFICATE', 'AUDIT_REPORT', 'POLICY', 'CONTRACT', 'OTHER')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  issuer text NOT NULL DEFAULT '' CHECK (length(issuer) <= 120),
  valid_until date,
  file_name text NOT NULL DEFAULT '' CHECK (length(file_name) <= 255),
  content_type text NOT NULL DEFAULT '' CHECK (length(content_type) <= 100),
  size_bytes integer NOT NULL DEFAULT 0 CHECK (size_bytes BETWEEN 0 AND 10485760),
  sha256 text NOT NULL DEFAULT '',
  content bytea,
  url text NOT NULL DEFAULT '' CHECK (length(url) <= 500),
  source text NOT NULL DEFAULT 'STAFF' CHECK (source IN ('STAFF', 'VENDOR')),
  status text NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN ('PENDING_REVIEW', 'ACCEPTED', 'REJECTED')),
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text NOT NULL DEFAULT '' CHECK (length(review_note) <= 1000),
  added_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (content IS NOT NULL OR url <> '')
);
CREATE INDEX IF NOT EXISTS vendor_evidence_vendor_idx ON vendor_evidence (organization_id, vendor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vendor_evidence_expiry_idx ON vendor_evidence (organization_id, valid_until) WHERE status = 'ACCEPTED';

CREATE TABLE IF NOT EXISTS vendor_assessment_templates (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  questions jsonb NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS vendor_assessment_templates_name_idx ON vendor_assessment_templates (organization_id, lower(name));

CREATE TABLE IF NOT EXISTS vendor_assessments (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  template_name text NOT NULL CHECK (length(template_name) <= 120),
  questions jsonb NOT NULL,
  answers jsonb NOT NULL DEFAULT '{}',
  review jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SENT', 'SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED')),
  round integer NOT NULL DEFAULT 1,
  due_date date,
  score integer CHECK (score IS NULL OR score BETWEEN 0 AND 100),
  history jsonb NOT NULL DEFAULT '[]',
  submitted_by_name text NOT NULL DEFAULT '' CHECK (length(submitted_by_name) <= 120),
  submitted_at timestamptz,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_assessments_vendor_idx ON vendor_assessments (organization_id, vendor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS vendor_alert_log (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (length(kind) <= 40),
  ref text NOT NULL CHECK (length(ref) <= 80),
  bucket text NOT NULL CHECK (length(bucket) <= 40),
  sent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, kind, ref, bucket)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendor_portal_links', 'vendor_evidence', 'vendor_assessment_templates', 'vendor_assessments', 'vendor_alert_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_owner', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (current_user = ''consentos_owner'') WITH CHECK (current_user = ''consentos_owner'')', t || '_owner', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO consentos_app', t);
  END LOOP;
END $$;

-- The vendor has no account. This is the only way in: it finds one live link by the hash of its private token and says which vendor it belongs to.
CREATE OR REPLACE FUNCTION vendor_portal_resolve(p_hash bytea)
RETURNS TABLE(organization_id uuid, vendor_id uuid, link_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN QUERY
    UPDATE public.vendor_portal_links l SET last_used_at = now()
     WHERE l.token_hash = p_hash AND l.revoked_at IS NULL AND l.expires_at > now()
    RETURNING l.organization_id, l.vendor_id, l.id;
END $$;
REVOKE ALL ON FUNCTION vendor_portal_resolve(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vendor_portal_resolve(bytea) TO consentos_app;

DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;

-- The reminder worker runs without a signed-in user; this lists only organization ids that have live vendors.
CREATE OR REPLACE FUNCTION vendor_alert_organization_ids()
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT v.organization_id FROM public.vendors v WHERE v.status <> 'OFFBOARDED' LIMIT 500;
$$;
REVOKE ALL ON FUNCTION vendor_alert_organization_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vendor_alert_organization_ids() TO consentos_app;
