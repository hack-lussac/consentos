-- 0002 security: tenant context functions, grants, RLS policies, integrity triggers (ADR-0002).
-- Runs as consentos_owner. The API connects as consentos_app, which owns nothing and cannot bypass RLS.
-- Prisma does not model anything in this file; tests/integration/{rls,grants,triggers}.test.ts verify it.

-- ===================================================================== tenant context
CREATE SCHEMA IF NOT EXISTS app;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO consentos_app;
GRANT USAGE ON SCHEMA public TO consentos_app;

-- Unset context -> NULL -> every tenant predicate is NULL -> no rows (fail closed).
CREATE FUNCTION app.current_org_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.current_org_id', true), '')::uuid $$;

CREATE FUNCTION app.current_user_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid $$;

-- Evaluated with the caller's privileges; relies on the memberships policy that lets a user see own rows.
CREATE FUNCTION app.is_active_member(org uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = org AND m.user_id = app.current_user_id() AND m.status = 'active'
    )
  $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_org_id(), app.current_user_id(), app.is_active_member(uuid) TO consentos_app;

-- ===================================================================== grants (explicit, least privilege)
-- Global identity tables: accessed only via the auth/users modules.
GRANT SELECT, INSERT, UPDATE, DELETE ON users, sessions, refresh_tokens, auth_tokens, mfa_recovery_codes TO consentos_app;
-- Reference data: seeded by the owner, read-only at runtime.
GRANT SELECT ON permissions, plans TO consentos_app;
-- Append-only.
GRANT SELECT, INSERT ON login_events, audit_logs, security_events TO consentos_app;
-- Tenant tables.
GRANT SELECT, INSERT, UPDATE ON organizations, subscriptions, outbox_events TO consentos_app;  -- no hard deletes
GRANT SELECT, INSERT, UPDATE, DELETE ON roles, role_permissions, memberships, invitations TO consentos_app;

-- ===================================================================== RLS
-- INVARIANT: inside a tenant transaction exactly one tenant is visible. Cross-organization visibility
-- (the org switcher) exists ONLY in user-scoped transactions, i.e. when no tenant context is set.

-- organizations: current org; or, with no tenant context, orgs where the user is an active member.
-- Creatable by the authenticated user for themselves; mutable only in its own tenant context.
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY organizations_select ON organizations FOR SELECT
  USING (id = app.current_org_id() OR (app.current_org_id() IS NULL AND app.is_active_member(id)));
CREATE POLICY organizations_insert ON organizations FOR INSERT
  WITH CHECK (created_by = app.current_user_id() AND id = app.current_org_id());
CREATE POLICY organizations_update ON organizations FOR UPDATE
  USING (id = app.current_org_id()) WITH CHECK (id = app.current_org_id());

-- memberships: current org; or, with no tenant context, the user's own memberships. Writes tenant-scoped.
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY memberships_select ON memberships FOR SELECT
  USING (organization_id = app.current_org_id() OR (app.current_org_id() IS NULL AND user_id = app.current_user_id()));
CREATE POLICY memberships_write ON memberships FOR ALL
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());

-- roles: current org; or, with no tenant context, roles of orgs the user belongs to. Writes tenant-scoped.
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
CREATE POLICY roles_select ON roles FOR SELECT
  USING (organization_id = app.current_org_id() OR (app.current_org_id() IS NULL AND app.is_active_member(organization_id)));
CREATE POLICY roles_write ON roles FOR ALL
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());

-- Strictly tenant-scoped tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['role_permissions', 'invitations', 'subscriptions', 'outbox_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())',
      t || '_tenant', t);
  END LOOP;
END $$;

-- audit_logs / security_events: org rows readable in-tenant only. Platform-level rows (NULL org) may be
-- written when no tenant context is set, but are NOT readable by the app role (platform reporting role, Phase 6).
-- Writers must not use INSERT ... RETURNING for NULL-org rows (use createMany).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_logs', 'security_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (organization_id = app.current_org_id())', t || '_select', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR INSERT WITH CHECK (organization_id = app.current_org_id() OR (organization_id IS NULL AND app.current_org_id() IS NULL))',
      t || '_insert', t);
  END LOOP;
