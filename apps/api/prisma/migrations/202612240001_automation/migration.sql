-- Automation: the weekly summary email, autopilot (sorts cookies and drafts the privacy notice on its own), a log of what it did,
-- and a heartbeat so the product can tell when its background worker has stopped.
CREATE TABLE IF NOT EXISTS automation_settings (
  organization_id     uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  weekly_summary      boolean NOT NULL DEFAULT true,
  summary_day         smallint NOT NULL DEFAULT 1 CHECK (summary_day BETWEEN 0 AND 6),
  autopilot           boolean NOT NULL DEFAULT true,
  last_summary_at     timestamptz,
  last_summary_score  integer,
  last_autopilot_at   timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE automation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS automation_settings_tenant_policy ON automation_settings;
CREATE POLICY automation_settings_tenant_policy ON automation_settings USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE ON automation_settings TO consentos_app;
DROP POLICY IF EXISTS automation_settings_definer ON automation_settings;
CREATE POLICY automation_settings_definer ON automation_settings FOR SELECT USING (current_user = 'consentos_owner');

CREATE TABLE IF NOT EXISTS automation_log (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('COOKIES_SORTED', 'NOTICE_DRAFTED', 'SUMMARY_SENT')),
  detail           text NOT NULL DEFAULT '' CHECK (length(detail) <= 500),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS automation_log_org_idx ON automation_log (organization_id, created_at DESC);
ALTER TABLE automation_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS automation_log_tenant_policy ON automation_log;
CREATE POLICY automation_log_tenant_policy ON automation_log USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT ON automation_log TO consentos_app;

-- Not tied to one organization: one row per background job, written by the worker each time it runs.
CREATE TABLE IF NOT EXISTS system_heartbeats (
  name       text PRIMARY KEY,
  last_at    timestamptz NOT NULL DEFAULT now(),
  ok         boolean NOT NULL DEFAULT true,
  detail     text NOT NULL DEFAULT '' CHECK (length(detail) <= 500),
  alerted_at timestamptz
);
GRANT SELECT, INSERT, UPDATE ON system_heartbeats TO consentos_app;

-- The worker finds organizations that are due (ids only), then works inside each one as usual.
DROP POLICY IF EXISTS websites_definer_automation ON websites;
CREATE POLICY websites_definer_automation ON websites FOR SELECT USING (current_user = 'consentos_owner');
CREATE OR REPLACE FUNCTION automation_due_organization_ids(p_now timestamptz)
RETURNS TABLE(organization_id uuid, want_autopilot boolean, want_summary boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT x.id, x.ap, x.su FROM (
    SELECT o.id,
      (coalesce(s.autopilot, true) AND (s.last_autopilot_at IS NULL OR s.last_autopilot_at < p_now - interval '30 minutes')
        AND EXISTS (SELECT 1 FROM public.websites w WHERE w.organization_id = o.id)) AS ap,
      (coalesce(s.weekly_summary, true) AND o.created_at < p_now - interval '3 days'
        AND extract(dow FROM p_now AT TIME ZONE 'UTC')::int = coalesce(s.summary_day, 1) AND extract(hour FROM p_now AT TIME ZONE 'UTC')::int >= 4
        AND (s.last_summary_at IS NULL OR s.last_summary_at < p_now - interval '6 days')) AS su
    FROM public.organizations o LEFT JOIN public.automation_settings s ON s.organization_id = o.id
  ) x WHERE x.ap OR x.su LIMIT 200;
$$;
REVOKE ALL ON FUNCTION automation_due_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION automation_due_organization_ids(timestamptz) TO consentos_app;

-- Counts only: scheduled cookie scans that stopped running or keep failing.
CREATE OR REPLACE FUNCTION automation_scan_health(p_now timestamptz)
RETURNS TABLE(stuck integer, failing integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT count(*) FILTER (WHERE s.enabled AND s.next_run_at < p_now - interval '2 days')::int,
         count(*) FILTER (WHERE s.enabled AND s.last_error IS NOT NULL)::int
  FROM public.cookie_scan_schedules s;
$$;
REVOKE ALL ON FUNCTION automation_scan_health(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION automation_scan_health(timestamptz) TO consentos_app;
