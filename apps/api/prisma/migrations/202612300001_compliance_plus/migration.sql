-- Compliance upgrade: score history, automatic findings, evidence that expires, a daily automatic check, and more GDPR / ISO 27701 controls.

-- Findings can now be raised automatically from a failing check, and remember when a fix was seen and when the owner was last reminded.
ALTER TABLE compliance_findings
  ADD COLUMN IF NOT EXISTS source varchar(8) NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'auto')),
  ADD COLUMN IF NOT EXISTS check_code varchar(40),
  ADD COLUMN IF NOT EXISTS fix_seen_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS reminded_at timestamptz(6);
CREATE UNIQUE INDEX IF NOT EXISTS compliance_findings_auto_open_idx ON compliance_findings (organization_id, check_code)
  WHERE source = 'auto' AND status IN ('OPEN', 'IN_PROGRESS');

-- Evidence can have a "good until" date.
ALTER TABLE compliance_evidence
  ADD COLUMN IF NOT EXISTS expires_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS expiry_reminded_at timestamptz(6);
CREATE INDEX IF NOT EXISTS compliance_evidence_expiry_idx ON compliance_evidence (organization_id, expires_at) WHERE expires_at IS NOT NULL;

-- One row per organization per day: the score and the result of every check, so you can see the trend and what changed.
CREATE TABLE IF NOT EXISTS compliance_score_history (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day date NOT NULL,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  passing integer NOT NULL DEFAULT 0,
  warnings integer NOT NULL DEFAULT 0,
  failing integer NOT NULL DEFAULT 0,
  checks jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, day)
);

