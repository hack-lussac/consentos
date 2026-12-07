-- Plans and limits.
-- Builds on the existing plans and subscriptions tables. Each plan key gets prices and limits in plan_limits.
-- New organizations start on a 14-day Growth trial (a "trialing" subscription) and count as Free when it ends;
-- organizations that existed before this migration are moved to Business, so nothing they use stops working.
-- Limits are enforced in the database, so no code path can go past them: adding a website, inviting a member, adding
-- a custom role, API key, webhook, custom domain, customer-system connection or Consent Manager, or running a website
-- scan fails with a message starting "PLAN_LIMIT:", which the API turns into HTTP 402 with that message.
-- Consent itself is never refused: people recording a choice past the monthly allowance are still recorded, and the
-- Plan page shows the overage. Only the database owner (the operator, through scripts/set-plan.ts) changes a plan.

CREATE TABLE IF NOT EXISTS plan_limits (
  plan_key       text PRIMARY KEY CHECK (plan_key ~ '^[a-z]{2,20}$'),
  name           text NOT NULL,
  position       integer NOT NULL,
  listed         boolean NOT NULL DEFAULT true,
  monthly_inr    integer,          -- NULL = priced on request
  yearly_inr     integer,
  limits         jsonb NOT NULL,   -- resource -> number, or null for unlimited
  updated_at     timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON plan_limits TO consentos_app;

INSERT INTO plan_limits (plan_key, name, position, listed, monthly_inr, yearly_inr, limits) VALUES
  ('free', 'Free', 1, true, 0, 0, '{"websites":1,"members":2,"people_per_month":3000,"site_scans_per_month":3,"data_connections":0,"consent_managers":0,"custom_roles":0,"api_keys":0,"webhooks":0,"custom_domains":0}'),
  ('starter', 'Starter', 2, true, 1499, 14990, '{"websites":2,"members":3,"people_per_month":25000,"site_scans_per_month":20,"data_connections":0,"consent_managers":0,"custom_roles":0,"api_keys":1,"webhooks":1,"custom_domains":0}'),
  ('growth', 'Growth', 3, true, 6999, 69990, '{"websites":5,"members":10,"people_per_month":200000,"site_scans_per_month":100,"data_connections":1,"consent_managers":2,"custom_roles":0,"api_keys":3,"webhooks":3,"custom_domains":0}'),
  ('professional', 'Growth', 3, false, 6999, 69990, '{"websites":5,"members":10,"people_per_month":200000,"site_scans_per_month":100,"data_connections":1,"consent_managers":2,"custom_roles":0,"api_keys":3,"webhooks":3,"custom_domains":0}'),
  ('business', 'Business', 4, true, 19999, 199990, '{"websites":25,"members":50,"people_per_month":1000000,"site_scans_per_month":500,"data_connections":null,"consent_managers":null,"custom_roles":null,"api_keys":null,"webhooks":null,"custom_domains":3}'),
  ('enterprise', 'Enterprise', 5, true, NULL, NULL, '{"websites":null,"members":null,"people_per_month":null,"site_scans_per_month":null,"data_connections":null,"consent_managers":null,"custom_roles":null,"api_keys":null,"webhooks":null,"custom_domains":null}')
ON CONFLICT (plan_key) DO UPDATE SET name = EXCLUDED.name, position = EXCLUDED.position, listed = EXCLUDED.listed,
  monthly_inr = EXCLUDED.monthly_inr, yearly_inr = EXCLUDED.yearly_inr, limits = EXCLUDED.limits, updated_at = now();

-- Plan rows the subscriptions point at (the seed keeps them up to date too).
INSERT INTO plans (id, key, version, name, is_active)
SELECT gen_random_uuid(), k, 1, n, true FROM (VALUES ('growth', 'Growth'), ('business', 'Business')) v(k, n)
WHERE NOT EXISTS (SELECT 1 FROM plans p WHERE p.key = v.k AND p.version = 1);

-- The operator (database owner) may read and change any subscription: this migration, scripts/set-plan.ts.
DROP POLICY IF EXISTS subscriptions_operator ON subscriptions;
CREATE POLICY subscriptions_operator ON subscriptions FOR ALL USING (current_user = 'consentos_owner') WITH CHECK (current_user = 'consentos_owner');

-- Organizations that existed before plans: Business, so nothing they use stops working.
UPDATE subscriptions s SET plan_id = (SELECT id FROM plans WHERE key = 'business' ORDER BY version DESC LIMIT 1), status = 'active',
       current_period_end = NULL, updated_at = now()
 WHERE NOT EXISTS (SELECT 1 FROM plan_limits l JOIN plans p ON p.key = l.plan_key WHERE p.id = s.plan_id AND l.plan_key = 'business');

-- The plan in force: the organization's latest subscription. A trial or paid period that has ended, or a cancelled
-- subscription, counts as Free.
CREATE OR REPLACE FUNCTION app.effective_plan(p_org uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE((
    SELECT CASE
             WHEN s.status = 'canceled' THEN 'free'
             WHEN s.status IN ('trialing', 'past_due', 'grace') AND s.current_period_end IS NOT NULL AND s.current_period_end < now() THEN 'free'
             WHEN s.status = 'active' AND s.current_period_end IS NOT NULL AND s.current_period_end < now() - interval '7 days' THEN 'free'
             ELSE p.key END
      FROM subscriptions s JOIN plans p ON p.id = s.plan_id
     WHERE s.organization_id = p_org ORDER BY s.created_at DESC LIMIT 1), 'free');
$$;

-- Only the operator changes a subscription once it exists; the app may add the first one when an organization is created.
CREATE OR REPLACE FUNCTION app.subscription_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'consentos_owner' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM subscriptions WHERE organization_id = NEW.organization_id) THEN
      RAISE EXCEPTION 'A plan can only be changed by the operator.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A plan can only be changed by the operator.' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS subscriptions_guard ON subscriptions;
CREATE TRIGGER subscriptions_guard BEFORE INSERT OR UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION app.subscription_guard();

-- How many of a resource the organization already has (RLS limits these counts to the organization being written).
CREATE OR REPLACE FUNCTION app.plan_usage(p_org uuid, p_resource text) RETURNS bigint LANGUAGE plpgsql STABLE AS $$
DECLARE n bigint := 0;
BEGIN
  CASE p_resource
    WHEN 'websites' THEN SELECT count(*) INTO n FROM websites WHERE organization_id = p_org;
    WHEN 'members' THEN
      SELECT (SELECT count(*) FROM memberships WHERE organization_id = p_org AND status = 'active')
           + (SELECT count(*) FROM invitations WHERE organization_id = p_org AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now())
        INTO n;
    WHEN 'custom_roles' THEN SELECT count(*) INTO n FROM roles WHERE organization_id = p_org AND NOT is_system;
    WHEN 'api_keys' THEN SELECT count(*) INTO n FROM api_keys WHERE organization_id = p_org AND revoked_at IS NULL;
    WHEN 'webhooks' THEN SELECT count(*) INTO n FROM webhook_endpoints WHERE organization_id = p_org;
    WHEN 'custom_domains' THEN SELECT count(*) INTO n FROM organization_custom_domains WHERE organization_id = p_org;
    WHEN 'data_connections' THEN
      IF to_regclass('public.data_connections') IS NOT NULL THEN EXECUTE 'SELECT count(*) FROM data_connections WHERE organization_id = $1' INTO n USING p_org; END IF;
    WHEN 'consent_managers' THEN
      IF to_regclass('public.dpdp_consent_managers') IS NOT NULL THEN EXECUTE 'SELECT count(*) FROM dpdp_consent_managers WHERE organization_id = $1' INTO n USING p_org; END IF;
    WHEN 'site_scans_per_month' THEN
      IF to_regclass('public.dpdp_site_scans') IS NOT NULL THEN
        EXECUTE $q$SELECT count(*) FROM dpdp_site_scans WHERE organization_id = $1
                   AND created_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'$q$ INTO n USING p_org;
      END IF;
    WHEN 'people_per_month' THEN
      SELECT count(DISTINCT data_subject_id) INTO n FROM consent_events WHERE organization_id = p_org
         AND occurred_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
    ELSE n := 0;
  END CASE;
  RETURN n;
END $$;

-- BEFORE INSERT check. TG_ARGV[0] = resource. Rows that don't count (system roles) pass.
CREATE OR REPLACE FUNCTION app.plan_limit_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  res text := TG_ARGV[0];
  plan_id text;
  plan_name text;
  lim jsonb;
  used bigint;
  noun text;
BEGIN
  IF current_user = 'consentos_owner' THEN RETURN NEW; END IF;
  -- Rotating an API key revokes the old one and adds a new one with the same name: always allowed.
  IF res = 'api_keys' THEN
    IF EXISTS (SELECT 1 FROM api_keys k WHERE k.organization_id = NEW.organization_id AND k.name = (to_jsonb(NEW) ->> 'name')
                AND k.revoked_at >= now() - interval '1 minute') THEN RETURN NEW; END IF;
  END IF;
  IF res = 'custom_roles' THEN
    IF (to_jsonb(NEW) ->> 'is_system')::boolean THEN RETURN NEW; END IF;
  END IF;
  plan_id := app.effective_plan(NEW.organization_id);
  IF plan_id IS NULL THEN RETURN NEW; END IF;
  SELECT l.name, l.limits -> res INTO plan_name, lim FROM plan_limits l WHERE l.plan_key = plan_id;
  IF lim IS NULL OR jsonb_typeof(lim) = 'null' THEN RETURN NEW; END IF;
  used := app.plan_usage(NEW.organization_id, res);
  IF used >= (lim #>> '{}')::bigint THEN
    noun := CASE res
      WHEN 'websites' THEN 'website' WHEN 'members' THEN 'team member' WHEN 'custom_roles' THEN 'custom role'
      WHEN 'api_keys' THEN 'API key' WHEN 'webhooks' THEN 'webhook' WHEN 'custom_domains' THEN 'custom domain'
      WHEN 'data_connections' THEN 'customer-system connection' WHEN 'consent_managers' THEN 'Consent Manager connection'
      WHEN 'site_scans_per_month' THEN 'website scan a month' ELSE res END;
    RAISE EXCEPTION 'PLAN_LIMIT: %', CASE
        WHEN (lim #>> '{}')::bigint = 0 THEN format('The %s plan doesn''t include %ss. Upgrade your plan to use them.', plan_name, regexp_replace(noun, ' a month$', ''))
        WHEN res = 'site_scans_per_month' THEN format('The %s plan includes %s website scans a month. Upgrade your plan for more, or wait until next month.', plan_name, lim #>> '{}')
        ELSE format('The %s plan includes %s %s%s. Upgrade your plan to add more.', plan_name, lim #>> '{}', noun, CASE WHEN (lim #>> '{}')::bigint = 1 THEN '' ELSE 's' END) END
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('websites', 'websites'), ('invitations', 'members'), ('roles', 'custom_roles'), ('api_keys', 'api_keys'),
    ('webhook_endpoints', 'webhooks'), ('organization_custom_domains', 'custom_domains'), ('data_connections', 'data_connections'),
    ('dpdp_consent_managers', 'consent_managers'), ('dpdp_site_scans', 'site_scans_per_month')) AS t(tbl, res)
  LOOP
    IF to_regclass('public.' || r.tbl) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', r.tbl || '_plan_limit', r.tbl);
      EXECUTE format('CREATE TRIGGER %I BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION app.plan_limit_check(%L)', r.tbl || '_plan_limit', r.tbl, r.res);
    END IF;
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION app.effective_plan(uuid), app.plan_usage(uuid, text) TO consentos_app;
