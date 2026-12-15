-- Vendor questionnaires: ask a vendor's contact to answer a short security and privacy checklist through a private link (no login).
CREATE TABLE IF NOT EXISTS vendor_questionnaires (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  sent_to varchar(254) NOT NULL,
  status varchar(12) NOT NULL DEFAULT 'SENT' CHECK (status IN ('SENT', 'ANSWERED', 'REVOKED')),
  sent_by uuid,
  sent_at timestamptz(6) NOT NULL DEFAULT now(),
  expires_at timestamptz(6) NOT NULL,
  answered_at timestamptz(6),
  answered_by varchar(120),
  answers jsonb,
  reminded_at timestamptz(6)
);
CREATE INDEX IF NOT EXISTS vendor_questionnaires_vendor_idx ON vendor_questionnaires (organization_id, vendor_id, sent_at DESC);
ALTER TABLE vendor_questionnaires ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_questionnaires FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vendor_questionnaires_tenant_policy ON vendor_questionnaires;
CREATE POLICY vendor_questionnaires_tenant_policy ON vendor_questionnaires USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
DROP POLICY IF EXISTS vendor_questionnaires_owner ON vendor_questionnaires;
CREATE POLICY vendor_questionnaires_owner ON vendor_questionnaires FOR ALL USING (current_user = 'consentos_owner') WITH CHECK (current_user = 'consentos_owner');
GRANT SELECT, INSERT, UPDATE, DELETE ON vendor_questionnaires TO consentos_app;

-- The vendor has no account, so these two functions are the only way in: they look up one row by the hash of its private link.
CREATE OR REPLACE FUNCTION vendor_questionnaire_open(p_hash bytea)
RETURNS TABLE(id uuid, vendor_name text, org_name text, status text, expires_at timestamptz, answers jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT q.id, v.name, o.name, q.status::text, q.expires_at, q.answers
  FROM public.vendor_questionnaires q JOIN public.vendors v ON v.id = q.vendor_id JOIN public.organizations o ON o.id = q.organization_id
  WHERE q.token_hash = p_hash;
$$;
CREATE OR REPLACE FUNCTION vendor_questionnaire_submit(p_hash bytea, p_answers jsonb, p_by text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer;
BEGIN
  UPDATE public.vendor_questionnaires SET status = 'ANSWERED', answers = p_answers, answered_at = now(), answered_by = left(p_by, 120)
  WHERE token_hash = p_hash AND status = 'SENT' AND expires_at > now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;
REVOKE ALL ON FUNCTION vendor_questionnaire_open(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION vendor_questionnaire_submit(bytea, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vendor_questionnaire_open(bytea) TO consentos_app;
GRANT EXECUTE ON FUNCTION vendor_questionnaire_submit(bytea, jsonb, text) TO consentos_app;

DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
