-- Automation, part 2: new privacy requests are assigned and acknowledged, vendors are added from what the scans find,
-- fix tasks open and close with the findings, and a monthly report is emailed.
ALTER TABLE automation_settings
  ADD COLUMN IF NOT EXISTS auto_requests  boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_vendors   boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_tasks     boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS monthly_report boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS last_report_at timestamptz;

ALTER TABLE automation_log DROP CONSTRAINT IF EXISTS automation_log_kind_check;
ALTER TABLE automation_log ADD CONSTRAINT automation_log_kind_check
  CHECK (kind IN ('COOKIES_SORTED', 'NOTICE_DRAFTED', 'SUMMARY_SENT', 'REQUEST_HANDLED', 'VENDORS_ADDED', 'TASKS_OPENED', 'TASKS_CLOSED', 'REPORT_SENT'));

-- Remembers what was already done for an item, so an email or an assignment never happens twice.
CREATE TABLE IF NOT EXISTS automation_actions (
  kind             text NOT NULL,
  ref_id           uuid NOT NULL,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref_id)
);
ALTER TABLE automation_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_actions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS automation_actions_tenant_policy ON automation_actions;
CREATE POLICY automation_actions_tenant_policy ON automation_actions USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT ON automation_actions TO consentos_app;

DROP POLICY IF EXISTS privacy_requests_definer_automation ON privacy_requests;
CREATE POLICY privacy_requests_definer_automation ON privacy_requests FOR SELECT USING (current_user = 'consentos_owner');

DROP FUNCTION IF EXISTS automation_due_organization_ids(timestamptz);
CREATE OR REPLACE FUNCTION automation_due_organization_ids(p_now timestamptz)
RETURNS TABLE(organization_id uuid, want_autopilot boolean, want_summary boolean, want_report boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT x.id, x.ap, x.su, x.re FROM (
    SELECT o.id,
      (coalesce(s.autopilot, true) AND (s.last_autopilot_at IS NULL OR s.last_autopilot_at < p_now - interval '9 minutes')
        AND (EXISTS (SELECT 1 FROM public.websites w WHERE w.organization_id = o.id)
          OR EXISTS (SELECT 1 FROM public.privacy_requests r WHERE r.organization_id = o.id AND r.completed_at IS NULL))) AS ap,
      (coalesce(s.weekly_summary, true) AND o.created_at < p_now - interval '3 days'
        AND extract(dow FROM p_now AT TIME ZONE 'UTC')::int = coalesce(s.summary_day, 1) AND extract(hour FROM p_now AT TIME ZONE 'UTC')::int >= 4
        AND (s.last_summary_at IS NULL OR s.last_summary_at < p_now - interval '6 days')) AS su,
      (coalesce(s.monthly_report, true) AND o.created_at < p_now - interval '7 days'
        AND extract(day FROM p_now AT TIME ZONE 'UTC')::int = 1 AND extract(hour FROM p_now AT TIME ZONE 'UTC')::int >= 4
        AND (s.last_report_at IS NULL OR s.last_report_at < p_now - interval '25 days')) AS re
    FROM public.organizations o LEFT JOIN public.automation_settings s ON s.organization_id = o.id
  ) x WHERE x.ap OR x.su OR x.re LIMIT 200;
$$;
REVOKE ALL ON FUNCTION automation_due_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION automation_due_organization_ids(timestamptz) TO consentos_app;
