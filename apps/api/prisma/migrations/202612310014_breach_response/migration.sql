-- Breach response: an action plan per incident, and the vendors involved. Additive only.
CREATE TABLE IF NOT EXISTS breach_actions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  incident_id     uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('CONTAIN','REMEDIATE','PREVENT')),
  title           text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  detail          text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 2000),
  owner_user_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  due_at          timestamptz,
  status          text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','DONE','WAIVED')),
  done_at         timestamptz,
  done_note       text NOT NULL DEFAULT '' CHECK (char_length(done_note) <= 2000),
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, incident_id) REFERENCES breach_incidents(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS breach_actions_incident_idx ON breach_actions (organization_id, incident_id, status, due_at);

CREATE TABLE IF NOT EXISTS breach_vendors (
  organization_id uuid NOT NULL,
  incident_id     uuid NOT NULL,
  vendor_id       uuid NOT NULL,
  role            text NOT NULL DEFAULT 'INVOLVED' CHECK (role IN ('CAUSE','AFFECTED','INVOLVED')),
  note            text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (incident_id, vendor_id),
  FOREIGN KEY (organization_id, incident_id) REFERENCES breach_incidents(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS breach_vendors_vendor_idx ON breach_vendors (organization_id, vendor_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['breach_actions','breach_vendors'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON breach_actions, breach_vendors TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
