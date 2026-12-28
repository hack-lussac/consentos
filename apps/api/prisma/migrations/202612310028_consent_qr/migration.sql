-- QR consent for the offline world: a printed code (shop counter, form, event stand) opens a public consent page for one website.
-- The choice is recorded in the same signed consent log, with method 'qr'. Additive only.
ALTER TYPE consent_method ADD VALUE IF NOT EXISTS 'qr';

CREATE TABLE IF NOT EXISTS consent_qr_codes (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  website_id       uuid NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  code             text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{20,40}$'),
  name             text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  place            text NOT NULL DEFAULT '' CHECK (char_length(place) <= 80),
  intro            text NOT NULL DEFAULT '' CHECK (char_length(intro) <= 300),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  responses        integer NOT NULL DEFAULT 0,
  last_response_at timestamptz,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS consent_qr_codes_org_idx ON consent_qr_codes (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS consent_qr_codes_website_fk_idx ON consent_qr_codes (website_id);
CREATE INDEX IF NOT EXISTS consent_qr_codes_created_by_fk_idx ON consent_qr_codes (created_by);

ALTER TABLE consent_qr_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_qr_codes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS consent_qr_codes_tenant_policy ON consent_qr_codes;
CREATE POLICY consent_qr_codes_tenant_policy ON consent_qr_codes USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON consent_qr_codes TO consentos_app;

-- The public page knows only the code. This reviewed function turns it into the company and website, only when the code,
-- the website and the company are all active. It returns nothing else.
CREATE OR REPLACE FUNCTION consent_qr_find(p_code text)
RETURNS TABLE(organization_id uuid, website_id uuid, organization_name text, website_name text, name text, place text, intro text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT q.organization_id, q.website_id, o.name::text, w.name::text, q.name, q.place, q.intro
    FROM public.consent_qr_codes q
    JOIN public.organizations o ON o.id = q.organization_id
    JOIN public.websites w ON w.id = q.website_id AND w.organization_id = q.organization_id
   WHERE q.code = p_code AND q.status = 'active' AND o.status = 'active' AND w.status = 'active';
$$;
REVOKE ALL ON FUNCTION consent_qr_find(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION consent_qr_find(text) TO consentos_app;

-- Counts one answer on a code (only an active code counts). The company is read first, then set for this one statement,
-- so the row-level security policy of the table still decides what may change.
CREATE OR REPLACE FUNCTION consent_qr_count(p_code text)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_org uuid;
BEGIN
  SELECT q.organization_id INTO v_org FROM public.consent_qr_codes q WHERE q.code = p_code AND q.status = 'active';
  IF v_org IS NULL THEN RETURN 'none'; END IF;
  PERFORM set_config('app.current_org_id', v_org::text, true);
  UPDATE public.consent_qr_codes SET responses = responses + 1, last_response_at = now() WHERE code = p_code AND status = 'active' AND organization_id = v_org;
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION consent_qr_count(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION consent_qr_count(text) TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
