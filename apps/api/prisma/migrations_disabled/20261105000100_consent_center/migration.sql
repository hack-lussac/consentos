-- Consent Center foundation: purpose catalogue, consent snapshots and append-only event history.
-- Tenant data is always accessed inside withTenant() and protected by forced RLS.
CREATE TABLE consent_purposes (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  purpose_key text NOT NULL CHECK (purpose_key ~ '^[a-z0-9][a-z0-9._-]{1,79}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 160),
  description text,
  required boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT consent_purposes_org_key_unique UNIQUE (organization_id, purpose_key),
  CONSTRAINT consent_purposes_org_id_unique UNIQUE (organization_id, id)
);
CREATE INDEX consent_purposes_org_active_idx ON consent_purposes(organization_id, active);

CREATE TABLE consent_records (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  subject_key text NOT NULL CHECK (length(subject_key) BETWEEN 16 AND 256),
  purpose_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('granted', 'denied', 'withdrawn')),
  policy_version text NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 80),
  collection_point text NOT NULL CHECK (length(collection_point) BETWEEN 1 AND 120),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  recorded_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT consent_records_purpose_fk FOREIGN KEY (purpose_id)
    REFERENCES consent_purposes(id) ON DELETE RESTRICT,
  CONSTRAINT consent_records_purpose_tenant_fk FOREIGN KEY (organization_id, purpose_id)
    REFERENCES consent_purposes(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT consent_records_org_id_unique UNIQUE (organization_id, id)
);
CREATE INDEX consent_records_org_created_idx ON consent_records(organization_id, created_at DESC);
CREATE INDEX consent_records_org_subject_idx ON consent_records(organization_id, subject_key);
CREATE INDEX consent_records_org_status_idx ON consent_records(organization_id, status);

CREATE TABLE consent_events (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  consent_record_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('granted', 'denied', 'withdrawn')),
  actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  event_data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(event_data) = 'object'),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT consent_events_record_fk FOREIGN KEY (consent_record_id)
    REFERENCES consent_records(id) ON DELETE RESTRICT,
  CONSTRAINT consent_events_record_tenant_fk FOREIGN KEY (organization_id, consent_record_id)
    REFERENCES consent_records(organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX consent_events_org_record_idx ON consent_events(organization_id, consent_record_id, created_at ASC);

GRANT SELECT, INSERT, UPDATE ON consent_purposes TO consentos_app;
GRANT SELECT, INSERT, UPDATE ON consent_records TO consentos_app;
GRANT SELECT, INSERT ON consent_events TO consentos_app;

ALTER TABLE consent_purposes ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_purposes FORCE ROW LEVEL SECURITY;
CREATE POLICY consent_purposes_tenant ON consent_purposes FOR ALL
  USING (organization_id = app.current_org_id())
  WITH CHECK (organization_id = app.current_org_id());

ALTER TABLE consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_records FORCE ROW LEVEL SECURITY;
CREATE POLICY consent_records_tenant ON consent_records FOR ALL
  USING (organization_id = app.current_org_id())
  WITH CHECK (organization_id = app.current_org_id());

ALTER TABLE consent_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_events FORCE ROW LEVEL SECURITY;
CREATE POLICY consent_events_select ON consent_events FOR SELECT
  USING (organization_id = app.current_org_id());
CREATE POLICY consent_events_insert ON consent_events FOR INSERT
  WITH CHECK (organization_id = app.current_org_id());

-- Events are append-only even for the application role.
REVOKE UPDATE, DELETE ON consent_events FROM consentos_app;
