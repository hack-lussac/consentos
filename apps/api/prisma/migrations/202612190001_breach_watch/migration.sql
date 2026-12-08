-- ANTIMORA: automatic breach detection ("Breach alerts").
-- Warning signs from four sources become alerts that a person reviews; one click turns an alert into a breach
-- (which starts the DPDP / CERT-In deadlines). Nothing here opens a breach on its own.
--   WEBSITE        the client's pages change: new script, form or iframe destinations, look-alike domains, skimmer code
--   ACCOUNT        unusual activity in this ANTIMORA organization: stolen sessions, lockouts, mass exports or deletions
--   SECURITY_TOOL  alerts posted by the client's own tools (SIEM, firewall, cloud) to a token-protected address
--   LEAK           Have I Been Pwned: the client's domains in known breaches, staff addresses in leaks
-- All tables are tenant tables with forced row-level security. Tokens are stored only as SHA-256 hashes; the
-- Have I Been Pwned key and watched email addresses are stored encrypted by the API (AES-256-GCM).

CREATE TABLE IF NOT EXISTS breach_watch_settings (
  organization_id         uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  website_watch           boolean NOT NULL DEFAULT true,
  website_interval_hours  integer NOT NULL DEFAULT 6 CHECK (website_interval_hours IN (1, 3, 6, 12, 24)),
  account_watch           boolean NOT NULL DEFAULT true,
  export_threshold        integer NOT NULL DEFAULT 25 CHECK (export_threshold BETWEEN 5 AND 1000),
  delete_threshold        integer NOT NULL DEFAULT 25 CHECK (delete_threshold BETWEEN 5 AND 1000),
  leak_watch              boolean NOT NULL DEFAULT true,
  leak_domains            jsonb NOT NULL DEFAULT '[]'::jsonb,
  leak_emails             text CHECK (char_length(leak_emails) <= 20000),
  hibp_key                text CHECK (char_length(hibp_key) <= 500),
  leak_status             jsonb NOT NULL DEFAULT '{}'::jsonb,
  email_alerts            text NOT NULL DEFAULT 'HIGH' CHECK (email_alerts IN ('ALL', 'HIGH', 'NONE')),
  account_cursor          timestamptz,
  next_website_at         timestamptz,
  next_leak_at            timestamptz,
  last_manual_run_at      timestamptz,
  updated_by              uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS breach_watch_pages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  url              text NOT NULL CHECK (char_length(url) BETWEEN 8 AND 2000),
  label            text NOT NULL DEFAULT '' CHECK (char_length(label) <= 120),
  sensitive        boolean NOT NULL DEFAULT false,
  automatic        boolean NOT NULL DEFAULT false,
  paused           boolean NOT NULL DEFAULT false,
  last_checked_at  timestamptz,
  last_status      text CHECK (char_length(last_status) <= 40),
  last_error       text CHECK (char_length(last_error) <= 500),
  baseline_at      timestamptz,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, url),
  UNIQUE (organization_id, id)
);

