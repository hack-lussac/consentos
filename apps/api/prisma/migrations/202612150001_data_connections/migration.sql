-- Customer systems: an organization connects its own Shopify store, HubSpot account or Salesforce org, so a privacy
-- request can find a person's records there and, for an approved erasure request, delete them.
-- Credentials are AES-256-GCM encrypted by the API (CONSENTOS_INTEGRATION_ENCRYPTION_KEY) and never returned.

CREATE TABLE IF NOT EXISTS data_connections (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider         text NOT NULL CHECK (provider IN ('shopify', 'hubspot', 'salesforce')),
  name             text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  config           jsonb NOT NULL DEFAULT '{}',
  secret_encrypted text NOT NULL,
  status           text NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'ok', 'error')),
  last_checked_at  timestamptz,
  last_error       text,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_connections_org_idx ON data_connections (organization_id);
ALTER TABLE data_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS data_connections_tenant_policy ON data_connections;
CREATE POLICY data_connections_tenant_policy ON data_connections
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON data_connections TO consentos_app;

-- Every search and deletion, per system: the proof of what was done. Append-only.
CREATE TABLE IF NOT EXISTS data_connection_runs (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connection_id    uuid REFERENCES data_connections(id) ON DELETE SET NULL,
  request_id       uuid NOT NULL REFERENCES privacy_requests(id) ON DELETE CASCADE,
  action           text NOT NULL CHECK (action IN ('find', 'erase')),
  status           text NOT NULL CHECK (status IN ('found', 'not_found', 'done', 'queued', 'error')),
  provider         text NOT NULL,
  connection_name  text NOT NULL,
  summary          jsonb NOT NULL DEFAULT '{}',
  error            text,
  actor_user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_connection_runs_request_idx ON data_connection_runs (organization_id, request_id, created_at);
ALTER TABLE data_connection_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_connection_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS data_connection_runs_tenant_policy ON data_connection_runs;
CREATE POLICY data_connection_runs_tenant_policy ON data_connection_runs
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT ON data_connection_runs TO consentos_app;
