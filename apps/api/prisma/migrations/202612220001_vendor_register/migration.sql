-- Vendor register: every company that handles personal data for the organization (processors and recipients), with the
-- agreement, security review and renewal dates, and reminders before they run out.
CREATE TABLE IF NOT EXISTS vendors (
  id                    uuid PRIMARY KEY,
  organization_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name                  text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  role                  text NOT NULL DEFAULT 'PROCESSOR' CHECK (role IN ('PROCESSOR', 'RECIPIENT', 'JOINT')),
  service               text NOT NULL DEFAULT '' CHECK (length(service) <= 400),
  website               text NOT NULL DEFAULT '' CHECK (length(website) <= 300),
  country               text NOT NULL DEFAULT '' CHECK (length(country) <= 60),
  data_types            jsonb NOT NULL DEFAULT '[]',
  contact_name          text NOT NULL DEFAULT '' CHECK (length(contact_name) <= 120),
  contact_email         text NOT NULL DEFAULT '' CHECK (length(contact_email) <= 254),
  owner_user_id         uuid REFERENCES users(id) ON DELETE SET NULL,
  status                text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'UNDER_REVIEW', 'OFFBOARDED')),
  agreement_status      text NOT NULL DEFAULT 'NONE' CHECK (agreement_status IN ('NONE', 'REQUESTED', 'SIGNED')),
  agreement_signed_at   date,
  agreement_expires_at  date,
  security_review       text NOT NULL DEFAULT 'NOT_DONE' CHECK (security_review IN ('NOT_DONE', 'PASSED', 'ISSUES')),
  last_reviewed_at      date,
  review_every_months   integer NOT NULL DEFAULT 12 CHECK (review_every_months BETWEEN 1 AND 60),
  notes                 text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  source                text NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'RECORDS', 'COOKIES')),
  reminded_at           timestamptz,
  created_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS vendors_org_name_idx ON vendors (organization_id, lower(name));
ALTER TABLE vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendors FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vendors_tenant_policy ON vendors;
CREATE POLICY vendors_tenant_policy ON vendors USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON vendors TO consentos_app;

-- The worker finds organizations with a renewal or review coming up (ids only), then works inside each one as usual.
DROP POLICY IF EXISTS vendors_definer ON vendors;
CREATE POLICY vendors_definer ON vendors FOR SELECT USING (current_user = 'consentos_owner');
CREATE OR REPLACE FUNCTION vendor_due_organization_ids(p_now timestamptz)
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT v.organization_id FROM public.vendors v
   WHERE v.status <> 'OFFBOARDED'
     AND (v.reminded_at IS NULL OR v.reminded_at < p_now - interval '7 days')
     AND ((v.agreement_expires_at IS NOT NULL AND v.agreement_expires_at < (p_now + interval '30 days')::date)
       OR (v.last_reviewed_at IS NOT NULL AND (v.last_reviewed_at + make_interval(months => v.review_every_months)) < (p_now + interval '14 days')::date))
   LIMIT 200;
$$;
REVOKE ALL ON FUNCTION vendor_due_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vendor_due_organization_ids(timestamptz) TO consentos_app;
