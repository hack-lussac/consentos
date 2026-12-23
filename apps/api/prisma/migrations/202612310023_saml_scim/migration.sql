-- Company sign-in (SAML) and user sync (SCIM). Additive only.
-- One SAML setup per organization; any number of SCIM tokens; a link for every account SCIM created.
CREATE TABLE IF NOT EXISTS org_saml_configs (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  idp_entity_id   text NOT NULL CHECK (char_length(idp_entity_id) BETWEEN 3 AND 500),
  sso_url         text NOT NULL CHECK (char_length(sso_url) BETWEEN 8 AND 1000),
  idp_cert_pem    text NOT NULL CHECK (char_length(idp_cert_pem) BETWEEN 100 AND 20000),
  enabled         boolean NOT NULL DEFAULT false,
  updated_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS org_saml_configs_updated_by_fk_idx ON org_saml_configs (updated_by);

CREATE TABLE IF NOT EXISTS scim_tokens (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name             text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  token_hash       bytea NOT NULL UNIQUE,
  default_role_key text NOT NULL CHECK (default_role_key <> 'org_admin'),
  last_used_at     timestamptz,
  revoked_at       timestamptz,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scim_tokens_org_idx ON scim_tokens (organization_id);
CREATE INDEX IF NOT EXISTS scim_tokens_created_by_fk_idx ON scim_tokens (created_by);

CREATE TABLE IF NOT EXISTS scim_links (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  external_id     text CHECK (external_id IS NULL OR char_length(external_id) <= 255),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX IF NOT EXISTS scim_links_user_idx ON scim_links (user_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['org_saml_configs','scim_tokens','scim_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON org_saml_configs, scim_tokens, scim_links TO consentos_app;

-- Sign-in happens before anyone is signed in, so these lookups work across organizations. Each returns only what is needed.
CREATE OR REPLACE FUNCTION saml_config_for(p_org uuid)
RETURNS TABLE(idp_entity_id text, sso_url text, idp_cert_pem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.idp_entity_id, c.sso_url, c.idp_cert_pem FROM public.org_saml_configs c
    JOIN public.organizations o ON o.id = c.organization_id
   WHERE c.organization_id = p_org AND c.enabled AND o.status = 'active';
$$;

-- The account to sign in for a company sign-in: it must be active, be an active member of this organization, belong to no other
-- organization, and not be a platform account. Anything else returns no row, so the identity provider of one organization can never
-- sign in somebody who also works with another organization.
CREATE OR REPLACE FUNCTION saml_managed_user(p_org uuid, p_email text)
RETURNS TABLE(user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id FROM public.users u
   WHERE u.email = p_email::citext AND u.status = 'active' AND u.platform_role IS NULL
     AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = u.id AND m.organization_id = p_org AND m.status = 'active')
     AND NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = u.id AND m.organization_id <> p_org);
$$;

CREATE OR REPLACE FUNCTION scim_token_for(p_hash bytea)
RETURNS TABLE(token_id uuid, organization_id uuid, default_role_key text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH hit AS (
    UPDATE public.scim_tokens t SET last_used_at = now()
     FROM public.organizations o
     WHERE t.token_hash = p_hash AND t.revoked_at IS NULL AND o.id = t.organization_id AND o.status = 'active'
    RETURNING t.id, t.organization_id, t.default_role_key)
  SELECT id, organization_id, default_role_key FROM hit;
$$;
-- When SCIM switches a person off: end their sessions, but only if they have no active access anywhere else.
CREATE OR REPLACE FUNCTION scim_end_sessions(p_org uuid, p_user uuid)
RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH ok AS (
    SELECT 1 WHERE EXISTS (SELECT 1 FROM public.scim_links l WHERE l.organization_id = p_org AND l.user_id = p_user)
      AND NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = p_user AND m.status = 'active')),
  gone AS (
    UPDATE public.sessions s SET revoked_at = now(), revoked_reason = 'scim' FROM ok
     WHERE s.user_id = p_user AND s.revoked_at IS NULL RETURNING 1)
  SELECT count(*)::int FROM gone;
$$;
REVOKE ALL ON FUNCTION saml_config_for(uuid), saml_managed_user(uuid, text), scim_token_for(bytea), scim_end_sessions(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION saml_config_for(uuid), saml_managed_user(uuid, text), scim_token_for(bytea), scim_end_sessions(uuid, uuid) TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
