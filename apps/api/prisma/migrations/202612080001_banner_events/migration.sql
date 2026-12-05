-- Cookie management release 3: anonymous banner counters (views and clicks) as day totals, for banner
-- analytics and A/B tests. No visitor identifiers, IPs or cookies are stored.
CREATE TABLE banner_event_counts (
  organization_id uuid NOT NULL,
  website_id      uuid NOT NULL,
  day             date NOT NULL,
  test_id         text NOT NULL DEFAULT '',
  variant         text NOT NULL CHECK (variant IN ('A', 'B')),
  region          text NOT NULL,
  language        text NOT NULL,
  mode            text NOT NULL,
  page            text NOT NULL,
  event           text NOT NULL CHECK (event IN ('view', 'accept', 'reject', 'custom', 'optout', 'ok', 'prefs')),
  count           bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (organization_id, website_id, day, test_id, variant, region, language, mode, page, event),
  FOREIGN KEY (organization_id, website_id) REFERENCES websites(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX banner_event_counts_day_idx ON banner_event_counts (organization_id, website_id, day);
ALTER TABLE banner_event_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE banner_event_counts FORCE ROW LEVEL SECURITY;
CREATE POLICY banner_event_counts_tenant_policy ON banner_event_counts
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE ON banner_event_counts TO consentos_app;
