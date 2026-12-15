-- Webhook endpoints can now send a readable message to Slack or Microsoft Teams, or open a Jira ticket,
-- through the same queue, retries and delivery log as signed webhooks.
ALTER TABLE webhook_endpoints ADD COLUMN IF NOT EXISTS format varchar(12) NOT NULL DEFAULT 'signed';
ALTER TABLE webhook_endpoints DROP CONSTRAINT IF EXISTS webhook_endpoints_format_check;
ALTER TABLE webhook_endpoints ADD CONSTRAINT webhook_endpoints_format_check CHECK (format IN ('signed', 'slack', 'teams', 'jira'));
ALTER TABLE webhook_endpoints ADD COLUMN IF NOT EXISTS config jsonb NOT NULL DEFAULT '{}';

DROP FUNCTION IF EXISTS claim_webhook_deliveries(integer);
CREATE OR REPLACE FUNCTION claim_webhook_deliveries(p_limit integer DEFAULT 20)
RETURNS TABLE(delivery_id uuid, organization_id uuid, endpoint_id uuid, event_type text,
              payload jsonb, attempts integer, endpoint_url text, secret_encrypted text,
              endpoint_format text, endpoint_config jsonb)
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
         e.url, e.secret_encrypted, e.format::text, e.config
    FROM claimed c JOIN public.webhook_endpoints e
      ON e.organization_id = c.organization_id AND e.id = c.endpoint_id
   WHERE e.is_active = true AND e.secret_encrypted IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION claim_webhook_deliveries(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_webhook_deliveries(integer) TO consentos_app;