-- Settings and bookkeeping for the automatic check.
CREATE TABLE IF NOT EXISTS compliance_auto_state (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  last_run_at timestamptz(6),
  last_assessment_at timestamptz(6),
  monitor_assessment_id uuid,
  last_result jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['compliance_score_history', 'compliance_auto_state'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_owner', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (current_user = ''consentos_owner'') WITH CHECK (current_user = ''consentos_owner'')', t || '_owner', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO consentos_app', t);
  END LOOP;
END $$;

-- The worker asks which organizations are due for the daily check. Counts and ids only; runs as the operator role.
CREATE OR REPLACE FUNCTION compliance_due_organization_ids(p_now timestamptz)
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT o.id FROM public.organizations o LEFT JOIN public.compliance_auto_state s ON s.organization_id = o.id
  WHERE coalesce(s.enabled, true) AND (s.last_run_at IS NULL OR s.last_run_at < p_now - interval '20 hours')
    AND EXISTS (SELECT 1 FROM public.websites w WHERE w.organization_id = o.id)
  LIMIT 200;
$$;
REVOKE ALL ON FUNCTION compliance_due_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION compliance_due_organization_ids(timestamptz) TO consentos_app;

-- Full GDPR and ISO 27701 control libraries (DPDP already has 34). Each lists the automatic checks that cover it.
INSERT INTO privacy_framework_controls (framework, control_code, domain, title, guidance, is_starter, reference, plain_title, how_to_show, auto_checks, applies_when, sort_order) VALUES
('GDPR','GDPR-A5','Principles','Principles of processing','Process lawfully, fairly and transparently; for specified purposes; limited to what is necessary; accurate; kept no longer than needed; and kept secure.',false,'GDPR Art. 5','Personal data is used fairly, for stated purposes, kept accurate and only as long as needed','Your record of processing and your retention rules.',ARRAY['P:ROPA','P:RETENTION']::text[],NULL,2010),
('GDPR','GDPR-A6','Lawfulness','Lawful basis for each purpose','Identify and record one of the six lawful bases for each processing purpose before you start.',false,'GDPR Art. 6','Every use of personal data has a lawful basis written down','Lawful basis filled in on each processing activity.',ARRAY['P:ROPA','P:CONSENT_NOTICES']::text[],NULL,2020),
('GDPR','GDPR-A7','Lawfulness','Conditions for consent','Be able to demonstrate consent, keep the request clear and separate, and make withdrawal as easy as giving consent.',false,'GDPR Art. 7','You can prove consent and people can withdraw as easily as they gave it','Consent receipts and a working withdraw option.',ARRAY['P:CONSENT_RECORDS','P:COOKIE_PRECONSENT']::text[],NULL,2030),
('GDPR','GDPR-A8','Lawfulness','Children''s consent','Where you offer online services directly to a child, get consent from the holder of parental responsibility below the national age (13 to 16).',false,'GDPR Art. 8','Consent for children is given or authorised by a parent','How you check age and get parental consent.','{}'::text[],NULL,2040),
('GDPR','GDPR-A9','Lawfulness','Special category data','Do not process special categories unless an Article 9(2) condition applies, such as explicit consent.',false,'GDPR Art. 9','Sensitive data (health, religion, biometrics and so on) has a stronger basis','A list of sensitive data you hold and the condition relied on.','{}'::text[],NULL,2050),
('GDPR','GDPR-A12','Transparency','Transparent communication','Give information in concise, intelligible, easily accessible form, and answer requests within one month.',false,'GDPR Art. 12','Notices and replies are clear, plain and on time','Your privacy notice and your request response times.',ARRAY['P:CONSENT_NOTICES','P:DSR_DEADLINES']::text[],NULL,2060),
('GDPR','GDPR-A13','Transparency','Information given at collection','Provide identity, purposes, lawful basis, recipients, transfers, retention and rights at the point of collection.',false,'GDPR Art. 13','People are told who you are, why, how long and their rights when you collect data','Notice shown at collection.',ARRAY['P:CONSENT_NOTICES']::text[],NULL,2070),
('GDPR','GDPR-A15','Rights','Right of access','Confirm whether you process their data and give a copy and the required information.',false,'GDPR Art. 15','People can get a copy of their data','Completed access requests.',ARRAY['P:DSR_DEADLINES']::text[],NULL,2080),
('GDPR','GDPR-A16','Rights','Right to rectification','Correct inaccurate data without undue delay.',false,'GDPR Art. 16','Wrong data is corrected on request','Completed correction requests.',ARRAY['P:DSR_DEADLINES']::text[],NULL,2090),
('GDPR','GDPR-A17','Rights','Right to erasure','Erase data without undue delay when a ground applies, and tell recipients.',false,'GDPR Art. 17','Data is erased on request when the law requires','Completed erasure requests.',ARRAY['P:DSR_DEADLINES']::text[],NULL,2100),
('GDPR','GDPR-A20','Rights','Right to data portability','Provide data in a structured, commonly used, machine-readable format.',false,'GDPR Art. 20','People can take their data in a usable format','A sample portability export.',ARRAY['P:DSR_DEADLINES']::text[],NULL,2110),
('GDPR','GDPR-A21','Rights','Right to object','Stop processing on objection unless you have compelling grounds; always stop direct marketing.',false,'GDPR Art. 21','People can object to marketing and other processing','Objection requests handled.',ARRAY['P:DSR_DEADLINES']::text[],NULL,2120),
('GDPR','GDPR-A24','Accountability','Responsibility of the controller','Implement and review measures to ensure and demonstrate compliance.',false,'GDPR Art. 24','You can show what you do and that it works','Open findings are tracked and closed.',ARRAY['P:FINDINGS']::text[],NULL,2130),
('GDPR','GDPR-A25','Accountability','Data protection by design and default','Build in data minimisation and make the most private settings the default.',false,'GDPR Art. 25','Privacy settings start at the safest choice','Nothing tracks before consent.',ARRAY['P:COOKIE_PRECONSENT']::text[],NULL,2140),
('GDPR','GDPR-A28','Processors','Processor contracts','Use only processors with sufficient guarantees and a contract covering the Article 28(3) terms.',false,'GDPR Art. 28','Everyone who handles data for you is under a written contract','Vendor register with signed agreements.',ARRAY['X:VENDOR_CONTRACTS']::text[],NULL,2150),
('GDPR','GDPR-A30','Accountability','Records of processing activities','Maintain a written record of processing activities.',false,'GDPR Art. 30','You keep a record of what you do with personal data','Processing records are complete.',ARRAY['P:ROPA']::text[],NULL,2160),
('GDPR','GDPR-A32','Security','Security of processing','Apply appropriate technical and organisational measures, and test them regularly.',false,'GDPR Art. 32','Data is protected in proportion to the risk','High privacy risks are treated.',ARRAY['P:HIGH_RISKS']::text[],NULL,2170),
('GDPR','GDPR-A33','Breach','Notifying the authority of a breach','Notify the supervisory authority within 72 hours unless the breach is unlikely to risk people''s rights.',false,'GDPR Art. 33','A reportable breach is notified within 72 hours','Breach log with notification times.',ARRAY['P:BREACHES']::text[],NULL,2180),
('GDPR','GDPR-A34','Breach','Telling people about a breach','Communicate a high-risk breach to affected people without undue delay.',false,'GDPR Art. 34','People are told when a breach puts them at high risk','Notices sent for serious breaches.',ARRAY['P:BREACHES']::text[],NULL,2190),
('GDPR','GDPR-A35','Risk assessment','Data protection impact assessment','Carry out a DPIA where processing is likely to result in high risk.',false,'GDPR Art. 35','High-risk processing is assessed before it starts','Completed DPIAs for high-risk activities.',ARRAY['P:DPIA']::text[],NULL,2200),
('GDPR','GDPR-A37','Governance','Data protection officer','Designate a DPO where required and publish their contact details.',false,'GDPR Art. 37','A DPO is named where the law requires one','Named DPO and contact.','{}'::text[],NULL,2210),
('GDPR','GDPR-A44','Transfers','Transfers outside the EEA','Transfer only under an adequacy decision, safeguards such as SCCs, or a listed derogation.',false,'GDPR Art. 44-49','Data sent abroad has a legal route','Transfer record with the mechanism used.',ARRAY['P:TRANSFERS']::text[],NULL,2220),
('GDPR','GDPR-EPD5','Cookies','Cookies and similar technologies','Store or read information on a device only with consent, except for strictly necessary cookies (ePrivacy Directive Art. 5(3)).',false,'ePrivacy Dir. Art. 5(3)','Non-essential cookies need consent first','Cookie scans with no tracking before consent.',ARRAY['P:COOKIE_PRECONSENT','P:COOKIE_CLASSIFIED','P:COOKIE_MONITORING']::text[],NULL,2230),
('ISO_27701','PIMS-A.7.2.1','Conditions for collection','Identify and document purpose','Identify and document the specific purposes for which PII will be processed.',false,'ISO/IEC 27701:2019 A.7.2.1','Each purpose for using data is written down','Purposes on each processing record.',ARRAY['P:ROPA']::text[],NULL,3010),
('ISO_27701','PIMS-A.7.2.2','Conditions for collection','Identify lawful basis','Determine, document and comply with the relevant lawful basis for each purpose.',false,'ISO/IEC 27701:2019 A.7.2.2','Each purpose has a lawful basis','Lawful basis on each record.',ARRAY['P:ROPA']::text[],NULL,3020),
('ISO_27701','PIMS-A.7.2.3','Conditions for collection','Determine when and how consent is obtained','Determine and document when and how consent is obtained from PII principals.',false,'ISO/IEC 27701:2019 A.7.2.3','You know where consent is needed and how you ask','Notices and banners that ask for consent.',ARRAY['P:CONSENT_NOTICES']::text[],NULL,3030),
('ISO_27701','PIMS-A.7.2.4','Conditions for collection','Obtain and record consent','Obtain and record consent in line with the documented process.',false,'ISO/IEC 27701:2019 A.7.2.4','Consent is recorded with proof','Consent records.',ARRAY['P:CONSENT_RECORDS']::text[],NULL,3040),
('ISO_27701','PIMS-A.7.2.5','Conditions for collection','Privacy impact assessment','Assess the need for, and carry out, a privacy impact assessment where appropriate.',false,'ISO/IEC 27701:2019 A.7.2.5','Risky processing is assessed first','Completed DPIAs.',ARRAY['P:DPIA']::text[],NULL,3050),
('ISO_27701','PIMS-A.7.2.6','Conditions for collection','Contracts with PII processors','Have a written contract with each PII processor covering the controller''s obligations.',false,'ISO/IEC 27701:2019 A.7.2.6','Processors are under contract','Vendor agreements.',ARRAY['X:VENDOR_CONTRACTS']::text[],NULL,3060),
('ISO_27701','PIMS-A.7.2.8','Conditions for collection','Records related to processing PII','Determine and maintain the records needed to support your obligations.',false,'ISO/IEC 27701:2019 A.7.2.8','You keep records to show what you do','Processing records and the audit log.',ARRAY['P:ROPA']::text[],NULL,3070),
('ISO_27701','PIMS-A.7.3.3','Obligations to PII principals','Providing information to PII principals','Provide clear, accessible information about your processing of PII.',false,'ISO/IEC 27701:2019 A.7.3.3','People get clear information about processing','Published privacy notice.',ARRAY['P:CONSENT_NOTICES']::text[],NULL,3080),
('ISO_27701','PIMS-A.7.3.4','Obligations to PII principals','Mechanism to modify or withdraw consent','Provide a mechanism to modify or withdraw consent.',false,'ISO/IEC 27701:2019 A.7.3.4','People can change or withdraw consent','Working withdraw option.',ARRAY['P:CONSENT_RECORDS']::text[],NULL,3090),
('ISO_27701','PIMS-A.7.3.6','Obligations to PII principals','Access, correction and erasure','Implement policies and procedures for handling requests for access, correction or erasure.',false,'ISO/IEC 27701:2019 A.7.3.6','People can see, fix and delete their data','Completed requests.',ARRAY['P:DSR_DEADLINES']::text[],NULL,3100),
('ISO_27701','PIMS-A.7.3.9','Obligations to PII principals','Handling requests','Define and document policies and procedures for handling and responding to legitimate requests.',false,'ISO/IEC 27701:2019 A.7.3.9','Requests are handled on time','Requests answered inside deadlines.',ARRAY['P:DSR_DEADLINES']::text[],NULL,3110),
('ISO_27701','PIMS-A.7.4.5','Privacy by design and default','De-identification and deletion','Delete PII, or render it in a form that does not permit identification, when the purpose ends.',false,'ISO/IEC 27701:2019 A.7.4.5','Data is deleted or de-identified when no longer needed','Retention and deletion jobs.',ARRAY['P:RETENTION']::text[],NULL,3120),
('ISO_27701','PIMS-A.7.4.7','Privacy by design and default','Retention','Do not retain PII for longer than is necessary for the purposes.',false,'ISO/IEC 27701:2019 A.7.4.7','Each type of data has a retention period','Retention rules set.',ARRAY['P:RETENTION']::text[],NULL,3130),
('ISO_27701','PIMS-A.7.5.1','PII sharing, transfer and disclosure','Basis for transfer between jurisdictions','Identify and document the basis for PII transfers between jurisdictions.',false,'ISO/IEC 27701:2019 A.7.5.1','Cross-border transfers have a documented basis','Transfer record.',ARRAY['P:TRANSFERS']::text[],NULL,3140),
('ISO_27701','PIMS-A.7.5.3','PII sharing, transfer and disclosure','Records of transfer of PII','Record transfers of PII to or from third parties and ensure cooperation.',false,'ISO/IEC 27701:2019 A.7.5.3','Transfers are recorded','Transfer record.',ARRAY['P:TRANSFERS']::text[],NULL,3150)
ON CONFLICT DO NOTHING;
-- Keep backups able to read the new tables (only when the backup update is installed).
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
