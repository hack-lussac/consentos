-- ConsentOS: Records & Risks 2.0 (data list, risk register, guided DPIA, law checklist with evidence).
-- Extends the Phase 5 tables in place (existing records keep working) and adds:
--   records_activity_versions      every change to a data-list entry, append-only
--   records_evidence_files         files attached to a checklist control, DPIA, risk or data-list entry
--   records_assessment_snapshots   checklist score over time (trend)
-- and a fuller DPDP control library mapped to the Act and the DPDP Rules 2025.

ALTER TABLE processing_activities
  ADD COLUMN IF NOT EXISTS systems jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS vendors jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS flags jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS source varchar(16) NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'TEMPLATE', 'DISCOVERED')),
  ADD COLUMN IF NOT EXISTS source_ref text,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS review_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE privacy_risks
  ADD COLUMN IF NOT EXISTS activity_id uuid,
  ADD COLUMN IF NOT EXISTS residual_likelihood smallint CHECK (residual_likelihood IS NULL OR residual_likelihood BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS residual_impact smallint CHECK (residual_impact IS NULL OR residual_impact BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS due_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS review_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS source varchar(16) NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'SUGGESTED', 'DPIA')),
  ADD COLUMN IF NOT EXISTS source_ref text,
  ADD COLUMN IF NOT EXISTS actions jsonb NOT NULL DEFAULT '[]'::jsonb;
DO $$ BEGIN
  ALTER TABLE privacy_risks ADD CONSTRAINT privacy_risks_activity_fk FOREIGN KEY (organization_id, activity_id)
    REFERENCES processing_activities(organization_id, id) DEFERRABLE INITIALLY DEFERRED;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS privacy_risks_source_ref_idx ON privacy_risks (organization_id, source_ref) WHERE source_ref IS NOT NULL AND status <> 'CLOSED';

ALTER TABLE dpia_assessments
  ADD COLUMN IF NOT EXISTS screening jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS submitted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS decision_comment text NOT NULL DEFAULT '' CHECK (char_length(decision_comment) <= 3000),
  ADD COLUMN IF NOT EXISTS review_due_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE privacy_framework_controls
  ADD COLUMN IF NOT EXISTS reference varchar(120) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS plain_title varchar(200) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS how_to_show text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS auto_checks text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS applies_when varchar(24),
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 1000;

