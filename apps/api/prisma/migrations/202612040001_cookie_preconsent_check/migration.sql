-- ConsentOS: browser cookie scanner with a pre-consent check, and known-cookie auto-classification.
-- Additive only: existing rows keep working; new columns get safe defaults.

-- Was this cookie present before the visitor gave consent (in the latest scan that saw it)?
ALTER TABLE cookie_inventory
  ADD COLUMN IF NOT EXISTS set_before_consent boolean NOT NULL DEFAULT false;

ALTER TABLE cookie_scans
  ADD COLUMN IF NOT EXISTS scan_mode text NOT NULL DEFAULT 'HTTP',
  ADD COLUMN IF NOT EXISTS violation_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS review_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS consent_action text;
ALTER TABLE cookie_scans DROP CONSTRAINT IF EXISTS cookie_scans_mode_check;
ALTER TABLE cookie_scans ADD CONSTRAINT cookie_scans_mode_check CHECK (scan_mode IN ('HTTP', 'BROWSER'));
ALTER TABLE cookie_scans DROP CONSTRAINT IF EXISTS cookie_scans_precheck_counts_check;
ALTER TABLE cookie_scans ADD CONSTRAINT cookie_scans_precheck_counts_check CHECK (violation_count >= 0 AND review_count >= 0);
ALTER TABLE cookie_scans DROP CONSTRAINT IF EXISTS cookie_scans_consent_action_check;
ALTER TABLE cookie_scans ADD CONSTRAINT cookie_scans_consent_action_check
  CHECK (consent_action IS NULL OR consent_action IN ('ACCEPTED', 'NO_BANNER_FOUND', 'NOT_ATTEMPTED'));

ALTER TABLE cookie_scan_results
  ADD COLUMN IF NOT EXISTS phase text NOT NULL DEFAULT 'PRE_CONSENT',
  ADD COLUMN IF NOT EXISTS set_before_consent boolean NOT NULL DEFAULT false;
ALTER TABLE cookie_scan_results DROP CONSTRAINT IF EXISTS cookie_scan_results_phase_check;
ALTER TABLE cookie_scan_results ADD CONSTRAINT cookie_scan_results_phase_check CHECK (phase IN ('PRE_CONSENT', 'POST_CONSENT'));

CREATE INDEX IF NOT EXISTS cookie_inventory_preconsent_idx
  ON cookie_inventory (organization_id, website_id)
  WHERE set_before_consent AND archived_at IS NULL;
