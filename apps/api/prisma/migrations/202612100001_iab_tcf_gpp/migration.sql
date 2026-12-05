-- Cookie management release 4: IAB TCF v2.2 and GPP.
-- Global Vendor List copies (IAB reference data, the same for everyone: no tenant column).
CREATE TABLE iab_vendor_lists (
  version            integer PRIMARY KEY,
  tcf_policy_version integer NOT NULL,
  last_updated       timestamptz,
  fetched_at         timestamptz NOT NULL DEFAULT now(),
  data               jsonb NOT NULL
);
GRANT SELECT, INSERT ON iab_vendor_lists TO consentos_app;

CREATE TABLE website_iab_settings (
  organization_id    uuid NOT NULL,
  website_id         uuid NOT NULL,
  tcf_enabled        boolean NOT NULL DEFAULT false,
  gpp_enabled        boolean NOT NULL DEFAULT false,
  cmp_id             integer NOT NULL DEFAULT 0 CHECK (cmp_id BETWEEN 0 AND 4095),
  cmp_version        integer NOT NULL DEFAULT 1 CHECK (cmp_version BETWEEN 1 AND 4095),
  publisher_cc       text NOT NULL DEFAULT 'IN' CHECK (publisher_cc ~ '^[A-Z]{2}$'),
  tcf_regions        text[] NOT NULL DEFAULT '{EU,UK}',
  vendor_ids         integer[] NOT NULL DEFAULT '{}',
  gpp_state_sections boolean NOT NULL DEFAULT true,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by         uuid,
  PRIMARY KEY (organization_id, website_id),
  FOREIGN KEY (organization_id, website_id) REFERENCES websites(organization_id, id) ON DELETE CASCADE
);
ALTER TABLE website_iab_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE website_iab_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY website_iab_settings_tenant_policy ON website_iab_settings
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE ON website_iab_settings TO consentos_app;
