-- ConsentOS: scheduled cookie scans and change alerts.
-- Additive only. Mirrors the reviewed system-access pattern of 202611070001 (DSR sweep): a SECURITY DEFINER
-- function returns ONLY organization ids with due schedules; each organization is then processed in its own
-- tenant transaction under the normal consentos_app RLS policies.

CREATE TABLE cookie_scan_schedules (
  organization_id uuid NOT NULL,
  website_id uuid NOT NULL,
  origin text NOT NULL,
  frequency text NOT NULL CHECK (frequency IN ('DAILY', 'WEEKLY')),
  enabled boolean NOT NULL DEFAULT true,
  notify_emails boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  last_run_at timestamptz,
  last_scan_id uuid REFERENCES cookie_scans(id) ON DELETE SET NULL,
  last_error text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, website_id),
  CONSTRAINT cookie_scan_schedules_website_fk FOREIGN KEY (organization_id, website_id)
    REFERENCES websites(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX cookie_scan_schedules_due_idx ON cookie_scan_schedules (next_run_at) WHERE enabled;

CREATE TABLE cookie_scan_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  website_id uuid NOT NULL,
  scan_id uuid NOT NULL,
  severity text NOT NULL CHECK (severity IN ('HIGH', 'INFO')),
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT cookie_scan_alerts_website_fk FOREIGN KEY (organization_id, website_id)
    REFERENCES websites(organization_id, id) ON DELETE CASCADE,
  CONSTRAINT cookie_scan_alerts_scan_fk FOREIGN KEY (organization_id, scan_id)
    REFERENCES cookie_scans(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX cookie_scan_alerts_open_idx ON cookie_scan_alerts (organization_id, website_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cookie_scan_schedules', 'cookie_scan_alerts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON cookie_scan_schedules, cookie_scan_alerts TO consentos_app;

-- System access for the scheduler: organization ids with due schedules, nothing else.
CREATE POLICY cookie_scan_schedules_definer_due ON cookie_scan_schedules FOR SELECT
  USING (current_user = 'consentos_owner');

CREATE OR REPLACE FUNCTION cookie_scan_due_organization_ids(p_now timestamptz DEFAULT now())
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT s.organization_id FROM public.cookie_scan_schedules s
   WHERE s.enabled AND s.next_run_at <= p_now;
$$;
REVOKE ALL ON FUNCTION cookie_scan_due_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cookie_scan_due_organization_ids(timestamptz) TO consentos_app;
