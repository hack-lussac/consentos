-- 0004 consent engine (Phase 2): websites, purposes, immutable consent texts, pseudonymous subjects,
-- append-only hash-chained consent events, and the current-state projection.
-- Mirrors prisma/schema.prisma (schema-drift.test.ts); security objects at the end.

CREATE TYPE "website_status" AS ENUM ('active', 'disabled');
CREATE TYPE "purpose_status" AS ENUM ('active', 'archived');
CREATE TYPE "legal_basis" AS ENUM ('consent', 'contract', 'legal_obligation', 'vital_interests', 'public_task', 'legitimate_interests', 'dpdp_legitimate_use');
CREATE TYPE "consent_action" AS ENUM ('grant', 'deny', 'withdraw');
CREATE TYPE "consent_method" AS ENUM ('banner', 'preference_center', 'api', 'import');
CREATE TYPE "consent_status" AS ENUM ('granted', 'denied', 'withdrawn');

CREATE TABLE "websites" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "status" "website_status" NOT NULL DEFAULT 'active',
    "collect_ip_hash" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "websites_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "websites_public_key_key" ON "websites"("public_key");
CREATE UNIQUE INDEX "websites_organization_id_id_key" ON "websites"("organization_id", "id");

CREATE TABLE "website_origins" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "origin" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "website_origins_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "website_origins_organization_id_website_id_origin_key" ON "website_origins"("organization_id", "website_id", "origin");

CREATE TABLE "consent_purposes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "legal_basis" "legal_basis" NOT NULL,
    "is_essential" BOOLEAN NOT NULL DEFAULT false,
    "expires_after_days" INTEGER,
    "status" "purpose_status" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "consent_purposes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "consent_purposes_organization_id_id_key" ON "consent_purposes"("organization_id", "id");
CREATE UNIQUE INDEX "consent_purposes_organization_id_key_key" ON "consent_purposes"("organization_id", "key");

CREATE TABLE "consent_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "purpose_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "text_hash" BYTEA NOT NULL,
    "notice_url" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "consent_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "consent_versions_organization_id_id_key" ON "consent_versions"("organization_id", "id");
CREATE UNIQUE INDEX "consent_versions_purpose_id_version_key" ON "consent_versions"("purpose_id", "version");

CREATE TABLE "data_subjects" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subject_ref_hmac" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "data_subjects_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "data_subjects_organization_id_id_key" ON "data_subjects"("organization_id", "id");
CREATE UNIQUE INDEX "data_subjects_organization_id_subject_ref_hmac_key" ON "data_subjects"("organization_id", "subject_ref_hmac");

CREATE TABLE "consent_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "seq" BIGINT NOT NULL,
    "data_subject_id" UUID NOT NULL,
    "purpose_id" UUID NOT NULL,
    "consent_version_id" UUID NOT NULL,
    "action" "consent_action" NOT NULL,
    "method" "consent_method" NOT NULL,
    "jurisdiction" TEXT,
    "sdk_version" TEXT,
    "ip_hash" BYTEA,
    "actor_user_id" UUID,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "prev_hash" BYTEA,
    "hash" BYTEA NOT NULL,
    CONSTRAINT "consent_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "consent_events_organization_id_id_key" ON "consent_events"("organization_id", "id");
CREATE UNIQUE INDEX "consent_events_website_id_seq_key" ON "consent_events"("website_id", "seq");
CREATE INDEX "consent_events_organization_id_data_subject_id_occurred_at_idx" ON "consent_events"("organization_id", "data_subject_id", "occurred_at");
CREATE INDEX "consent_events_organization_id_purpose_id_occurred_at_idx" ON "consent_events"("organization_id", "purpose_id", "occurred_at");

CREATE TABLE "consent_records" (
    "organization_id" UUID NOT NULL,
    "data_subject_id" UUID NOT NULL,
    "purpose_id" UUID NOT NULL,
    "status" "consent_status" NOT NULL,
    "consent_version_id" UUID NOT NULL,
    "last_event_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "consent_records_pkey" PRIMARY KEY ("data_subject_id", "purpose_id")
);
CREATE INDEX "consent_records_organization_id_purpose_id_status_idx" ON "consent_records"("organization_id", "purpose_id", "status");

ALTER TABLE "websites" ADD CONSTRAINT "websites_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "website_origins" ADD CONSTRAINT "website_origins_organization_id_website_id_fkey" FOREIGN KEY ("organization_id", "website_id") REFERENCES "websites"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "consent_purposes" ADD CONSTRAINT "consent_purposes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consent_versions" ADD CONSTRAINT "consent_versions_organization_id_purpose_id_fkey" FOREIGN KEY ("organization_id", "purpose_id") REFERENCES "consent_purposes"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "data_subjects" ADD CONSTRAINT "data_subjects_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_organization_id_website_id_fkey" FOREIGN KEY ("organization_id", "website_id") REFERENCES "websites"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_organization_id_data_subject_id_fkey" FOREIGN KEY ("organization_id", "data_subject_id") REFERENCES "data_subjects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_organization_id_purpose_id_fkey" FOREIGN KEY ("organization_id", "purpose_id") REFERENCES "consent_purposes"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_organization_id_consent_version_id_fkey" FOREIGN KEY ("organization_id", "consent_version_id") REFERENCES "consent_versions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_organization_id_data_subject_id_fkey" FOREIGN KEY ("organization_id", "data_subject_id") REFERENCES "data_subjects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_organization_id_purpose_id_fkey" FOREIGN KEY ("organization_id", "purpose_id") REFERENCES "consent_purposes"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_organization_id_consent_version_id_fkey" FOREIGN KEY ("organization_id", "consent_version_id") REFERENCES "consent_versions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===================================================================== security
-- Grants: evidence tables are INSERT/SELECT only; nothing here is hard-deletable except an origin.
GRANT SELECT, INSERT, UPDATE ON websites, consent_purposes, consent_records TO consentos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON website_origins TO consentos_app;
GRANT SELECT, INSERT ON consent_versions, data_subjects, consent_events TO consentos_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['websites', 'website_origins', 'consent_purposes', 'consent_versions', 'data_subjects', 'consent_events', 'consent_records'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())',
      t || '_tenant', t);
  END LOOP;
END $$;

-- Consent evidence and the exact texts people agreed to can never be edited or deleted (not even by the owner).
-- Lawful erasure of a person (Phase 4 DSR) will be an audited maintenance procedure, not an UPDATE.
CREATE TRIGGER consent_events_append_only BEFORE UPDATE OR DELETE ON consent_events
  FOR EACH ROW EXECUTE FUNCTION app.enforce_append_only();
CREATE TRIGGER consent_events_no_truncate BEFORE TRUNCATE ON consent_events
  FOR EACH STATEMENT EXECUTE FUNCTION app.enforce_append_only();
CREATE TRIGGER consent_versions_append_only BEFORE UPDATE OR DELETE ON consent_versions
  FOR EACH ROW EXECUTE FUNCTION app.enforce_append_only();
CREATE TRIGGER consent_versions_no_truncate BEFORE TRUNCATE ON consent_versions
  FOR EACH STATEMENT EXECUTE FUNCTION app.enforce_append_only();

-- Consent purposes keep their key (receipts and integrations reference it).
CREATE FUNCTION app.protect_purpose_key() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.key IS DISTINCT FROM OLD.key OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'consent purpose key is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER consent_purposes_immutable_key BEFORE UPDATE ON consent_purposes
  FOR EACH ROW EXECUTE FUNCTION app.protect_purpose_key();
