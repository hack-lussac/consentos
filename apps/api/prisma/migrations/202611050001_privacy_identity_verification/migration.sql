-- ConsentOS: Privacy identity verification.
-- Additive migration. Existing privacy requests are preserved.
-- Evidence is stored as a reference only, never as document contents.

CREATE TABLE privacy_identity_verification_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  request_id uuid NOT NULL,

  method varchar(40) NOT NULL CHECK (
    method IN (
      'EMAIL_CONFIRMATION',
      'ACCOUNT_AUTHENTICATION',
      'DOCUMENT_REVIEW',
      'MANUAL_REVIEW',
      'OTHER'
    )
  ),

  evidence_reference varchar(500),
  submitted_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT privacy_identity_attempt_org_id_unique
    UNIQUE (organization_id, id),

  CONSTRAINT privacy_identity_attempt_request_fk
    FOREIGN KEY (organization_id, request_id)
    REFERENCES privacy_requests(organization_id, id)
    ON DELETE CASCADE
);

CREATE INDEX privacy_identity_attempt_request_idx
  ON privacy_identity_verification_attempts(
    organization_id, request_id, created_at DESC
  );

CREATE TABLE privacy_identity_verification_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  verification_id uuid NOT NULL,

  decision varchar(12) NOT NULL CHECK (
    decision IN ('VERIFIED', 'REJECTED')
  ),

  reviewer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewer_note varchar(3000) NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT privacy_identity_decision_attempt_unique
    UNIQUE (organization_id, verification_id),

  CONSTRAINT privacy_identity_decision_attempt_fk
    FOREIGN KEY (organization_id, verification_id)
    REFERENCES privacy_identity_verification_attempts(organization_id, id)
    ON DELETE CASCADE,

  CONSTRAINT privacy_identity_decision_note_check
    CHECK (length(trim(reviewer_note)) >= 3)
);

CREATE INDEX privacy_identity_decisions_attempt_idx
  ON privacy_identity_verification_decisions(
    organization_id, verification_id, decided_at DESC
  );

-- Tenant isolation.
ALTER TABLE privacy_identity_verification_attempts
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE privacy_identity_verification_attempts
  FORCE ROW LEVEL SECURITY;

CREATE POLICY privacy_identity_attempts_tenant_policy
  ON privacy_identity_verification_attempts
  USING (organization_id = app.current_org_id())
  WITH CHECK (organization_id = app.current_org_id());

ALTER TABLE privacy_identity_verification_decisions
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE privacy_identity_verification_decisions
  FORCE ROW LEVEL SECURITY;

CREATE POLICY privacy_identity_decisions_tenant_policy
  ON privacy_identity_verification_decisions
  USING (organization_id = app.current_org_id())
  WITH CHECK (organization_id = app.current_org_id());

-- Verification submissions and decisions are immutable.
CREATE OR REPLACE FUNCTION app.reject_privacy_identity_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Permit parent-driven cascading deletes, but reject direct mutation.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'privacy identity verification records are immutable'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER privacy_identity_attempts_immutable
  BEFORE UPDATE OR DELETE
  ON privacy_identity_verification_attempts
  FOR EACH ROW
  EXECUTE FUNCTION app.reject_privacy_identity_mutation();

CREATE TRIGGER privacy_identity_decisions_immutable
  BEFORE UPDATE OR DELETE
  ON privacy_identity_verification_decisions
  FOR EACH ROW
  EXECUTE FUNCTION app.reject_privacy_identity_mutation();

-- Least-privilege application access.
GRANT SELECT, INSERT
  ON privacy_identity_verification_attempts
  TO consentos_app;

GRANT SELECT, INSERT
  ON privacy_identity_verification_decisions
  TO consentos_app;
