-- 0003 platform reader: platform-level (organization_id IS NULL) security events and audit rows were
-- write-only for every role because of FORCE RLS. Grant read access to a dedicated, read-only role
-- used by the super-admin console. Policies are scoped TO the role, so the app role cannot use them
-- and no session variable can spoof access. The role is created by infrastructure (roles.sql.in).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'consentos_platform_reader') THEN
    RAISE EXCEPTION 'role consentos_platform_reader is missing: apply infrastructure/docker/postgres-init/roles.sql.in first';
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO consentos_platform_reader;
-- PostgreSQL evaluates all applicable policies; the tenant policies call these functions.
-- For this role they return NULL (no context is ever set), so tenant rows stay invisible.
GRANT USAGE ON SCHEMA app TO consentos_platform_reader;
GRANT EXECUTE ON FUNCTION app.current_org_id(), app.current_user_id(), app.is_active_member(uuid) TO consentos_platform_reader;
GRANT SELECT ON security_events, audit_logs TO consentos_platform_reader;

CREATE POLICY security_events_platform_read ON security_events FOR SELECT TO consentos_platform_reader
  USING (organization_id IS NULL);
CREATE POLICY audit_logs_platform_read ON audit_logs FOR SELECT TO consentos_platform_reader
  USING (organization_id IS NULL);

-- RESTRICTIVE policies are ANDed with every permissive policy. Without these, the reader could set
-- app.current_org_id itself and satisfy the PUBLIC tenant policies on these tables (verified by test).
CREATE POLICY security_events_platform_only ON security_events AS RESTRICTIVE FOR SELECT TO consentos_platform_reader
  USING (organization_id IS NULL);
CREATE POLICY audit_logs_platform_only ON audit_logs AS RESTRICTIVE FOR SELECT TO consentos_platform_reader
  USING (organization_id IS NULL);
