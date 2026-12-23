-- Audit programme: planned internal or external audits, the findings they raise, and the corrective action
-- that fixes each one (fixed, then checked). Additive only.
CREATE TABLE IF NOT EXISTS audit_plans (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  title           text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  scope           text NOT NULL DEFAULT '' CHECK (char_length(scope) <= 3000),
  auditor         text NOT NULL DEFAULT '' CHECK (char_length(auditor) <= 200),
  planned_for     date,
  status          text NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED','IN_PROGRESS','DONE','CANCELLED')),
  summary         text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 3000),
  completed_at    timestamptz,
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id)
);
CREATE INDEX IF NOT EXISTS audit_plans_org_idx ON audit_plans (organization_id, status, planned_for);
CREATE INDEX IF NOT EXISTS audit_plans_created_by_fk_idx ON audit_plans (created_by);

CREATE TABLE IF NOT EXISTS audit_findings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  plan_id           uuid,
  title             text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  detail            text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 3000),
  area              text NOT NULL DEFAULT '' CHECK (char_length(area) <= 120),
  severity          text NOT NULL DEFAULT 'MEDIUM' CHECK (severity IN ('LOW','MEDIUM','HIGH')),
  owner_user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  due_at            timestamptz,
  status            text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','FIXED','VERIFIED','WAIVED')),
  corrective_action text NOT NULL DEFAULT '' CHECK (char_length(corrective_action) <= 3000),
  fixed_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  fixed_at          timestamptz,
  verified_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  verified_at       timestamptz,
  verification_note text NOT NULL DEFAULT '' CHECK (char_length(verification_note) <= 2000),
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, plan_id) REFERENCES audit_plans(organization_id, id)
);
CREATE INDEX IF NOT EXISTS audit_findings_org_idx ON audit_findings (organization_id, status, due_at);
CREATE INDEX IF NOT EXISTS audit_findings_plan_idx ON audit_findings (organization_id, plan_id);
CREATE INDEX IF NOT EXISTS audit_findings_owner_fk_idx ON audit_findings (owner_user_id);
CREATE INDEX IF NOT EXISTS audit_findings_fixed_by_fk_idx ON audit_findings (fixed_by);
CREATE INDEX IF NOT EXISTS audit_findings_verified_by_fk_idx ON audit_findings (verified_by);
CREATE INDEX IF NOT EXISTS audit_findings_created_by_fk_idx ON audit_findings (created_by);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_plans','audit_findings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON audit_plans, audit_findings TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