END $$;

-- ===================================================================== integrity triggers
-- Append-only guard. Optional trigger arguments name columns that may be changed ONLY to NULL
-- (needed so FK ON DELETE SET NULL works for personal-data erasure without making history editable).
CREATE FUNCTION app.enforce_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  nullable_cols text[] := TG_ARGV;
  c text;
BEGIN
  IF TG_OP = 'UPDATE' AND array_length(nullable_cols, 1) > 0 THEN
    IF (to_jsonb(OLD) - nullable_cols) = (to_jsonb(NEW) - nullable_cols) THEN
      FOREACH c IN ARRAY nullable_cols LOOP
        IF (to_jsonb(NEW) -> c) IS DISTINCT FROM (to_jsonb(OLD) -> c) AND (to_jsonb(NEW) -> c) <> 'null'::jsonb THEN
          RAISE EXCEPTION 'append-only table %: column % may only be set to NULL', TG_TABLE_NAME, c
            USING ERRCODE = 'insufficient_privilege';
        END IF;
      END LOOP;
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'append-only table %: % is not permitted', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION app.enforce_append_only();
CREATE TRIGGER security_events_append_only BEFORE UPDATE OR DELETE ON security_events
  FOR EACH ROW EXECUTE FUNCTION app.enforce_append_only();
CREATE TRIGGER login_events_append_only BEFORE UPDATE OR DELETE ON login_events
  FOR EACH ROW EXECUTE FUNCTION app.enforce_append_only('user_id');
-- DELETE always raises. Retention purges (Phase 8) run as the owner in an audited maintenance transaction
-- that disables these triggers explicitly; the app role can never do so.
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION app.enforce_append_only();
CREATE TRIGGER security_events_no_truncate BEFORE TRUNCATE ON security_events
  FOR EACH STATEMENT EXECUTE FUNCTION app.enforce_append_only();
CREATE TRIGGER login_events_no_truncate BEFORE TRUNCATE ON login_events
  FOR EACH STATEMENT EXECUTE FUNCTION app.enforce_append_only();

-- Data region is immutable (ADR-0005). Moving regions is a supervised migration, not an UPDATE.
CREATE FUNCTION app.enforce_immutable_data_region() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.data_region IS DISTINCT FROM OLD.data_region THEN
    RAISE EXCEPTION 'organizations.data_region is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER organizations_immutable_region BEFORE UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION app.enforce_immutable_data_region();

-- System roles keep their key and system flag (permission checks and the admin guard depend on them).
CREATE FUNCTION app.protect_system_roles() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.is_system AND (NEW.key IS DISTINCT FROM OLD.key OR NEW.is_system IS DISTINCT FROM OLD.is_system
                        OR NEW.organization_id IS DISTINCT FROM OLD.organization_id) THEN
    RAISE EXCEPTION 'system role % cannot be renamed or converted', OLD.key USING ERRCODE = 'check_violation';
  END IF;
  IF NOT OLD.is_system AND NEW.is_system THEN
    RAISE EXCEPTION 'custom roles cannot become system roles' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER roles_protect_system BEFORE UPDATE ON roles
  FOR EACH ROW EXECUTE FUNCTION app.protect_system_roles();

-- An organization must always keep at least one active org_admin (prevents lock-out).
-- Deferred: checked at COMMIT, so admin hand-over inside one transaction is allowed.
CREATE FUNCTION app.ensure_org_has_admin() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE org uuid := OLD.organization_id;
BEGIN
  -- Organization itself gone (owner-run offboarding cascade): nothing to protect.
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = org) THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM memberships m
    JOIN roles r ON r.organization_id = m.organization_id AND r.id = m.role_id
    WHERE m.organization_id = org AND m.status = 'active' AND r.key = 'org_admin'
  ) THEN
    RAISE EXCEPTION 'organization must retain at least one active org_admin' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER memberships_keep_admin AFTER UPDATE OR DELETE ON memberships
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.ensure_org_has_admin();

-- At most one pending invitation per (organization, email). Partial index: not expressible in Prisma.
CREATE UNIQUE INDEX invitations_one_pending_per_email
  ON invitations (organization_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
