-- Consultant console: a person's own agency profile, shown as "Prepared by" on the reports they print. Additive only.
CREATE TABLE IF NOT EXISTS consultant_profiles (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  agency_name   text NOT NULL CHECK (char_length(agency_name) BETWEEN 2 AND 120),
  contact_email text NOT NULL DEFAULT '' CHECK (char_length(contact_email) <= 254),
  website       text NOT NULL DEFAULT '' CHECK (char_length(website) <= 200),
  footer_text   text NOT NULL DEFAULT '' CHECK (char_length(footer_text) <= 300),
  logo          bytea,
  logo_type     text CHECK (logo_type IN ('image/png', 'image/jpeg')),
  show_on_reports boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((logo IS NULL) = (logo_type IS NULL)),
  CHECK (logo IS NULL OR octet_length(logo) <= 204800)
);
ALTER TABLE consultant_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE consultant_profiles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS consultant_profiles_own_policy ON consultant_profiles;
CREATE POLICY consultant_profiles_own_policy ON consultant_profiles
  USING (user_id = app.current_user_id()) WITH CHECK (user_id = app.current_user_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON consultant_profiles TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
