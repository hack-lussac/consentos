-- Staff training and policy sign-off: the organization publishes policies and training, everyone in the team gets them as a to-do,
-- reads them (and passes a short quiz if there is one), and the sign-off is kept as evidence. Re-sign when a new version is published
-- or every N months.
CREATE TABLE IF NOT EXISTS training_items (
  id                 uuid PRIMARY KEY,
  organization_id    uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN ('POLICY', 'TRAINING')),
  title              text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  summary            text NOT NULL DEFAULT '' CHECK (length(summary) <= 500),
  body               text NOT NULL DEFAULT '' CHECK (length(body) <= 40000),
  link_url           text NOT NULL DEFAULT '' CHECK (length(link_url) <= 500),
  quiz               jsonb NOT NULL DEFAULT '[]',
  pass_mark          integer NOT NULL DEFAULT 80 CHECK (pass_mark BETWEEN 1 AND 100),
  recurrence_months  integer CHECK (recurrence_months BETWEEN 1 AND 60),
  due_days           integer NOT NULL DEFAULT 14 CHECK (due_days BETWEEN 1 AND 180),
  version            integer NOT NULL DEFAULT 1,
  status             text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_items_org_idx ON training_items (organization_id, status);

CREATE TABLE IF NOT EXISTS training_assignments (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  item_id          uuid NOT NULL REFERENCES training_items(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_version     integer NOT NULL,
  assigned_at      timestamptz NOT NULL DEFAULT now(),
  due_at           timestamptz NOT NULL,
  completed_at     timestamptz,
  score            integer,
  reminded_at      timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS training_assignments_open_idx ON training_assignments (item_id, user_id) WHERE completed_at IS NULL;
CREATE INDEX IF NOT EXISTS training_assignments_user_idx ON training_assignments (organization_id, user_id);
CREATE INDEX IF NOT EXISTS training_assignments_item_idx ON training_assignments (item_id);

ALTER TABLE training_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE training_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS training_items_tenant_policy ON training_items;
CREATE POLICY training_items_tenant_policy ON training_items USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
ALTER TABLE training_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE training_assignments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS training_assignments_tenant_policy ON training_assignments;
CREATE POLICY training_assignments_tenant_policy ON training_assignments USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON training_items, training_assignments TO consentos_app;

-- The worker finds organizations with sign-offs due soon or late (ids only), then works inside each one as usual.
DROP POLICY IF EXISTS training_assignments_definer ON training_assignments;
CREATE POLICY training_assignments_definer ON training_assignments FOR SELECT USING (current_user = 'consentos_owner');
CREATE OR REPLACE FUNCTION training_due_organization_ids(p_now timestamptz)
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT a.organization_id FROM public.training_assignments a
   WHERE a.completed_at IS NULL AND a.due_at < p_now + interval '2 days'
     AND (a.reminded_at IS NULL OR a.reminded_at < p_now - interval '3 days') LIMIT 200;
$$;
REVOKE ALL ON FUNCTION training_due_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION training_due_organization_ids(timestamptz) TO consentos_app;