INSERT INTO privacy_framework_controls (framework, control_code, domain, title, guidance, is_starter, reference, plain_title, how_to_show, auto_checks, applies_when, sort_order) VALUES
('DPDP_INDIA','DPDP-N1','Notice and consent','Notice before collecting personal data','Give a standalone notice with an itemised list of personal data, the purposes, and how to withdraw consent, use rights and complain to the Board.',false,'s.5, Rule 3','People are told what you collect and why, before you collect it','A published DPDP notice for each website and app; screenshots of where it is shown.','{R:NOTICE,R:NOTICE_AT_CONSENT}',NULL,10),
('DPDP_INDIA','DPDP-N2','Notice and consent','Notice in English or an Eighth Schedule language','The person can read the notice in English or any language of the Eighth Schedule to the Constitution.',false,'s.5(3)','The notice is available in the languages your users read','Translated notice versions.','{R:NOTICE_LANGUAGES}',NULL,20),
('DPDP_INDIA','DPDP-N3','Notice and consent','Valid consent','Consent is free, specific, informed, unconditional and unambiguous, given by a clear affirmative action, and limited to the data needed for the purpose.',false,'s.6(1)','People really choose: nothing is pre-ticked and nothing tracks before they agree','Banner settings (opt-in in India), site audit and cookie scan results.','{P:COOKIE_PRECONSENT,P:CONSENT_NOTICES}',NULL,30),
('DPDP_INDIA','DPDP-N4','Notice and consent','Withdrawal as easy as consent','The person can withdraw consent with comparable ease, and processing stops within a reasonable time.',false,'s.6(4), s.6(6)','Taking consent back is as easy as giving it','Preference centre link on every page; withdrawal records.','{P:CONSENT_RECORDS}',NULL,40),
('DPDP_INDIA','DPDP-N5','Notice and consent','Proof of consent','You can prove that notice was given and consent obtained.',false,'s.6(10)','You can prove who agreed to what, and when','Consent records with notice versions; tamper-evident chain.','{P:CONSENT_RECORDS}',NULL,50),
('DPDP_INDIA','DPDP-N6','Notice and consent','Legitimate uses documented','Processing without consent relies only on the legitimate uses in section 7.',false,'s.7','Where you don''t ask consent, the law allows it and you wrote down why','Data list entries with the legal basis and reasoning.','{R:LEGITIMATE_USES}',NULL,60),
('DPDP_INDIA','DPDP-R1','Rights and grievances','Right to access information','On request, give a summary of the personal data processed, the processing, and who it was shared with.',false,'s.11, Rule 14','People can get a summary of their data','Request workflow with response times.','{P:DSR_DEADLINES}',NULL,110),
('DPDP_INDIA','DPDP-R2','Rights and grievances','Correction and erasure','Correct, complete, update and erase personal data on request, unless retention is needed for the purpose or by law.',false,'s.12, Rule 14','People can fix or delete their data','Completed correction and erasure requests.','{P:DSR_DEADLINES}',NULL,120),
('DPDP_INDIA','DPDP-R3','Rights and grievances','Grievance redressal within 90 days','Run a grievance system that responds within a reasonable period, at most 90 days.',false,'s.13, Rule 14(3)','Complaints get an answer within 90 days at most','Grievance page; request register with dates.','{R:GRIEVANCE}',NULL,130),
('DPDP_INDIA','DPDP-R4','Rights and grievances','Nomination','The person can nominate someone to exercise their rights in case of death or incapacity.',false,'s.14, Rule 14','People can name someone to act for them','Nomination option in your request portal.','{}',NULL,140),
('DPDP_INDIA','DPDP-R5','Rights and grievances','Published contact person or DPO','Publish the business contact of the DPO or a person who answers questions about processing.',false,'s.8(9), Rule 9','Someone is named to answer privacy questions','Contact details on the notice and website.','{R:CONTACT}',NULL,150),
('DPDP_INDIA','DPDP-O1','Your obligations','Records of processing (good practice)','Keep a list of what personal data you process, why, where, with whom and for how long. Not named in the Act, but needed to meet it.',false,'Good practice','You keep a list of the personal data you use','The data list (records of processing) with owners and review dates.','{P:ROPA}',NULL,210),
('DPDP_INDIA','DPDP-O2','Your obligations','Accuracy','Personal data used for decisions about the person, or shared with another fiduciary, is complete, accurate and consistent.',false,'s.8(3)','Data you use to decide about people is accurate','Data quality checks; correction process.','{}',NULL,220),
('DPDP_INDIA','DPDP-O3','Your obligations','Processors under contract','Data processors act only under a valid contract.',false,'s.8(2)','Every vendor handling your data has a contract','Signed data processing agreements; vendor list.','{R:PROCESSOR_CONTRACTS,X:VENDOR_CONTRACTS}',NULL,230),
('DPDP_INDIA','DPDP-O4','Your obligations','Reasonable security safeguards','Encryption, masking or tokenisation; access control; logging and monitoring; backups; and these written into processor contracts.',false,'s.8(5), Rule 6','Data is protected: encrypted, access-controlled and backed up','Security policy, access reviews, encryption settings.','{R:SECURITY}',NULL,240),
('DPDP_INDIA','DPDP-O5','Your obligations','Logs kept for one year','Keep logs and related personal data of processing for at least one year for the purposes in the Seventh Schedule.',false,'Rule 6(1)(e), Rule 8(3)','Access logs are kept for at least a year','Log retention settings.','{R:LOGS_ONE_YEAR}',NULL,250),
('DPDP_INDIA','DPDP-O6','Your obligations','Breach intimation','Tell the Board and each affected person of a personal data breach without delay, and the Board in detail within 72 hours.',false,'s.8(6), Rule 7','Data leaks are reported on time','Breach register with deadlines met; incident response plan.','{P:BREACHES,R:BREACH_PLAN}',NULL,260),
('DPDP_INDIA','DPDP-O7','Your obligations','Erasure when the purpose is served','Erase personal data when consent is withdrawn or the purpose is no longer served, unless a law requires keeping it.',false,'s.8(7)','Data is deleted when you no longer need it','Retention rules; erasure confirmations.','{R:RETENTION_RULES,R:ERASURE}',NULL,270),
('DPDP_INDIA','DPDP-O8','Your obligations','Third Schedule erasure with 48-hour notice','Large e-commerce, gaming and social media platforms erase after three years without contact, telling the person 48 hours before.',false,'Rule 8, Third Schedule','Inactive users are deleted after three years, with a warning','Third Schedule retention rule; notice records.','{R:THIRD_SCHEDULE}','THIRD_SCHEDULE',280),
('DPDP_INDIA','DPDP-C1','Children and guardians','Verifiable parental consent','Get verifiable consent of a parent before processing a child''s personal data, checking the parent is an identifiable adult.',false,'s.9(1), Rule 10','A parent agrees before a child''s data is used','Parental consent records with the verification method.','{R:CHILDREN}','CHILDREN',310),
('DPDP_INDIA','DPDP-C2','Children and guardians','No tracking or targeted ads for children','No processing likely to harm a child, and no tracking, behavioural monitoring or targeted advertising directed at children.',false,'s.9(2), s.9(3)','Children are not tracked or shown targeted ads','Child mode on the website; ad settings.','{R:CHILD_NO_TRACKING}','CHILDREN',320),
('DPDP_INDIA','DPDP-C3','Children and guardians','Lawful guardian consent','For a person with a disability who has a lawful guardian, get the guardian''s verifiable consent and check the appointment.',false,'s.9, Rule 11','Guardians of persons with disability are verified','Guardian requests with orders reviewed.','{R:GUARDIANS}','DISABILITY',330),
('DPDP_INDIA','DPDP-S1','Significant Data Fiduciary','Data Protection Officer in India','Appoint a DPO based in India, responsible to the Board of Directors.',false,'s.10(2)(a)','A DPO based in India is appointed','Appointment letter; DPO contact published.','{R:SDF_DPO}','SDF',410),
('DPDP_INDIA','DPDP-S2','Significant Data Fiduciary','Independent data auditor','Appoint an independent data auditor.',false,'s.10(2)(b)','An independent auditor checks your processing','Engagement letter; audit plan.','{R:SDF_AUDITOR}','SDF',420),
('DPDP_INDIA','DPDP-S3','Significant Data Fiduciary','Yearly DPIA and audit','Carry out a DPIA and an audit once every twelve months and report significant observations to the Board.',false,'s.10(2)(c), Rule 13(1)-(2)','A DPIA and an audit are done every year','Approved DPIAs within the last 12 months; audit report.','{R:SDF_DPIA,X:DPIA_12M}','SDF',430),
('DPDP_INDIA','DPDP-S4','Significant Data Fiduciary','Algorithmic due diligence','Check that algorithmic software used to process personal data is not likely to pose a risk to people''s rights.',false,'Rule 13(3)','Algorithms and AI are checked for risks to people','Model review records.','{R:SDF_ALGORITHMS}','SDF',440),
('DPDP_INDIA','DPDP-S5','Significant Data Fiduciary','Specified data kept in India','Personal data and traffic data the government specifies are processed only in India.',false,'Rule 13(4)','Data the government lists stays in India','Data location records.','{R:SDF_LOCALISATION}','SDF',450),
('DPDP_INDIA','DPDP-T1','Transfers','Transfers outside India','Transfers follow any government restriction on countries or data.',false,'s.16, Rule 15','You know what data leaves India and it is allowed','Data map of countries; transfer review.','{R:TRANSFERS,P:TRANSFERS}',NULL,510),
('DPDP_INDIA','DPDP-K1','Risk','Privacy risks assessed and treated (good practice)','Identify privacy risks, assess them, treat the high ones, and run DPIAs for high-risk processing.',false,'Good practice; s.10 for SDFs','Risks are written down and the big ones handled','Risk register with treatments; DPIAs.','{P:HIGH_RISKS,P:DPIA}',NULL,610)
ON CONFLICT (framework, control_code) DO UPDATE SET domain = EXCLUDED.domain, title = EXCLUDED.title, guidance = EXCLUDED.guidance,
  reference = EXCLUDED.reference, plain_title = EXCLUDED.plain_title, how_to_show = EXCLUDED.how_to_show, auto_checks = EXCLUDED.auto_checks,
  applies_when = EXCLUDED.applies_when, sort_order = EXCLUDED.sort_order;

