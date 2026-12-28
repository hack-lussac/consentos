-- Platform administrators (super_admin, platform_support) and customer-approved support access. Additive only.
-- A request for access to a company's workspace. Nothing opens until that company's own administrator approves it, and it ends by itself.
CREATE TABLE IF NOT EXISTS support_access_grants (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requested_by    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason          text NOT NULL CHECK (char_length(reason) BETWEEN 10 AND 500),
  access_level    text NOT NULL DEFAULT 'read' CHECK (access_level IN ('read', 'manage')),
  status          text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'denied', 'revoked', 'ended')),
  requested_at    timestamptz NOT NULL DEFAULT now(),
  decided_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at      timestamptz,
  expires_at      timestamptz,
  ended_at        timestamptz,
  last_used_at    timestamptz,
  CHECK (status <> 'approved' OR expires_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS support_access_org_idx ON support_access_grants (organization_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS support_access_requester_idx ON support_access_grants (requested_by);
CREATE INDEX IF NOT EXISTS support_access_decided_by_fk_idx ON support_access_grants (decided_by);
-- One open request or approval per person and company.
CREATE UNIQUE INDEX IF NOT EXISTS support_access_one_open ON support_access_grants (organization_id, requested_by) WHERE status IN ('requested', 'approved');

ALTER TABLE support_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_access_grants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS support_access_grants_tenant_policy ON support_access_grants;
CREATE POLICY support_access_grants_tenant_policy ON support_access_grants
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON support_access_grants TO consentos_app;

-- The platform console works across companies, so it goes through these functions. Each one checks the caller's platform role itself
-- and returns company-level facts only: never consent records or personal data.
CREATE OR REPLACE FUNCTION platform_check(p_actor uuid, p_super boolean)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.platform_role; mfa timestamptz; st text;
BEGIN
  SELECT u.platform_role, u.mfa_enabled_at, u.status::text INTO r, mfa, st FROM public.users u WHERE u.id = p_actor;
  IF r IS NULL OR st IS DISTINCT FROM 'active' OR mfa IS NULL THEN RAISE EXCEPTION 'platform_forbidden' USING ERRCODE = '42501'; END IF;
  IF p_super AND r <> 'super_admin' THEN RAISE EXCEPTION 'platform_forbidden' USING ERRCODE = '42501'; END IF;
END $$;

CREATE OR REPLACE FUNCTION platform_orgs(p_actor uuid, p_search text, p_org uuid, p_limit int, p_offset int)
RETURNS TABLE(id uuid, name text, slug text, status text, data_region text, created_at timestamptz, plan_key text, plan_status text, members int, websites int, total bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.platform_check(p_actor, false);
  RETURN QUERY
  SELECT o.id, o.name::text, o.slug::text, o.status::text, o.data_region::text, o.created_at,
         pl.key::text, s.status::text,
         (SELECT count(*)::int FROM public.memberships m WHERE m.organization_id = o.id AND m.status = 'active'),
         (SELECT count(*)::int FROM public.websites w WHERE w.organization_id = o.id),
         count(*) OVER ()
    FROM public.organizations o
    LEFT JOIN LATERAL (SELECT x.plan_id, x.status FROM public.subscriptions x WHERE x.organization_id = o.id ORDER BY x.created_at DESC LIMIT 1) s ON true
    LEFT JOIN public.plans pl ON pl.id = s.plan_id
   WHERE (p_org IS NULL OR o.id = p_org)
     AND (p_search IS NULL OR p_search = '' OR o.name ILIKE '%' || p_search || '%' OR o.slug ILIKE '%' || p_search || '%')
   ORDER BY o.created_at DESC
   LIMIT greatest(1, least(p_limit, 100)) OFFSET greatest(0, p_offset);
END $$;

CREATE OR REPLACE FUNCTION platform_set_org_status(p_actor uuid, p_org uuid, p_status text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE old text;
BEGIN
  PERFORM public.platform_check(p_actor, true);
  IF p_status NOT IN ('active', 'suspended') THEN RAISE EXCEPTION 'bad_status'; END IF;
  SELECT o.status::text INTO old FROM public.organizations o WHERE o.id = p_org FOR UPDATE;
  IF old IS NULL THEN RETURN NULL; END IF;
  UPDATE public.organizations SET status = p_status::public.organization_status, updated_at = now() WHERE id = p_org;
  RETURN old;
END $$;

CREATE OR REPLACE FUNCTION platform_my_grants(p_actor uuid)
RETURNS TABLE(id uuid, organization_id uuid, organization_name text, reason text, access_level text, status text, requested_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.platform_check(p_actor, false);
  RETURN QUERY
  SELECT g.id, g.organization_id, o.name::text, g.reason, g.access_level, g.status, g.requested_at, g.expires_at
    FROM public.support_access_grants g JOIN public.organizations o ON o.id = g.organization_id
   WHERE g.requested_by = p_actor ORDER BY g.requested_at DESC LIMIT 50;
END $$;

REVOKE ALL ON FUNCTION platform_check(uuid, boolean), platform_orgs(uuid, text, uuid, int, int), platform_set_org_status(uuid, uuid, text), platform_my_grants(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_check(uuid, boolean), platform_orgs(uuid, text, uuid, int, int), platform_set_org_status(uuid, uuid, text), platform_my_grants(uuid) TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
