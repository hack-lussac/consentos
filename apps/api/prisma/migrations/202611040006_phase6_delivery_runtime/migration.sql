-- Phase 6 runtime: encrypted webhook secret material for HMAC delivery.
-- Existing endpoints have hashes only and must rotate their signing secret after migration.
ALTER TABLE webhook_endpoints ADD COLUMN secret_encrypted text;

-- The app role needs a narrowly scoped way to resolve a presented API-key hash
-- before tenant RLS context exists. The function returns only the matching key.
CREATE OR REPLACE FUNCTION lookup_api_key(p_hash text)
RETURNS TABLE(id uuid, organization_id uuid, scopes text[], expires_at timestamptz, revoked_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT k.id, k.organization_id, k.scopes, k.expires_at, k.revoked_at
  FROM public.api_keys k WHERE k.key_hash = p_hash LIMIT 1;
$$;
REVOKE ALL ON FUNCTION lookup_api_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lookup_api_key(text) TO consentos_app;

-- Atomic cross-tenant queue claim. The SECURITY DEFINER function returns only
-- due deliveries and moves them to DELIVERING with a lease for crash recovery.
CREATE OR REPLACE FUNCTION claim_webhook_deliveries(p_limit integer DEFAULT 20)
RETURNS TABLE(delivery_id uuid, organization_id uuid, endpoint_id uuid, event_type text,
              payload jsonb, attempts integer, endpoint_url text, secret_encrypted text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH picked AS (
    SELECT d.id FROM public.webhook_deliveries d
    JOIN public.webhook_endpoints e ON e.organization_id = d.organization_id AND e.id = d.endpoint_id
    WHERE e.is_active = true AND e.secret_encrypted IS NOT NULL
      AND ((d.status = 'PENDING' AND d.next_attempt_at <= now())
       OR (d.status = 'DELIVERING' AND d.next_attempt_at <= now()))
    ORDER BY d.next_attempt_at, d.created_at
    FOR UPDATE OF d SKIP LOCKED LIMIT LEAST(GREATEST(p_limit, 1), 100)
  ), claimed AS (
    UPDATE public.webhook_deliveries d
       SET status = 'DELIVERING', next_attempt_at = now() + interval '5 minutes'
      FROM picked p WHERE d.id = p.id
    RETURNING d.id, d.organization_id, d.endpoint_id, d.event_type, d.payload, d.attempts
  )
  SELECT c.id, c.organization_id, c.endpoint_id, c.event_type, c.payload, c.attempts,
         e.url, e.secret_encrypted
    FROM claimed c JOIN public.webhook_endpoints e
      ON e.organization_id = c.organization_id AND e.id = c.endpoint_id
   WHERE e.is_active = true AND e.secret_encrypted IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION claim_webhook_deliveries(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_webhook_deliveries(integer) TO consentos_app;

-- FORCE ROW LEVEL SECURITY also applies to the table owner. These narrow owner-only
-- policies let SECURITY DEFINER functions perform exact-hash lookup and queue claims;
-- consentos_app cannot assume consentos_owner and receives EXECUTE-only access.
CREATE POLICY api_keys_definer_lookup ON api_keys FOR SELECT
  USING (current_user = 'consentos_owner');
CREATE POLICY webhook_endpoints_definer_lookup ON webhook_endpoints FOR SELECT
  USING (current_user = 'consentos_owner');
CREATE POLICY webhook_deliveries_definer_claim ON webhook_deliveries FOR ALL
  USING (current_user = 'consentos_owner')
  WITH CHECK (current_user = 'consentos_owner');
