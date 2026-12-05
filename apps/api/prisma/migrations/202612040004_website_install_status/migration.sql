-- ConsentOS: install status of the one-line website snippet.
-- The snippet pings ConsentOS at most every 10 minutes per visitor tab; the latest ping per website is kept
-- here so the dashboard can show "Installed, last seen ..." and warn about unregistered origins or tracking
-- scripts placed before the snippet. Holds no visitor data: an origin, a count and a version.

CREATE TABLE IF NOT EXISTS website_install_status (
  website_id        uuid PRIMARY KEY REFERENCES websites(id) ON DELETE CASCADE,
  organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  last_seen_at      timestamptz NOT NULL,
  last_seen_origin  text NOT NULL CHECK (char_length(last_seen_origin) <= 300),
  origin_allowed    boolean NOT NULL,
  late_trackers     integer NOT NULL DEFAULT 0 CHECK (late_trackers BETWEEN 0 AND 1000),
  sdk_version       text CHECK (char_length(sdk_version) <= 40),
  first_seen_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS website_install_status_org_idx ON website_install_status (organization_id);

ALTER TABLE website_install_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE website_install_status FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS website_install_status_tenant_policy ON website_install_status;
CREATE POLICY website_install_status_tenant_policy ON website_install_status
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());

GRANT SELECT, INSERT, UPDATE ON website_install_status TO consentos_app;
