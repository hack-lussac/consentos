-- Dashboard analytics: one compliance score per organization per day, so the dashboard can show the trend.
CREATE TABLE IF NOT EXISTS analytics_daily_scores (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day             date NOT NULL,
  score           integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  passing         integer NOT NULL DEFAULT 0 CHECK (passing >= 0),
  warnings        integer NOT NULL DEFAULT 0 CHECK (warnings >= 0),
  failing         integer NOT NULL DEFAULT 0 CHECK (failing >= 0),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, day)
);
ALTER TABLE analytics_daily_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics_daily_scores FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS analytics_daily_scores_tenant_policy ON analytics_daily_scores;
CREATE POLICY analytics_daily_scores_tenant_policy ON analytics_daily_scores
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE ON analytics_daily_scores TO consentos_app;

-- Indexes the report's time-range queries use.
CREATE INDEX IF NOT EXISTS consent_events_org_occurred_idx ON consent_events (organization_id, occurred_at);
CREATE INDEX IF NOT EXISTS privacy_requests_org_created_idx ON privacy_requests (organization_id, created_at);
CREATE INDEX IF NOT EXISTS banner_event_counts_org_day_idx ON banner_event_counts (organization_id, day);
