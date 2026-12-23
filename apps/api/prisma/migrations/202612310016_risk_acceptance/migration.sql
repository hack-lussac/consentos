-- Risk acceptance sign-off: who accepted a risk, when, and why. Additive and backward compatible.
ALTER TABLE privacy_risks ADD COLUMN IF NOT EXISTS accepted_by uuid REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE privacy_risks ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
ALTER TABLE privacy_risks ADD COLUMN IF NOT EXISTS acceptance_note text;
CREATE INDEX IF NOT EXISTS privacy_risks_accepted_by_fk_idx ON privacy_risks (accepted_by);
CREATE INDEX IF NOT EXISTS privacy_risks_review_idx ON privacy_risks (organization_id, review_at) WHERE status <> 'CLOSED';
