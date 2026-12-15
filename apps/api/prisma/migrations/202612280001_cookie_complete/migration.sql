-- Cookie module, completed: trackers that set no cookie (storage, pixels, scripts), and the result of the consent-withdrawal test.
CREATE TABLE IF NOT EXISTS tracker_inventory (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  website_id          uuid NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  kind                text NOT NULL CHECK (kind IN ('STORAGE', 'PIXEL', 'REQUEST')),
  name                text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  host                text NOT NULL DEFAULT '' CHECK (length(host) <= 255),
  vendor              text,
  category            cookie_category NOT NULL,
  set_before_consent  boolean NOT NULL DEFAULT false,
  first_scan_id       uuid REFERENCES cookie_scans(id) ON DELETE SET NULL,
  last_scan_id        uuid REFERENCES cookie_scans(id) ON DELETE SET NULL,
  first_detected_at   timestamptz NOT NULL DEFAULT now(),
  last_detected_at    timestamptz NOT NULL DEFAULT now(),
  archived_at         timestamptz,
  UNIQUE (organization_id, website_id, kind, name, host)
);
CREATE INDEX IF NOT EXISTS tracker_inventory_site_idx ON tracker_inventory (organization_id, website_id) WHERE archived_at IS NULL;
ALTER TABLE tracker_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracker_inventory FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tracker_inventory_tenant_policy ON tracker_inventory;
CREATE POLICY tracker_inventory_tenant_policy ON tracker_inventory USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
DROP POLICY IF EXISTS tracker_inventory_owner ON tracker_inventory;
CREATE POLICY tracker_inventory_owner ON tracker_inventory FOR ALL USING (current_user = 'consentos_owner') WITH CHECK (current_user = 'consentos_owner');
GRANT SELECT, INSERT, UPDATE ON tracker_inventory TO consentos_app;

ALTER TABLE cookie_scans
  ADD COLUMN IF NOT EXISTS withdrawal_result text CHECK (withdrawal_result IN ('WITHDRAWN_OK', 'FAILED', 'NO_CONTROL')),
  ADD COLUMN IF NOT EXISTS withdrawal_detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS tracker_count integer NOT NULL DEFAULT 0 CHECK (tracker_count >= 0);
