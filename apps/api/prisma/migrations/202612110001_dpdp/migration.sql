-- ConsentOS: India DPDP Act 2023 / DPDP Rules 2025 toolkit.
--   dpdp_settings              organization profile: contact person (Rule 9), grievance period (Rule 14(3)),
--                              Significant Data Fiduciary, Third Schedule class, children, exemptions, attestations
--   dpdp_notices               per-website notice draft (Rule 3) and which version is live
--   dpdp_notice_versions       published notices, append-only (no UPDATE / DELETE grant)
--   dpdp_retention_rules       retention per purpose (section 8(7), Rule 8 and the Third Schedule)
--   dpdp_retention_subjects    people tracked for erasure: keyed hash + encrypted id, 48-hour notice, erasure proof
--   dpdp_guardian_requests     verifiable consent of a parent (section 9, Rule 10) or lawful guardian (Rule 11)
--   dpdp_guardian_documents    documents a guardian uploads (encrypted, removed one year after the decision)
-- All tenant tables use forced row-level security.

CREATE TABLE dpdp_settings (
  organization_id     uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  contact_name        text NOT NULL DEFAULT '' CHECK (char_length(contact_name) <= 200),
  contact_role        text NOT NULL DEFAULT 'CONTACT' CHECK (contact_role IN ('DPO', 'CONTACT')),
  contact_email       text NOT NULL DEFAULT '' CHECK (char_length(contact_email) <= 254),
  contact_phone       text NOT NULL DEFAULT '' CHECK (char_length(contact_phone) <= 40),
  contact_address     text NOT NULL DEFAULT '' CHECK (char_length(contact_address) <= 500),
  grievance_url       text NOT NULL DEFAULT '' CHECK (char_length(grievance_url) <= 500),
  grievance_days      integer NOT NULL DEFAULT 30 CHECK (grievance_days BETWEEN 1 AND 90),
  is_sdf              boolean NOT NULL DEFAULT false,
  third_schedule      text NOT NULL DEFAULT 'NONE' CHECK (third_schedule IN ('NONE', 'ECOMMERCE', 'GAMING', 'SOCIAL')),
  children            text NOT NULL DEFAULT 'POSSIBLE' CHECK (children IN ('NO', 'POSSIBLE', 'YES')),
  disability_guardians boolean NOT NULL DEFAULT false,
  exemptions          jsonb NOT NULL DEFAULT '[]'::jsonb,
  attestations        jsonb NOT NULL DEFAULT '{}'::jsonb,
  guardian_link_days  integer NOT NULL DEFAULT 7 CHECK (guardian_link_days BETWEEN 1 AND 30),
  guardian_review     boolean NOT NULL DEFAULT true,
  updated_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dpdp_notices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  website_id        uuid NOT NULL,
  draft             jsonb NOT NULL DEFAULT '{}'::jsonb,
  draft_updated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  draft_updated_at  timestamptz NOT NULL DEFAULT now(),
  live_version      integer,
  banner_link       boolean NOT NULL DEFAULT true,
  UNIQUE (organization_id, website_id),
  FOREIGN KEY (organization_id, website_id) REFERENCES websites(organization_id, id) ON DELETE CASCADE
);

CREATE TABLE dpdp_notice_versions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  website_id       uuid NOT NULL,
  version          integer NOT NULL CHECK (version >= 1),
  content          jsonb NOT NULL,
  sha256           text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  note             text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  reconsent        boolean NOT NULL DEFAULT false,
  published_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  published_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (website_id, version),
  FOREIGN KEY (organization_id, website_id) REFERENCES websites(organization_id, id) ON DELETE CASCADE
);

CREATE TABLE dpdp_retention_rules (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key               text NOT NULL CHECK (key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  name              text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 200),
  description       text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  anchor            text NOT NULL CHECK (anchor IN ('LAST_ACTIVITY', 'PURPOSE_END', 'COLLECTED')),
  period_days       integer NOT NULL CHECK (period_days BETWEEN 1 AND 36500),
  law_days          integer CHECK (law_days IS NULL OR law_days BETWEEN 1 AND 36500),
  law_basis         text NOT NULL DEFAULT '' CHECK (char_length(law_basis) <= 500),
  notify            boolean NOT NULL DEFAULT true,
  third_schedule    boolean NOT NULL DEFAULT false,
  active            boolean NOT NULL DEFAULT true,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, key)
);

