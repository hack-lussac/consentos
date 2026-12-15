-- Data discovery: find where personal data lives. An organization adds sources (a PostgreSQL database, an exported file,
-- a pasted column list, a website's forms, or a connected system). Each scan classifies columns and fields (email, Aadhaar,
-- card number, health data...). Only column names, counts and masked samples are stored, never the data itself.

CREATE TABLE IF NOT EXISTS discovery_sources (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  type             text NOT NULL CHECK (type IN ('POSTGRES', 'FILE', 'SCHEMA', 'WEBSITE', 'CONNECTION')),
  name             text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  config           jsonb NOT NULL DEFAULT '{}',
  secret_encrypted text,
  owner_user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  schedule         text NOT NULL DEFAULT 'MANUAL' CHECK (schedule IN ('MANUAL', 'DAILY', 'WEEKLY', 'MONTHLY')),
  next_scan_at     timestamptz,
  status           text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'SCANNING', 'OK', 'ERROR')),
  last_scan_at     timestamptz,
  last_error       text,
  stats            jsonb NOT NULL DEFAULT '{}',
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS discovery_sources_org_idx ON discovery_sources (organization_id);
CREATE INDEX IF NOT EXISTS discovery_sources_due_idx ON discovery_sources (next_scan_at) WHERE next_scan_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS discovery_scans (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_id        uuid NOT NULL REFERENCES discovery_sources(id) ON DELETE CASCADE,
  status           text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'DONE', 'FAILED')),
  trigger          text NOT NULL DEFAULT 'USER' CHECK (trigger IN ('USER', 'SCHEDULE')),
  started_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz,
  stats            jsonb NOT NULL DEFAULT '{}',
  error            text,
  actor_user_id    uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS discovery_scans_source_idx ON discovery_scans (organization_id, source_id, started_at DESC);

CREATE TABLE IF NOT EXISTS discovery_findings (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_id        uuid NOT NULL REFERENCES discovery_sources(id) ON DELETE CASCADE,
  location         text NOT NULL,
  column_name      text NOT NULL,
  data_type        text,
  kind             text NOT NULL,
  category         text NOT NULL,
  sensitivity      text NOT NULL CHECK (sensitivity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  confidence       integer NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  basis            text NOT NULL CHECK (basis IN ('NAME', 'VALUES', 'BOTH', 'KEYWORD')),
  match_ratio      numeric(4, 3),
  sampled          integer NOT NULL DEFAULT 0,
  row_estimate     bigint,
  samples          jsonb NOT NULL DEFAULT '[]',
  notes            jsonb NOT NULL DEFAULT '[]',
  status           text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'CONFIRMED', 'DISMISSED', 'RESOLVED')),
  review_note      text,
  reviewed_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at      timestamptz,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  last_scan_id     uuid,
  UNIQUE (source_id, location, column_name)
);
CREATE INDEX IF NOT EXISTS discovery_findings_org_idx ON discovery_findings (organization_id, status, sensitivity);
CREATE INDEX IF NOT EXISTS discovery_findings_source_idx ON discovery_findings (organization_id, source_id);

-- Words an organization uses in its own column names ("aadhar_scan", "guardian_phone") and the kind of data each one means.
CREATE TABLE IF NOT EXISTS discovery_keywords (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  word             text NOT NULL CHECK (length(word) BETWEEN 2 AND 40),
  kind             text NOT NULL,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, word)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['discovery_sources', 'discovery_scans', 'discovery_findings', 'discovery_keywords'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO consentos_app', t);
  END LOOP;
END $$;

-- The background worker finds sources whose scan is due (ids only), then works inside each organization as usual.
DROP POLICY IF EXISTS discovery_sources_definer ON discovery_sources;
CREATE POLICY discovery_sources_definer ON discovery_sources FOR SELECT USING (current_user = 'consentos_owner');
CREATE OR REPLACE FUNCTION discovery_due_sources(p_now timestamptz)
RETURNS TABLE(organization_id uuid, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.organization_id, s.id FROM public.discovery_sources s
   WHERE s.next_scan_at IS NOT NULL AND s.next_scan_at <= p_now AND s.schedule <> 'MANUAL' AND s.type IN ('POSTGRES', 'WEBSITE', 'SCHEMA', 'CONNECTION')
   ORDER BY s.next_scan_at LIMIT 50;
$$;
REVOKE ALL ON FUNCTION discovery_due_sources(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION discovery_due_sources(timestamptz) TO consentos_app;