CREATE TABLE records_activity_versions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  activity_id      uuid NOT NULL,
  version          integer NOT NULL,
  snapshot         jsonb NOT NULL,
  note             text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  changed_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  changed_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (activity_id, version),
  FOREIGN KEY (organization_id, activity_id) REFERENCES processing_activities(organization_id, id) ON DELETE CASCADE
);

CREATE TABLE records_evidence_files (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entity_type      varchar(16) NOT NULL CHECK (entity_type IN ('CONTROL', 'DPIA', 'RISK', 'ACTIVITY')),
  entity_id        uuid NOT NULL,
  control_code     varchar(80),
  file_name        text NOT NULL CHECK (char_length(file_name) <= 255),
  content_type     text NOT NULL CHECK (char_length(content_type) <= 120),
  size_bytes       integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256           text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content          bytea NOT NULL,
  description      text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  uploaded_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX records_evidence_entity_idx ON records_evidence_files (organization_id, entity_type, entity_id, control_code);

CREATE TABLE records_assessment_snapshots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  assessment_id    uuid NOT NULL,
  score            integer CHECK (score IS NULL OR score BETWEEN 0 AND 100),
  counts           jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason           varchar(24) NOT NULL DEFAULT 'SAVE',
  taken_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, assessment_id) REFERENCES compliance_assessments(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX records_snapshots_idx ON records_assessment_snapshots (organization_id, assessment_id, taken_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['records_activity_versions','records_evidence_files','records_assessment_snapshots'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT ON records_activity_versions TO consentos_app;
GRANT SELECT, INSERT, DELETE ON records_assessment_snapshots TO consentos_app;
GRANT SELECT, INSERT, DELETE ON records_evidence_files TO consentos_app;
