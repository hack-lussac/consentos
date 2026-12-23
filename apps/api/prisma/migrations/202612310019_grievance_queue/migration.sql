-- Grievance queue: what the organization records about each grievance beyond the privacy request itself
-- (category, when it was acknowledged, how it was decided, and any referral to the Data Protection Board). Additive only.
CREATE TABLE IF NOT EXISTS grievance_details (
  organization_id     uuid NOT NULL,
  request_id          uuid NOT NULL,
  category            text NOT NULL DEFAULT '' CHECK (char_length(category) <= 60),
  acknowledged_at     timestamptz,
  acknowledged_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  outcome             text NOT NULL DEFAULT 'NONE' CHECK (outcome IN ('NONE','UPHELD','PARTLY_UPHELD','NOT_UPHELD')),
  outcome_note        text NOT NULL DEFAULT '' CHECK (char_length(outcome_note) <= 3000),
  board_escalated_at  date,
  board_reference     text NOT NULL DEFAULT '' CHECK (char_length(board_reference) <= 120),
  updated_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, request_id),
  FOREIGN KEY (organization_id, request_id) REFERENCES privacy_requests(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS grievance_details_ack_by_fk_idx ON grievance_details (acknowledged_by);
CREATE INDEX IF NOT EXISTS grievance_details_updated_by_fk_idx ON grievance_details (updated_by);

ALTER TABLE grievance_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE grievance_details FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS grievance_details_tenant_policy ON grievance_details;
CREATE POLICY grievance_details_tenant_policy ON grievance_details USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON grievance_details TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
