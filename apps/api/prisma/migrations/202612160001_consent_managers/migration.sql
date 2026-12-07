-- DPDP Consent Managers (section 2(g), section 6(7)-(9), Rule 4 and the First Schedule).
-- A person can give, manage, review and withdraw consent through a Consent Manager registered with the Data
-- Protection Board. An organization connects each Consent Manager its users rely on:
--   * the Consent Manager sends signed consent events to ANTIMORA, which records them in the website's
--     hash-chained consent log (method 'consent_manager');
--   * when the same person changes consent directly with the organization (banner, preference centre, API),
--     ANTIMORA tells the Consent Manager, so both show the same consent.
-- The shared signing secret is AES-256-GCM sealed by the API (DPDP key) and shown once.

ALTER TYPE consent_method ADD VALUE IF NOT EXISTS 'consent_manager';

CREATE TABLE IF NOT EXISTS dpdp_consent_managers (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  website_id       uuid NOT NULL,
  name             text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  registration_no  text NOT NULL CHECK (length(registration_no) BETWEEN 1 AND 80),
  callback_url     text CHECK (callback_url IS NULL OR callback_url ~ '^https://'),
  purpose_map      jsonb NOT NULL DEFAULT '{}',
  secret_sealed    text NOT NULL,
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED')),
  out_cursor       bigint NOT NULL DEFAULT 0,
  received_count   integer NOT NULL DEFAULT 0,
  last_event_at    timestamptz,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, registration_no),
  FOREIGN KEY (organization_id, website_id) REFERENCES websites(organization_id, id) ON DELETE CASCADE
);

-- Every event in either direction: IN = from the Consent Manager, OUT = to it. Idempotent on the sender's id.
CREATE TABLE IF NOT EXISTS dpdp_consent_manager_events (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL,
  manager_id       uuid NOT NULL,
  direction        text NOT NULL CHECK (direction IN ('IN', 'OUT')),
  external_id      text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 120),
  type             text NOT NULL,
  artefact_id      text,
  purposes         jsonb NOT NULL DEFAULT '[]',
  data_subject_id  uuid,
  status           text NOT NULL CHECK (status IN ('PENDING', 'APPLIED', 'REJECTED', 'SENT', 'FAILED')),
  error            text,
  payload          jsonb,
  attempts         integer NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (manager_id, direction, external_id),
  FOREIGN KEY (organization_id, manager_id) REFERENCES dpdp_consent_managers(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS dpdp_cm_events_list_idx ON dpdp_consent_manager_events (organization_id, manager_id, created_at DESC);
CREATE INDEX IF NOT EXISTS dpdp_cm_events_out_idx ON dpdp_consent_manager_events (status, next_attempt_at) WHERE direction = 'OUT';

-- Which people came through which Consent Manager, with the identifier the two sides share (sealed) and the
-- Consent Manager's artefact id, so changes made directly with the organization can be passed back.
CREATE TABLE IF NOT EXISTS dpdp_consent_manager_links (
  organization_id  uuid NOT NULL,
  manager_id       uuid NOT NULL,
  data_subject_id  uuid NOT NULL,
  subject_kind     text NOT NULL CHECK (subject_kind IN ('user', 'visitor')),
  subject_sealed   text NOT NULL,
  artefact_id      text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (manager_id, data_subject_id),
  FOREIGN KEY (organization_id, manager_id) REFERENCES dpdp_consent_managers(organization_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dpdp_consent_managers', 'dpdp_consent_manager_events', 'dpdp_consent_manager_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON dpdp_consent_managers TO consentos_app;
GRANT SELECT, INSERT, UPDATE ON dpdp_consent_manager_events, dpdp_consent_manager_links TO consentos_app;

-- Narrow lookups for code that does not know the organization yet (same reviewed pattern as the other DPDP lookups):
--  * a Consent Manager's signed request names its connection id; this returns only the organization, and the
--    API then checks the signature inside that organization;
--  * the DPDP worker finds organizations with Consent Manager work (ids only).
DROP POLICY IF EXISTS dpdp_cm_definer ON dpdp_consent_managers;
CREATE POLICY dpdp_cm_definer ON dpdp_consent_managers FOR SELECT USING (current_user = 'consentos_owner');
DROP POLICY IF EXISTS dpdp_cm_events_definer ON dpdp_consent_manager_events;
CREATE POLICY dpdp_cm_events_definer ON dpdp_consent_manager_events FOR SELECT USING (current_user = 'consentos_owner');

CREATE OR REPLACE FUNCTION dpdp_consent_manager_lookup(p_id uuid)
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT m.organization_id FROM public.dpdp_consent_managers m WHERE m.id = p_id;
$$;
REVOKE ALL ON FUNCTION dpdp_consent_manager_lookup(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dpdp_consent_manager_lookup(uuid) TO consentos_app;

CREATE OR REPLACE FUNCTION dpdp_worker_organization_ids(p_now timestamptz DEFAULT now())
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.organization_id FROM public.dpdp_retention_subjects s
   WHERE s.status IN ('ACTIVE', 'NOTICE_SENT') AND s.due_at IS NOT NULL AND s.due_at <= p_now + interval '50 hours'
  UNION
  SELECT g.organization_id FROM public.dpdp_guardian_requests g
   WHERE g.status = 'SENT' AND g.token_expires_at IS NOT NULL AND g.token_expires_at <= p_now
  UNION
  SELECT d.organization_id FROM public.dpdp_guardian_documents d
    JOIN public.dpdp_guardian_requests g ON g.id = d.request_id
   WHERE d.content IS NOT NULL AND g.status IN ('VERIFIED', 'REJECTED', 'REFUSED', 'EXPIRED', 'WITHDRAWN')
     AND COALESCE(g.verified_at, g.updated_at) <= p_now - interval '365 days'
  UNION
  SELECT m.organization_id FROM public.dpdp_consent_managers m
   WHERE m.status = 'ACTIVE' AND m.callback_url IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION dpdp_worker_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dpdp_worker_organization_ids(timestamptz) TO consentos_app;
