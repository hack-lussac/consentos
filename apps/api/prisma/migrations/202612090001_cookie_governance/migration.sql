-- Cookie management release 3b: cookie policy versions (with re-consent) and review before changes.
CREATE TABLE cookie_policy_versions (
  organization_id uuid NOT NULL,
  website_id      uuid NOT NULL,
  version         integer NOT NULL CHECK (version > 0),
  published_at    timestamptz NOT NULL DEFAULT now(),
  published_by    uuid,
  note            text NOT NULL DEFAULT '',
  cookies         jsonb NOT NULL,                 -- the cookie list as published
  changes         jsonb NOT NULL DEFAULT '{}',    -- added / removed / changed against the previous version
  reconsent       text[] NOT NULL DEFAULT '{}',   -- categories whose visitors were asked again
  PRIMARY KEY (organization_id, website_id, version),
  FOREIGN KEY (organization_id, website_id) REFERENCES websites(organization_id, id) ON DELETE CASCADE,
  CHECK (octet_length(cookies::text) < 2000000)
);

CREATE TABLE cookie_review_settings (
  organization_id uuid PRIMARY KEY,
  require_review  boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      uuid
);

CREATE TABLE cookie_change_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  cookie_id       uuid NOT NULL REFERENCES cookie_inventory(id) ON DELETE CASCADE,
  requested_by    uuid NOT NULL,
  requested_at    timestamptz NOT NULL DEFAULT now(),
  change          jsonb NOT NULL,                 -- { category?, purpose?, provider? }
  previous        jsonb NOT NULL,
  status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED')),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_note   text NOT NULL DEFAULT ''
);
CREATE INDEX cookie_change_requests_pending_idx ON cookie_change_requests (organization_id, status, requested_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cookie_policy_versions', 'cookie_review_settings', 'cookie_change_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON cookie_policy_versions TO consentos_app;
GRANT SELECT, INSERT, UPDATE ON cookie_review_settings, cookie_change_requests TO consentos_app;
