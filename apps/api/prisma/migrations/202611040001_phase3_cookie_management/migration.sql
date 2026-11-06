-- ConsentOS Phase 3: cookie inventory and scan evidence.
-- All tenant-owned tables use the same transaction-local tenant context as Phase 1/2.
CREATE TYPE cookie_category AS ENUM ('NECESSARY','FUNCTIONAL','ANALYTICS','ADVERTISING','UNCLASSIFIED');
CREATE TYPE cookie_scan_status AS ENUM ('COMPLETED','FAILED');

ALTER TABLE websites
ADD CONSTRAINT websites_organization_id_id_unique
UNIQUE (organization_id, id);

CREATE TABLE cookie_scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  website_id uuid NOT NULL,
  status cookie_scan_status NOT NULL,
  target_origin text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  error_code text,
  cookie_count integer NOT NULL DEFAULT 0,
  CONSTRAINT cookie_scans_website_fk FOREIGN KEY (organization_id, website_id)
    REFERENCES websites(organization_id, id) ON DELETE CASCADE,
  CONSTRAINT cookie_scans_org_id_id_unique UNIQUE (organization_id, id),
  CONSTRAINT cookie_scans_count_nonnegative CHECK (cookie_count >= 0)
);
CREATE INDEX cookie_scans_org_website_started_idx ON cookie_scans(organization_id, website_id, started_at DESC);

CREATE TABLE cookie_inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  website_id uuid NOT NULL,
  cookie_name text NOT NULL,
  domain text NOT NULL,
  cookie_path text NOT NULL DEFAULT '/',
  category cookie_category NOT NULL DEFAULT 'UNCLASSIFIED',
  purpose text NOT NULL DEFAULT '',
  provider text,
  duration text,
  is_first_party boolean NOT NULL DEFAULT true,
  secure boolean NOT NULL DEFAULT false,
  http_only boolean NOT NULL DEFAULT false,
  same_site text,
  classification_source text NOT NULL DEFAULT 'manual',
  last_scan_id uuid,
  first_detected_at timestamptz NOT NULL DEFAULT now(),
  last_detected_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT cookie_inventory_website_fk FOREIGN KEY (organization_id, website_id)
    REFERENCES websites(organization_id, id) ON DELETE CASCADE,
  CONSTRAINT cookie_inventory_scan_fk FOREIGN KEY (last_scan_id) REFERENCES cookie_scans(id) ON DELETE SET NULL,
  CONSTRAINT cookie_inventory_unique UNIQUE (organization_id, website_id, cookie_name, domain, cookie_path)
);
CREATE INDEX cookie_inventory_org_website_idx ON cookie_inventory(organization_id, website_id, category) WHERE archived_at IS NULL;

CREATE TABLE cookie_scan_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  scan_id uuid NOT NULL REFERENCES cookie_scans(id) ON DELETE CASCADE,
  cookie_id uuid REFERENCES cookie_inventory(id) ON DELETE SET NULL,
  cookie_name text NOT NULL,
  domain text NOT NULL,
  category cookie_category NOT NULL DEFAULT 'UNCLASSIFIED',
  observed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cookie_scan_results_org_scan_fk FOREIGN KEY (organization_id, scan_id)
    REFERENCES cookie_scans(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX cookie_scan_results_scan_idx ON cookie_scan_results(organization_id, scan_id);

ALTER TABLE cookie_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE cookie_scans FORCE ROW LEVEL SECURITY;
CREATE POLICY cookie_scans_tenant_policy ON cookie_scans
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
ALTER TABLE cookie_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE cookie_inventory FORCE ROW LEVEL SECURITY;
CREATE POLICY cookie_inventory_tenant_policy ON cookie_inventory
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
ALTER TABLE cookie_scan_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE cookie_scan_results FORCE ROW LEVEL SECURITY;
CREATE POLICY cookie_scan_results_tenant_policy ON cookie_scan_results
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
