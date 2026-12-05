-- Cookie management release 1: whole-site audits (crawl + no-action / reject / GPC / accept passes)
-- with findings for cookies, storage, tracker requests, pixels, fingerprinting, banner and cookie risks.

CREATE TABLE cookie_audits (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  website_id       uuid NOT NULL,
  status           text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
  target_origin    text NOT NULL,
  max_pages        integer NOT NULL CHECK (max_pages BETWEEN 1 AND 50),
  tests            jsonb NOT NULL DEFAULT '{}'::jsonb,
  phase            text NOT NULL DEFAULT 'CRAWL',
  progress_done    integer NOT NULL DEFAULT 0,
  progress_total   integer NOT NULL DEFAULT 0,
  pages            jsonb NOT NULL DEFAULT '[]'::jsonb,
  accept_found     boolean,
  reject_found     boolean,
  blocked_requests integer NOT NULL DEFAULT 0,
  violation_count  integer NOT NULL DEFAULT 0,
  warning_count    integer NOT NULL DEFAULT 0,
  info_count       integer NOT NULL DEFAULT 0,
  error            text,
  created_by       uuid,
  started_at       timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz,
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, website_id) REFERENCES websites(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX cookie_audits_website_idx ON cookie_audits (organization_id, website_id, started_at DESC);

CREATE TABLE cookie_audit_findings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  audit_id         uuid NOT NULL,
  phase            text CHECK (phase IN ('NO_ACTION', 'REJECT', 'GPC', 'ACCEPT')),
  kind             text NOT NULL CHECK (kind IN ('COOKIE', 'STORAGE', 'REQUEST', 'PIXEL', 'FINGERPRINT', 'BANNER', 'COOKIE_RISK')),
  severity         text NOT NULL CHECK (severity IN ('VIOLATION', 'WARNING', 'INFO')),
  rule             text NOT NULL,
  name             text NOT NULL,
  host             text NOT NULL DEFAULT '',
  vendor           text,
  category         text NOT NULL,
  page_url         text NOT NULL DEFAULT '',
  detail           jsonb NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (organization_id, audit_id) REFERENCES cookie_audits(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX cookie_audit_findings_audit_idx ON cookie_audit_findings (organization_id, audit_id, severity);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cookie_audits', 'cookie_audit_findings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON cookie_audits TO consentos_app;
GRANT SELECT, INSERT ON cookie_audit_findings TO consentos_app;
