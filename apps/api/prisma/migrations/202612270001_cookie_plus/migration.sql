-- Cookie module upgrade: how sure the auto-sort is, suggestions waiting for a person, cookies that stopped appearing, and pages covered per scan.
ALTER TABLE cookie_inventory
  ADD COLUMN IF NOT EXISTS confidence text NOT NULL DEFAULT 'high' CHECK (confidence IN ('high', 'medium', 'low')),
  ADD COLUMN IF NOT EXISTS suggested_category cookie_category,
  ADD COLUMN IF NOT EXISTS suggested_provider text,
  ADD COLUMN IF NOT EXISTS suggested_reason text NOT NULL DEFAULT '' CHECK (length(suggested_reason) <= 300),
  ADD COLUMN IF NOT EXISTS missed_scans integer NOT NULL DEFAULT 0 CHECK (missed_scans >= 0),
  ADD COLUMN IF NOT EXISTS lifetime_days integer CHECK (lifetime_days IS NULL OR lifetime_days >= 0);
ALTER TABLE cookie_scans
  ADD COLUMN IF NOT EXISTS pages_scanned integer NOT NULL DEFAULT 1 CHECK (pages_scanned >= 1);
CREATE INDEX IF NOT EXISTS cookie_inventory_suggested_idx ON cookie_inventory (organization_id, website_id) WHERE suggested_category IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS cookie_inventory_stale_idx ON cookie_inventory (organization_id, website_id) WHERE missed_scans >= 3 AND archived_at IS NULL;
