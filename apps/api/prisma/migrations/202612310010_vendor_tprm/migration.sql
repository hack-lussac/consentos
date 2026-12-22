-- Vendor risk management: findings and fixes, contracts, sub-processors, approvals and a timeline, all tied to the existing vendor register.
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS criticality text NOT NULL DEFAULT 'MEDIUM' CHECK (criticality IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL'));
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS onboarding_status text NOT NULL DEFAULT 'APPROVED' CHECK (onboarding_status IN ('DRAFT', 'IN_REVIEW', 'APPROVED', 'REJECTED'));
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS offboarding jsonb NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS vendor_findings (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  severity text NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'CLOSED', 'ACCEPTED')),
  root_cause text NOT NULL DEFAULT '' CHECK (length(root_cause) <= 1000),
  action_plan text NOT NULL DEFAULT '' CHECK (length(action_plan) <= 2000),
  owner_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  target_date date,
  closure_note text NOT NULL DEFAULT '' CHECK (length(closure_note) <= 1000),
  closed_at timestamptz,
  accepted_reason text NOT NULL DEFAULT '' CHECK (length(accepted_reason) <= 1000),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_findings_vendor_idx ON vendor_findings (organization_id, vendor_id, status);
CREATE INDEX IF NOT EXISTS vendor_findings_owner_idx ON vendor_findings (owner_user_id) WHERE owner_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS vendor_contracts (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('MSA', 'NDA', 'DPA', 'SLA', 'SECURITY', 'PRIVACY', 'OTHER')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  version text NOT NULL DEFAULT '1.0' CHECK (length(version) <= 30),
  signed_at date,
  expires_at date,
  auto_renews boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('DRAFT', 'ACTIVE', 'TERMINATED')),
  has_data_clause boolean NOT NULL DEFAULT false,
  has_audit_right boolean NOT NULL DEFAULT false,
  has_termination_clause boolean NOT NULL DEFAULT false,
  breach_notice_hours integer CHECK (breach_notice_hours IS NULL OR breach_notice_hours BETWEEN 1 AND 8760),
  document_url text NOT NULL DEFAULT '' CHECK (length(document_url) <= 500),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_contracts_vendor_idx ON vendor_contracts (organization_id, vendor_id);
CREATE INDEX IF NOT EXISTS vendor_contracts_expiry_idx ON vendor_contracts (organization_id, expires_at) WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS vendor_subprocessors (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  service text NOT NULL DEFAULT '' CHECK (length(service) <= 300),
  country text NOT NULL DEFAULT '' CHECK (length(country) <= 60),
  data_access text NOT NULL DEFAULT '' CHECK (length(data_access) <= 300),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS vendor_subprocessors_name_idx ON vendor_subprocessors (vendor_id, lower(name));

CREATE TABLE IF NOT EXISTS vendor_approvals (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  step text NOT NULL CHECK (step IN ('SECURITY', 'PRIVACY', 'BUSINESS', 'COMPLIANCE', 'PROCUREMENT')),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  comment text NOT NULL DEFAULT '' CHECK (length(comment) <= 1000),
  round integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_approvals_vendor_idx ON vendor_approvals (organization_id, vendor_id, round);

CREATE TABLE IF NOT EXISTS vendor_activity (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (length(kind) <= 40),
  detail text NOT NULL DEFAULT '' CHECK (length(detail) <= 400),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_activity_vendor_idx ON vendor_activity (organization_id, vendor_id, at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendor_findings', 'vendor_contracts', 'vendor_subprocessors', 'vendor_approvals', 'vendor_activity'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_owner', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (current_user = ''consentos_owner'') WITH CHECK (current_user = ''consentos_owner'')', t || '_owner', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO consentos_app', t);
  END LOOP;
END $$;

DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
