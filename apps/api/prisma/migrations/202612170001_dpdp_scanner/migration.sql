-- DPDP scanner: daily readiness score history, and website scans by URL.

-- One row per organization and day: the weighted DPDP readiness score when it was last worked out that day.
CREATE TABLE IF NOT EXISTS dpdp_readiness_history (
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day              date NOT NULL,
  score            integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  passing          integer NOT NULL DEFAULT 0,
  warnings         integer NOT NULL DEFAULT 0,
  failing          integer NOT NULL DEFAULT 0,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, day)
);

-- A check of a public website against DPDP basics (banner, trackers and cookies before consent, notice, contact).
CREATE TABLE IF NOT EXISTS dpdp_site_scans (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  url              text NOT NULL CHECK (length(url) BETWEEN 8 AND 2000),
  final_url        text,
  score            integer CHECK (score BETWEEN 0 AND 100),
  result           jsonb NOT NULL,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dpdp_site_scans_list_idx ON dpdp_site_scans (organization_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dpdp_readiness_history', 'dpdp_site_scans'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON dpdp_readiness_history TO consentos_app;
GRANT SELECT, INSERT, DELETE ON dpdp_site_scans TO consentos_app;
