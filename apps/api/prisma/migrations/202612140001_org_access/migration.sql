-- Organization access controls.
--  1. Email domain lock: when allowed_email_domains is not empty, only users whose email address is at one of
--     those domains can use the organization (checked on every request, on invitation and on acceptance).
--  2. Customer's own domain: an organization can serve ConsentOS from its own hostname (app.acme.com) once a
--     DNS TXT record proves control. Signing in on that hostname only lets that organization's members in, and
--     only that organization is shown there.

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS allowed_email_domains text[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS organization_custom_domains (
  id                 uuid PRIMARY KEY,
  organization_id    uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  hostname           text NOT NULL CHECK (hostname = lower(hostname) AND hostname ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  verification_token text NOT NULL,
  verified_at        timestamptz,
  last_checked_at    timestamptz,
  last_error         text,
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
-- A hostname belongs to one organization at most (the index applies across tenants even under RLS).
CREATE UNIQUE INDEX IF NOT EXISTS organization_custom_domains_hostname_key ON organization_custom_domains (hostname);
CREATE INDEX IF NOT EXISTS organization_custom_domains_org_idx ON organization_custom_domains (organization_id);

ALTER TABLE organization_custom_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_custom_domains FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS organization_custom_domains_tenant_policy ON organization_custom_domains;
CREATE POLICY organization_custom_domains_tenant_policy ON organization_custom_domains
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON organization_custom_domains TO consentos_app;

-- Narrow owner-only read policies for the SECURITY DEFINER lookups below (same reviewed pattern as lookup_api_key).
DROP POLICY IF EXISTS organization_custom_domains_definer_lookup ON organization_custom_domains;
CREATE POLICY organization_custom_domains_definer_lookup ON organization_custom_domains FOR SELECT
  USING (current_user = 'consentos_owner');
DROP POLICY IF EXISTS organizations_definer_custom_domain ON organizations;
CREATE POLICY organizations_definer_custom_domain ON organizations FOR SELECT
  USING (current_user = 'consentos_owner');
DROP POLICY IF EXISTS memberships_definer_custom_domain ON memberships;
CREATE POLICY memberships_definer_custom_domain ON memberships FOR SELECT
  USING (current_user = 'consentos_owner');

-- Every verified hostname of an active organization: the API adds these to its CORS/CSRF allow-list.
CREATE OR REPLACE FUNCTION custom_domain_hosts()
RETURNS TABLE(hostname text, organization_id uuid, organization_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT d.hostname, o.id, o.name
  FROM public.organization_custom_domains d JOIN public.organizations o ON o.id = d.organization_id
  WHERE d.verified_at IS NOT NULL AND o.status = 'active';
$$;
REVOKE ALL ON FUNCTION custom_domain_hosts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION custom_domain_hosts() TO consentos_app;

-- Sign-in gate on a customer domain: true only for an active member of that domain's organization whose
-- address passes its email domain lock.
CREATE OR REPLACE FUNCTION custom_domain_allows_login(p_host text, p_email text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_custom_domains d
    JOIN public.organizations o ON o.id = d.organization_id AND o.status = 'active'
    JOIN public.memberships m ON m.organization_id = d.organization_id AND m.status = 'active'
    JOIN public.users u ON u.id = m.user_id
    WHERE d.hostname = lower(p_host) AND d.verified_at IS NOT NULL AND lower(u.email::text) = lower(p_email)
      -- The email domain lock applies here too.
      AND (cardinality(o.allowed_email_domains) = 0 OR split_part(lower(u.email::text), '@', 2) = ANY (o.allowed_email_domains))
  );
$$;
REVOKE ALL ON FUNCTION custom_domain_allows_login(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION custom_domain_allows_login(text, text) TO consentos_app;
