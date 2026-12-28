-- Alert emails: extra addresses (up to 5) a company chooses to receive its weekly summary, monthly report and support-access notices,
-- in addition to the people who manage compliance. Stored on the existing automation settings row (already protected per company).
ALTER TABLE automation_settings ADD COLUMN IF NOT EXISTS alert_emails text[] NOT NULL DEFAULT '{}';
DO $$ BEGIN
  ALTER TABLE automation_settings ADD CONSTRAINT automation_settings_alert_emails_max CHECK (cardinality(alert_emails) <= 5);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
