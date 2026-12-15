-- Public privacy request page: a visitor files a request without an account. The request waits here until the
-- visitor opens the link emailed to them (proves the mailbox is theirs); only then it becomes a privacy request.
ALTER TABLE privacy_requests ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE privacy_requests ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'staff';

CREATE TABLE IF NOT EXISTS public_privacy_requests (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  website_id uuid NOT NULL,
  token_hash bytea NOT NULL UNIQUE,
  request_type text NOT NULL,
  subject_name varchar(160) NOT NULL,
  subject_email varchar(254) NOT NULL,
  description text NOT NULL CHECK (length(description) BETWEEN 10 AND 5000),
  lang varchar(8) NOT NULL DEFAULT 'en',
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  expires_at timestamptz(6) NOT NULL,
  confirmed_at timestamptz(6),
  request_id uuid
);
CREATE INDEX IF NOT EXISTS public_privacy_requests_email_idx ON public_privacy_requests (organization_id, subject_email, created_at DESC);
ALTER TABLE public_privacy_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public_privacy_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS public_privacy_requests_tenant_policy ON public_privacy_requests;
CREATE POLICY public_privacy_requests_tenant_policy ON public_privacy_requests USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
DROP POLICY IF EXISTS public_privacy_requests_owner ON public_privacy_requests;
CREATE POLICY public_privacy_requests_owner ON public_privacy_requests FOR ALL USING (current_user = 'consentos_owner') WITH CHECK (current_user = 'consentos_owner');
GRANT SELECT, INSERT, UPDATE, DELETE ON public_privacy_requests TO consentos_app;

DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
