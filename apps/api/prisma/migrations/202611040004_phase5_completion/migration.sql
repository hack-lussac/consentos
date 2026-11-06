-- Keep organization_id non-null when a linked processing activity is removed.
ALTER TABLE dpia_assessments
  DROP CONSTRAINT IF EXISTS dpia_assessments_organization_id_activity_id_fkey;
ALTER TABLE dpia_assessments
  ADD CONSTRAINT dpia_assessments_activity_fk
  FOREIGN KEY (organization_id, activity_id)
  REFERENCES processing_activities(organization_id, id)
  ON DELETE RESTRICT;

-- ConsentOS Phase 5 completion: framework starter catalogue, control mapping,
-- evidence register, assessment approval decisions and due-item reporting.
-- Starter controls are operational prompts, not legal clause mappings or certification criteria.

CREATE TABLE privacy_framework_controls (
 framework varchar(24) NOT NULL CHECK(framework IN ('DPDP_INDIA','GDPR','ISO_27701','CUSTOM')),
 control_code varchar(80) NOT NULL,
 domain varchar(100) NOT NULL,
 title varchar(180) NOT NULL,
 guidance text NOT NULL,
 is_starter boolean NOT NULL DEFAULT true,
 PRIMARY KEY(framework, control_code)
);

INSERT INTO privacy_framework_controls(framework,control_code,domain,title,guidance) VALUES
('DPDP_INDIA','DPDP-OPS-01','Governance','Personal data inventory','Maintain an inventory of personal data processing, purposes, categories and systems. Validate against applicable DPDP requirements and rules.'),
('DPDP_INDIA','DPDP-OPS-02','Notice and choice','Notice and consent records','Review notices, consent capture, withdrawal handling and records where consent is the applicable basis.'),
('DPDP_INDIA','DPDP-OPS-03','Rights handling','Data principal request handling','Define operational processes for applicable access-related information, correction, erasure, grievance and nomination requests.'),
('DPDP_INDIA','DPDP-OPS-04','Security','Reasonable security safeguards','Document security controls, access restrictions, incident response and evidence of implementation.'),
('DPDP_INDIA','DPDP-OPS-05','Retention','Retention and erasure','Define purpose-linked retention and secure erasure workflows subject to legal retention obligations.'),
('GDPR','GDPR-OPS-01','Accountability','Records of processing','Maintain records of processing activities where required and document controller/processor roles.'),
('GDPR','GDPR-OPS-02','Lawfulness','Lawful basis and transparency','Document purpose, lawful basis, transparency information and changes to processing.'),
('GDPR','GDPR-OPS-03','Data subject rights','Rights request operations','Operate identity-aware request handling, response tracking and exception recording for applicable rights.'),
('GDPR','GDPR-OPS-04','Risk assessment','DPIA screening and assessment','Screen high-risk processing and conduct a DPIA where required; document risks and mitigations.'),
('GDPR','GDPR-OPS-05','International transfers','Transfer assessment','Identify international transfers and document applicable transfer mechanisms and assessments.'),
('ISO_27701','PIMS-OPS-01','PIMS governance','Privacy roles and responsibilities','Assign privacy responsibilities and document accountability for the privacy information management system.'),
('ISO_27701','PIMS-OPS-02','Processing records','PII processing lifecycle','Document PII processing purposes, categories, recipients, retention and supporting controls.'),
('ISO_27701','PIMS-OPS-03','Data subject requests','Request management','Maintain documented procedures for handling privacy requests and recording outcomes.'),
('ISO_27701','PIMS-OPS-04','Supplier privacy','Processor and supplier oversight','Maintain processor and supplier privacy obligations, review and oversight evidence.'),
('ISO_27701','PIMS-OPS-05','Privacy risk','Risk and impact assessment','Assess privacy risks and impacts, define treatments and retain review evidence.');

CREATE TABLE compliance_assessment_controls (
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 assessment_id uuid NOT NULL,
 control_code varchar(80) NOT NULL,
 status varchar(32) NOT NULL DEFAULT 'NOT_ASSESSED'
   CHECK(status IN ('NOT_ASSESSED','NOT_APPLICABLE','NOT_IMPLEMENTED','PARTIALLY_IMPLEMENTED','IMPLEMENTED')),
 notes text NOT NULL DEFAULT '',
 owner_user_id uuid,
 due_at timestamptz(6),
 updated_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 updated_at timestamptz(6) NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,assessment_id,control_code),
 FOREIGN KEY(organization_id,assessment_id) REFERENCES compliance_assessments(organization_id,id) ON DELETE CASCADE,
 FOREIGN KEY(organization_id,owner_user_id) REFERENCES memberships(organization_id,user_id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE compliance_evidence (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 title varchar(180) NOT NULL, description text NOT NULL DEFAULT '',
 evidence_type varchar(32) NOT NULL CHECK(evidence_type IN ('DOCUMENT_REFERENCE','SYSTEM_RECORD','SCREENSHOT_REFERENCE','POLICY_REFERENCE','INTERVIEW_NOTE','OTHER')),
 external_reference text,
 sha256 char(64),
 captured_at timestamptz(6),
 entity_type varchar(24) CHECK(entity_type IS NULL OR entity_type IN ('ACTIVITY','DPIA','RISK','ASSESSMENT','FINDING')),
 entity_id uuid,
 uploaded_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id)
);
CREATE INDEX compliance_evidence_entity_idx ON compliance_evidence(organization_id,entity_type,entity_id,created_at DESC);

CREATE TABLE compliance_assessment_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 assessment_id uuid NOT NULL,
 decided_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 decision varchar(12) NOT NULL CHECK(decision IN ('APPROVE','REJECT')),
 comment text NOT NULL CHECK(length(comment) BETWEEN 3 AND 3000),
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,assessment_id) REFERENCES compliance_assessments(organization_id,id) ON DELETE CASCADE
);
CREATE INDEX compliance_assessment_approvals_idx ON compliance_assessment_approvals(organization_id,assessment_id,created_at DESC);

ALTER TABLE compliance_assessments
 ADD COLUMN approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
 ADD COLUMN approved_at timestamptz(6);

-- Enable tenant RLS on newly added tenant-owned tables.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['compliance_assessment_controls','compliance_evidence','compliance_assessment_approvals']
 LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())',t||'_tenant_policy',t);
 END LOOP;
END $$;

-- Framework catalogue is intentionally global and read-only to application roles.

CREATE OR REPLACE FUNCTION app.reject_compliance_approval_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'compliance approval decisions are append-only' USING ERRCODE='55000'; END; $$;
CREATE TRIGGER compliance_assessment_approvals_immutable
BEFORE UPDATE OR DELETE ON compliance_assessment_approvals
FOR EACH ROW EXECUTE FUNCTION app.reject_compliance_approval_mutation();

-- Explicit least-privilege grants for the application role.
-- Earlier Phase 3/4 migrations created RLS policies but did not grant table privileges.
GRANT SELECT, INSERT, UPDATE ON cookie_scans, cookie_inventory, cookie_scan_results TO consentos_app;
GRANT SELECT, INSERT, UPDATE ON privacy_requests TO consentos_app;
GRANT SELECT, INSERT ON privacy_request_events, privacy_request_comments TO consentos_app;
GRANT SELECT, INSERT, UPDATE ON processing_activities, dpia_assessments, privacy_risks,
  compliance_assessments, compliance_findings, compliance_assessment_controls, compliance_evidence
  TO consentos_app;
GRANT SELECT, INSERT ON compliance_activity_events, compliance_assessment_approvals TO consentos_app;
GRANT SELECT ON privacy_framework_controls TO consentos_app;
