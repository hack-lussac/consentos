-- ConsentOS Phase 5: tenant-scoped privacy compliance operations.
CREATE TABLE processing_activities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 name varchar(180) NOT NULL, purpose text NOT NULL, lawful_basis varchar(40) NOT NULL,
 data_subjects jsonb NOT NULL DEFAULT '[]', personal_data jsonb NOT NULL DEFAULT '[]',
 recipients jsonb NOT NULL DEFAULT '[]', transfers text, retention text,
 security_measures jsonb NOT NULL DEFAULT '[]', owner_user_id uuid,
 status varchar(24) NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','ACTIVE','UNDER_REVIEW','ARCHIVED')),
 created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT now(), updated_at timestamptz(6) NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id),
 FOREIGN KEY(organization_id,owner_user_id) REFERENCES memberships(organization_id,user_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX processing_activities_org_status_idx ON processing_activities(organization_id,status,updated_at DESC);

CREATE TABLE dpia_assessments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 title varchar(180) NOT NULL, activity_id uuid, description text NOT NULL,
 necessity text NOT NULL DEFAULT '', proportionality text NOT NULL DEFAULT '',
 risks jsonb NOT NULL DEFAULT '[]',
 status varchar(24) NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','IN_REVIEW','APPROVED','REQUIRES_ACTION','CLOSED')),
 created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT now(), updated_at timestamptz(6) NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id),
 FOREIGN KEY(organization_id,activity_id) REFERENCES processing_activities(organization_id,id) ON DELETE SET NULL
);
CREATE INDEX dpia_assessments_org_status_idx ON dpia_assessments(organization_id,status,updated_at DESC);

CREATE TABLE privacy_risks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 title varchar(180) NOT NULL, description text NOT NULL, category varchar(40) NOT NULL,
 likelihood smallint NOT NULL CHECK(likelihood BETWEEN 1 AND 5),
 impact smallint NOT NULL CHECK(impact BETWEEN 1 AND 5),
 risk_score smallint NOT NULL CHECK(risk_score BETWEEN 1 AND 25),
 treatment varchar(16) NOT NULL CHECK(treatment IN ('MITIGATE','ACCEPT','TRANSFER','AVOID')),
 mitigation text NOT NULL DEFAULT '', owner_user_id uuid,
 status varchar(20) NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','IN_TREATMENT','ACCEPTED','CLOSED')),
 created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT now(), updated_at timestamptz(6) NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id),
 FOREIGN KEY(organization_id,owner_user_id) REFERENCES memberships(organization_id,user_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX privacy_risks_org_score_idx ON privacy_risks(organization_id,risk_score DESC,status);

CREATE TABLE compliance_assessments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 name varchar(180) NOT NULL, framework varchar(24) NOT NULL CHECK(framework IN ('DPDP_INDIA','GDPR','ISO_27701','CUSTOM')),
 scope text NOT NULL, due_at timestamptz(6),
 status varchar(24) NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','IN_PROGRESS','READY_FOR_REVIEW','COMPLETED')),
 created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT now(), updated_at timestamptz(6) NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id)
);
CREATE INDEX compliance_assessments_org_status_idx ON compliance_assessments(organization_id,status,due_at);

CREATE TABLE compliance_findings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 assessment_id uuid NOT NULL,
 title varchar(180) NOT NULL, description text NOT NULL,
 severity varchar(16) NOT NULL CHECK(severity IN ('CRITICAL','HIGH','MEDIUM','LOW','OBSERVATION')),
 recommendation text NOT NULL DEFAULT '', owner_user_id uuid, due_at timestamptz(6),
 status varchar(20) NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','IN_PROGRESS','REMEDIATED','ACCEPTED')),
 created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT now(), updated_at timestamptz(6) NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id),
 FOREIGN KEY(organization_id,assessment_id) REFERENCES compliance_assessments(organization_id,id) ON DELETE CASCADE,
 FOREIGN KEY(organization_id,owner_user_id) REFERENCES memberships(organization_id,user_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX compliance_findings_assessment_idx ON compliance_findings(organization_id,assessment_id,status);
CREATE INDEX compliance_findings_due_idx ON compliance_findings(organization_id,due_at) WHERE status IN ('OPEN','IN_PROGRESS');

CREATE TABLE compliance_activity_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 entity_type varchar(32) NOT NULL, entity_id uuid NOT NULL,
 actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
 action varchar(32) NOT NULL, event_data jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX compliance_activity_events_entity_idx ON compliance_activity_events(organization_id,entity_type,entity_id,created_at);

-- Tenant RLS is mandatory for every organization-owned table.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['processing_activities','dpia_assessments','privacy_risks','compliance_assessments','compliance_findings','compliance_activity_events']
 LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())',t||'_tenant_policy',t);
 END LOOP;
END $$;

-- Compliance event history is append-only.
CREATE OR REPLACE FUNCTION app.reject_compliance_event_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'compliance activity events are append-only' USING ERRCODE='55000'; END; $$;
CREATE TRIGGER compliance_activity_events_immutable
BEFORE UPDATE OR DELETE ON compliance_activity_events
FOR EACH ROW EXECUTE FUNCTION app.reject_compliance_event_mutation();
