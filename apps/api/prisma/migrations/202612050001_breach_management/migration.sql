-- ConsentOS: personal data breach management (DPDP Rules 2025 Rule 7, GDPR Art. 33/34, CERT-In).
-- Six tenant tables with forced row-level security. breach_events is append-only (no UPDATE/DELETE grant).
-- Affected people's contact details are removed 90 days after the incident closes (worker), keeping the
-- keyed hash and notice status as proof. Names and email addresses are stored encrypted (AES-256-GCM).

CREATE TABLE breach_incidents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  reference         text NOT NULL CHECK (char_length(reference) <= 32),
  title             text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  description       text NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  stage             text NOT NULL DEFAULT 'REPORTED'
                    CHECK (stage IN ('REPORTED','ASSESSING','CONTAINING','NOTIFYING','REMEDIATING','CLOSED','NOT_REPORTABLE')),
  severity          text NOT NULL DEFAULT 'MEDIUM' CHECK (severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  began_at          timestamptz,
  aware_at          timestamptz NOT NULL,
  contained_at      timestamptz,
  closed_at         timestamptz,
  systems           jsonb NOT NULL DEFAULT '[]'::jsonb,
  data_categories   jsonb NOT NULL DEFAULT '[]'::jsonb,
  sensitive_data    boolean NOT NULL DEFAULT false,
  children_data     boolean NOT NULL DEFAULT false,
  people_estimate   integer CHECK (people_estimate IS NULL OR people_estimate >= 0),
  cert_in_applies   boolean NOT NULL DEFAULT false,
  gdpr_applies      boolean NOT NULL DEFAULT false,
  reportable        boolean,
  assessment        jsonb NOT NULL DEFAULT '{}'::jsonb,
  assessment_reasons text NOT NULL DEFAULT '' CHECK (char_length(assessment_reasons) <= 5000),
  root_cause        text NOT NULL DEFAULT '' CHECK (char_length(root_cause) <= 10000),
  lessons_learned   text NOT NULL DEFAULT '' CHECK (char_length(lessons_learned) <= 10000),
  mitigation        text NOT NULL DEFAULT '' CHECK (char_length(mitigation) <= 10000),
  contact_details   text NOT NULL DEFAULT '' CHECK (char_length(contact_details) <= 1000),
  owner_user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, reference)
);
CREATE INDEX breach_incidents_open_idx ON breach_incidents (organization_id, stage, aware_at DESC);

CREATE TABLE breach_deadlines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  incident_id      uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('BOARD_INITIAL','BOARD_REPORT','PEOPLE','CERT_IN','GDPR_SA')),
  due_at           timestamptz NOT NULL,
  met_at           timestamptz,
  waived           boolean NOT NULL DEFAULT false,
  extended_to      timestamptz,
  extension_reason text CHECK (char_length(extension_reason) <= 2000),
  last_reminder    text,
  UNIQUE (incident_id, kind),
  FOREIGN KEY (organization_id, incident_id) REFERENCES breach_incidents(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX breach_deadlines_due_idx ON breach_deadlines (COALESCE(extended_to, due_at)) WHERE met_at IS NULL AND NOT waived;

CREATE TABLE breach_affected_people (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  incident_id      uuid NOT NULL,
  subject_hash     text NOT NULL,
  name             text CHECK (char_length(name) <= 1000),
  email            text CHECK (char_length(email) <= 1000),
  source           text NOT NULL CHECK (source IN ('PRIVACY_REQUESTS','UPLOAD','MANUAL')),
  notice_status    text NOT NULL DEFAULT 'PENDING' CHECK (notice_status IN ('PENDING','SENT','FAILED','SKIPPED')),
  sent_at          timestamptz,
  attempts         integer NOT NULL DEFAULT 0,
  last_error       text,
  contact_removed_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (incident_id, subject_hash),
  FOREIGN KEY (organization_id, incident_id) REFERENCES breach_incidents(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX breach_people_status_idx ON breach_affected_people (incident_id, notice_status);

CREATE TABLE breach_notices (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  incident_id      uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('BOARD_INITIAL','BOARD_REPORT','PEOPLE','CERT_IN','GDPR_SA')),
  subject          text NOT NULL CHECK (char_length(subject) <= 300),
  body             text NOT NULL CHECK (char_length(body) <= 20000),
  status           text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','SENDING','SENT')),
  version          integer NOT NULL DEFAULT 1,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at      timestamptz,
  sent_at          timestamptz,
  reference        text CHECK (char_length(reference) <= 200),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (incident_id, kind),
  FOREIGN KEY (organization_id, incident_id) REFERENCES breach_incidents(organization_id, id) ON DELETE CASCADE
);

CREATE TABLE breach_evidence (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  incident_id      uuid NOT NULL,
  file_name        text NOT NULL CHECK (char_length(file_name) <= 255),
  content_type     text NOT NULL CHECK (char_length(content_type) <= 120),
  size_bytes       integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256           text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content          bytea NOT NULL,
  description      text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  added_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, incident_id) REFERENCES breach_incidents(organization_id, id) ON DELETE CASCADE
);

CREATE TABLE breach_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  incident_id      uuid NOT NULL,
  action           text NOT NULL CHECK (char_length(action) <= 80),
  detail           jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, incident_id) REFERENCES breach_incidents(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX breach_events_incident_idx ON breach_events (incident_id, created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['breach_incidents','breach_deadlines','breach_affected_people','breach_notices','breach_evidence','breach_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON breach_incidents, breach_deadlines, breach_affected_people, breach_notices TO consentos_app;
GRANT SELECT, INSERT, DELETE ON breach_evidence TO consentos_app;
GRANT SELECT, INSERT ON breach_events TO consentos_app;

-- The background worker finds organizations with work to do through this one narrow function
-- (organization ids only), the same reviewed pattern as the DSR and cookie-scan workers.
CREATE POLICY breach_deadlines_definer_due ON breach_deadlines FOR SELECT USING (current_user = 'consentos_owner');
CREATE POLICY breach_incidents_definer_due ON breach_incidents FOR SELECT USING (current_user = 'consentos_owner');
CREATE POLICY breach_notices_definer_due ON breach_notices FOR SELECT USING (current_user = 'consentos_owner');
CREATE POLICY breach_people_definer_due ON breach_affected_people FOR SELECT USING (current_user = 'consentos_owner');

CREATE OR REPLACE FUNCTION breach_worker_organization_ids(p_now timestamptz DEFAULT now())
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT d.organization_id FROM public.breach_deadlines d
    JOIN public.breach_incidents i ON i.id = d.incident_id
   WHERE d.met_at IS NULL AND NOT d.waived AND i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE')
     AND COALESCE(d.extended_to, d.due_at) <= p_now + interval '26 hours'
  UNION
  SELECT n.organization_id FROM public.breach_notices n WHERE n.status = 'SENDING'
  UNION
  SELECT p.organization_id FROM public.breach_affected_people p
    JOIN public.breach_incidents i ON i.id = p.incident_id
   WHERE p.email IS NOT NULL AND i.closed_at IS NOT NULL AND i.closed_at <= p_now - interval '90 days';
$$;
REVOKE ALL ON FUNCTION breach_worker_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION breach_worker_organization_ids(timestamptz) TO consentos_app;
