-- ConsentOS Phase 6: integration credentials and durable webhook event queue.
CREATE TABLE api_keys (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 name varchar(100) NOT NULL,
 key_prefix varchar(24) NOT NULL,
 key_hash char(64) NOT NULL UNIQUE,
 scopes text[] NOT NULL DEFAULT '{}',
 expires_at timestamptz(6), last_used_at timestamptz(6), revoked_at timestamptz(6),
 created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id)
);
CREATE INDEX api_keys_org_created_idx ON api_keys(organization_id,created_at DESC);
CREATE TABLE webhook_endpoints (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 name varchar(100) NOT NULL,
 url varchar(2048) NOT NULL CHECK(url LIKE 'https://%'),
 secret_hash char(64) NOT NULL,
 secret_prefix varchar(24) NOT NULL,
 events text[] NOT NULL DEFAULT '{}',
 is_active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT now(), updated_at timestamptz(6) NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id)
);
CREATE INDEX webhook_endpoints_org_active_idx ON webhook_endpoints(organization_id,is_active);
CREATE TABLE webhook_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 endpoint_id uuid NOT NULL,
 event_type varchar(100) NOT NULL,
 payload jsonb NOT NULL,
 status varchar(20) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','DELIVERING','DELIVERED','FAILED')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 next_attempt_at timestamptz(6) NOT NULL DEFAULT now(), last_error text,
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,endpoint_id) REFERENCES webhook_endpoints(organization_id,id) ON DELETE CASCADE
);
CREATE INDEX webhook_deliveries_queue_idx ON webhook_deliveries(status,next_attempt_at) WHERE status IN ('PENDING','FAILED');
CREATE INDEX webhook_deliveries_org_created_idx ON webhook_deliveries(organization_id,created_at DESC);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['api_keys','webhook_endpoints','webhook_deliveries'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())',t||'_tenant_policy',t);
 END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON api_keys, webhook_endpoints, webhook_deliveries TO consentos_app;

-- Ensure existing tenants can use the new module after deployment.
INSERT INTO permissions(key,description) VALUES
 ('integrations:read','read integrations'),
 ('integrations:manage','manage integrations')
ON CONFLICT(key) DO NOTHING;
INSERT INTO role_permissions(organization_id,role_id,permission_key)
SELECT r.organization_id,r.id,p.key
FROM roles r CROSS JOIN permissions p
WHERE r.is_system = true AND r.key IN ('org_admin','developer')
  AND p.key IN ('integrations:read','integrations:manage')
ON CONFLICT(role_id,permission_key) DO NOTHING;