CREATE TABLE dpdp_retention_subjects (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  rule_id           uuid NOT NULL,
  subject_hash      text NOT NULL CHECK (subject_hash ~ '^[0-9a-f]{64}$'),
  subject_sealed    text,
  email_sealed      text,
  collected_at      timestamptz NOT NULL DEFAULT now(),
  last_activity_at  timestamptz NOT NULL DEFAULT now(),
  purpose_ended_at  timestamptz,
  due_at            timestamptz,
  notice_sent_at    timestamptz,
  notice_channel    text CHECK (notice_channel IS NULL OR notice_channel IN ('EMAIL', 'WEBHOOK')),
  status            text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'NOTICE_SENT', 'DUE', 'ERASED')),
  erased_at         timestamptz,
  erasure_reference text CHECK (char_length(erasure_reference) <= 200),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rule_id, subject_hash),
  FOREIGN KEY (organization_id, rule_id) REFERENCES dpdp_retention_rules(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX dpdp_retention_subjects_due_idx ON dpdp_retention_subjects (due_at) WHERE status IN ('ACTIVE', 'NOTICE_SENT', 'DUE');
CREATE INDEX dpdp_retention_subjects_org_idx ON dpdp_retention_subjects (organization_id, status, due_at);

CREATE TABLE dpdp_guardian_requests (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  reference             text NOT NULL CHECK (char_length(reference) <= 32),
  kind                  text NOT NULL CHECK (kind IN ('CHILD', 'DISABILITY')),
  website_id            uuid,
  child_hash            text NOT NULL CHECK (child_hash ~ '^[0-9a-f]{64}$'),
  child_sealed          text,
  child_label           text NOT NULL DEFAULT '' CHECK (char_length(child_label) <= 200),
  guardian_name_sealed  text,
  guardian_email_sealed text,
  purposes              jsonb NOT NULL DEFAULT '[]'::jsonb,
  status                text NOT NULL DEFAULT 'SENT'
                        CHECK (status IN ('SENT', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'REFUSED', 'EXPIRED', 'WITHDRAWN')),
  granted               jsonb NOT NULL DEFAULT '[]'::jsonb,
  method                text CHECK (method IS NULL OR method IN ('RECORDS', 'SELF_DECLARED', 'GUARDIAN_ORDER')),
  verification          jsonb NOT NULL DEFAULT '{}'::jsonb,
  submitted_at          timestamptz,
  verified_by           uuid REFERENCES users(id) ON DELETE SET NULL,
  verified_at           timestamptz,
  review_note           text NOT NULL DEFAULT '' CHECK (char_length(review_note) <= 2000),
  withdrawn_at          timestamptz,
  token_hash            text CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
  token_expires_at      timestamptz,
  return_url            text CHECK (char_length(return_url) <= 500),
  created_via           text NOT NULL DEFAULT 'APP' CHECK (created_via IN ('APP', 'API')),
  created_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, reference)
);
CREATE UNIQUE INDEX dpdp_guardian_token_idx ON dpdp_guardian_requests (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX dpdp_guardian_org_idx ON dpdp_guardian_requests (organization_id, status, created_at DESC);
CREATE INDEX dpdp_guardian_child_idx ON dpdp_guardian_requests (organization_id, child_hash);

CREATE TABLE dpdp_guardian_documents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  request_id       uuid NOT NULL,
  file_name        text NOT NULL CHECK (char_length(file_name) <= 255),
  content_type     text NOT NULL CHECK (char_length(content_type) <= 120),
  size_bytes       integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  sha256           text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content          bytea,
  removed_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, request_id) REFERENCES dpdp_guardian_requests(organization_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dpdp_settings','dpdp_notices','dpdp_notice_versions','dpdp_retention_rules','dpdp_retention_subjects',
                           'dpdp_guardian_requests','dpdp_guardian_documents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON dpdp_settings, dpdp_notices, dpdp_retention_subjects, dpdp_guardian_requests, dpdp_guardian_documents TO consentos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON dpdp_retention_rules TO consentos_app;
GRANT SELECT, INSERT ON dpdp_notice_versions TO consentos_app;

-- Narrow lookups for code that does not know the organization yet (same reviewed pattern as the other workers):
--  * the worker finds organizations with retention or guardian work due (ids only);
--  * a guardian's link (random token, stored as SHA-256) resolves to its organization and request.
CREATE POLICY dpdp_subjects_definer ON dpdp_retention_subjects FOR SELECT USING (current_user = 'consentos_owner');
CREATE POLICY dpdp_guardian_definer ON dpdp_guardian_requests FOR SELECT USING (current_user = 'consentos_owner');
CREATE POLICY dpdp_documents_definer ON dpdp_guardian_documents FOR SELECT USING (current_user = 'consentos_owner');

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
     AND COALESCE(g.verified_at, g.updated_at) <= p_now - interval '365 days';
$$;
REVOKE ALL ON FUNCTION dpdp_worker_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dpdp_worker_organization_ids(timestamptz) TO consentos_app;

CREATE OR REPLACE FUNCTION dpdp_guardian_lookup(p_token_hash text)
RETURNS TABLE(organization_id uuid, request_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT g.organization_id, g.id FROM public.dpdp_guardian_requests g
   WHERE g.token_hash = p_token_hash AND p_token_hash ~ '^[0-9a-f]{64}$';
$$;
REVOKE ALL ON FUNCTION dpdp_guardian_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dpdp_guardian_lookup(text) TO consentos_app;
