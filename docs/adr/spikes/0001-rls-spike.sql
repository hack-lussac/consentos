-- Spike for ADR-0002: RLS with transaction-scoped tenant context, enforced for a non-owner app role.
-- Run as owner: psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 -f 0001-rls-spike.sql
DROP SCHEMA IF EXISTS spike CASCADE;
CREATE SCHEMA spike;
GRANT USAGE ON SCHEMA spike TO consentos_app;

CREATE TABLE spike.orgs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL);
CREATE TABLE spike.purposes (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES spike.orgs(id),
  name text NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (organization_id, id)          -- target for composite FKs from child tables
);
GRANT SELECT, INSERT, UPDATE, DELETE ON spike.purposes TO consentos_app;

ALTER TABLE spike.purposes ENABLE ROW LEVEL SECURITY;
ALTER TABLE spike.purposes FORCE ROW LEVEL SECURITY;   -- applies to the owner as well

-- current_setting(name, true) returns NULL when unset -> predicate NULL -> zero rows (fail closed).
CREATE POLICY tenant_isolation ON spike.purposes
  USING      (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

INSERT INTO spike.orgs (id, name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Acme'),
  ('22222222-2222-2222-2222-222222222222', 'Globex');

BEGIN;
SELECT set_config('app.current_org_id', '11111111-1111-1111-1111-111111111111', true);
INSERT INTO spike.purposes (organization_id, name) VALUES ('11111111-1111-1111-1111-111111111111', 'acme-analytics');
COMMIT;
BEGIN;
SELECT set_config('app.current_org_id', '22222222-2222-2222-2222-222222222222', true);
INSERT INTO spike.purposes (organization_id, name) VALUES ('22222222-2222-2222-2222-222222222222', 'globex-marketing');
COMMIT;