CREATE TABLE IF NOT EXISTS breach_watch_baseline (
  organization_id  uuid NOT NULL,
  page_id          uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('SCRIPT', 'FORM', 'IFRAME')),
  value            text NOT NULL CHECK (char_length(value) <= 300),
  first_seen       timestamptz NOT NULL DEFAULT now(),
  last_seen        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (page_id, kind, value),
  FOREIGN KEY (organization_id, page_id) REFERENCES breach_watch_pages(organization_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS breach_alert_sources (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  token_prefix      text NOT NULL CHECK (char_length(token_prefix) <= 24),
  token_hash        char(64) NOT NULL UNIQUE,
  received_count    integer NOT NULL DEFAULT 0,
  last_received_at  timestamptz,
  revoked_at        timestamptz,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS breach_alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source           text NOT NULL CHECK (source IN ('WEBSITE', 'ACCOUNT', 'SECURITY_TOOL', 'LEAK')),
  kind             text NOT NULL CHECK (char_length(kind) <= 60),
  severity         text NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  title            text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  summary          text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 4000),
  details          jsonb NOT NULL DEFAULT '{}'::jsonb,
  fingerprint      text NOT NULL CHECK (char_length(fingerprint) <= 300),
  status           text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'DISMISSED', 'ESCALATED')),
  incident_id      uuid REFERENCES breach_incidents(id) ON DELETE SET NULL,
  source_id        uuid REFERENCES breach_alert_sources(id) ON DELETE SET NULL,
  occurrences      integer NOT NULL DEFAULT 1,
  first_seen       timestamptz NOT NULL DEFAULT now(),
  last_seen        timestamptz NOT NULL DEFAULT now(),
  reviewed_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at      timestamptz,
  review_note      text CHECK (char_length(review_note) <= 2000),
  emailed_at       timestamptz,
  UNIQUE (organization_id, fingerprint)
);
CREATE INDEX IF NOT EXISTS breach_alerts_open_idx ON breach_alerts (organization_id, status, last_seen DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['breach_watch_settings','breach_watch_pages','breach_watch_baseline','breach_alert_sources','breach_alerts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_policy', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())', t || '_tenant_policy', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON breach_watch_settings, breach_alerts, breach_alert_sources TO consentos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON breach_watch_pages, breach_watch_baseline TO consentos_app;

-- The public alert address finds its organization from the token hash only (no tenant context yet).
DROP POLICY IF EXISTS breach_alert_sources_definer ON breach_alert_sources;
CREATE POLICY breach_alert_sources_definer ON breach_alert_sources FOR SELECT USING (current_user = 'consentos_owner');
CREATE OR REPLACE FUNCTION breach_alert_source_lookup(p_hash text)
RETURNS TABLE(organization_id uuid, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.organization_id, s.id FROM public.breach_alert_sources s WHERE s.token_hash = p_hash AND s.revoked_at IS NULL;
$$;
REVOKE ALL ON FUNCTION breach_alert_source_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION breach_alert_source_lookup(text) TO consentos_app;

-- The worker visits every active organization (ids only).
DROP POLICY IF EXISTS organizations_definer_breach_watch ON organizations;
CREATE POLICY organizations_definer_breach_watch ON organizations FOR SELECT USING (current_user = 'consentos_owner');
CREATE OR REPLACE FUNCTION breach_watch_organization_ids()
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT o.id FROM public.organizations o WHERE o.status::text = 'active';
$$;
REVOKE ALL ON FUNCTION breach_watch_organization_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION breach_watch_organization_ids() TO consentos_app;

-- Sign-in security events are kept per person (no organization). This narrow function returns, for one
-- organization the caller is working in, the events of its active members since a time. It checks that the
-- caller's tenant context is that organization, so one organization can never read another's events.
DROP POLICY IF EXISTS security_events_definer_breach_watch ON security_events;
CREATE POLICY security_events_definer_breach_watch ON security_events FOR SELECT USING (current_user = 'consentos_owner');
DROP POLICY IF EXISTS memberships_definer_breach_watch ON memberships;
CREATE POLICY memberships_definer_breach_watch ON memberships FOR SELECT USING (current_user = 'consentos_owner');
CREATE OR REPLACE FUNCTION breach_watch_member_events(p_org uuid, p_since timestamptz)
RETURNS TABLE(user_id uuid, type text, severity text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT e.user_id, e.type, e.severity, e.created_at
    FROM public.security_events e
    JOIN public.memberships m ON m.user_id = e.user_id AND m.organization_id = p_org AND m.status::text = 'active'
   WHERE p_org = app.current_org_id()
     AND e.created_at > p_since
     AND e.type IN ('refresh_token_reuse', 'account_locked', 'mfa_disabled', 'login_during_lockout')
   ORDER BY e.created_at
   LIMIT 2000;
$$;
REVOKE ALL ON FUNCTION breach_watch_member_events(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION breach_watch_member_events(uuid, timestamptz) TO consentos_app;
