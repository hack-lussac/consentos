-- Automation: weekly cookie scans are switched on by themselves for a new website. The log gets a kind for it.
ALTER TABLE automation_log DROP CONSTRAINT IF EXISTS automation_log_kind_check;
ALTER TABLE automation_log ADD CONSTRAINT automation_log_kind_check
  CHECK (kind IN ('COOKIES_SORTED', 'NOTICE_DRAFTED', 'SUMMARY_SENT', 'REQUEST_HANDLED', 'VENDORS_ADDED', 'TASKS_OPENED', 'TASKS_CLOSED', 'REPORT_SENT', 'SCANS_ON'));

-- A new website should not wait for the next 30-minute round: adding one asks autopilot to run on its next cycle.
CREATE OR REPLACE FUNCTION antimora_nudge_autopilot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.automation_settings SET last_autopilot_at = NULL WHERE organization_id = NEW.organization_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION antimora_nudge_autopilot() FROM PUBLIC;
DROP TRIGGER IF EXISTS websites_nudge_autopilot ON websites;
CREATE TRIGGER websites_nudge_autopilot AFTER INSERT ON websites FOR EACH ROW EXECUTE FUNCTION antimora_nudge_autopilot();
