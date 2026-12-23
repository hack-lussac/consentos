-- Scheduled reports: the board pack PDF emailed on a schedule, and every run kept (with the PDF for the latest runs).
-- Additive only.
CREATE TABLE IF NOT EXISTS report_schedules (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name             text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  kind             text NOT NULL DEFAULT 'BOARD_PACK' CHECK (kind IN ('BOARD_PACK')),
  frequency        text NOT NULL CHECK (frequency IN ('WEEKLY','MONTHLY','QUARTERLY')),
  run_day          smallint NOT NULL CHECK (run_day BETWEEN 0 AND 28),
  period           text NOT NULL DEFAULT '3m' CHECK (period IN ('3m','6m','12m')),
  recipient_users  uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(recipient_users) <= 25),
  extra_emails     text[] NOT NULL DEFAULT '{}' CHECK (cardinality(extra_emails) <= 5),
  enabled          boolean NOT NULL DEFAULT true,
  next_run_at      timestamptz,
  last_run_at      timestamptz,
  last_status      text CHECK (last_status IS NULL OR last_status IN ('OK','PARTIAL','FAILED')),
  last_error       text CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id)
);
CREATE INDEX IF NOT EXISTS report_schedules_org_idx ON report_schedules (organization_id, enabled);
CREATE INDEX IF NOT EXISTS report_schedules_due_idx ON report_schedules (next_run_at) WHERE enabled;
CREATE INDEX IF NOT EXISTS report_schedules_created_by_fk_idx ON report_schedules (created_by);

CREATE TABLE IF NOT EXISTS report_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  schedule_id      uuid NOT NULL,
  ran_at           timestamptz NOT NULL DEFAULT now(),
  trigger          text NOT NULL CHECK (trigger IN ('SCHEDULE','MANUAL')),
  status           text NOT NULL CHECK (status IN ('OK','PARTIAL','FAILED')),
  period           text NOT NULL,
  sent             integer NOT NULL DEFAULT 0,
  failed           integer NOT NULL DEFAULT 0,
  detail           text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 1000),
  file_name        text,
  bytes            integer,
  pdf              bytea,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (organization_id, schedule_id) REFERENCES report_schedules(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS report_runs_schedule_idx ON report_runs (organization_id, schedule_id, ran_at DESC);
CREATE INDEX IF NOT EXISTS report_runs_created_by_fk_idx ON report_runs (created_by);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_schedules','report_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON report_schedules, report_runs TO consentos_app;

-- The worker finds the schedules that are due (ids only), then works inside each organization as usual.
CREATE OR REPLACE FUNCTION report_due_schedules(p_now timestamptz)
RETURNS TABLE(organization_id uuid, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.organization_id, s.id FROM public.report_schedules s
   WHERE s.enabled AND s.next_run_at IS NOT NULL AND s.next_run_at <= p_now ORDER BY s.next_run_at LIMIT 50;
$$;
REVOKE ALL ON FUNCTION report_due_schedules(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_due_schedules(timestamptz) TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
