-- Reply templates: an organization's own wording for the messages it sends to people who made a privacy request.
-- Rows exist only where the organization changed the built-in wording; everything else comes from the built-in templates.
CREATE TABLE IF NOT EXISTS privacy_reply_templates (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key varchar(40) NOT NULL,
  body text NOT NULL CHECK (length(body) BETWEEN 10 AND 8000),
  updated_by uuid,
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, key)
);
ALTER TABLE privacy_reply_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE privacy_reply_templates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS privacy_reply_templates_tenant_policy ON privacy_reply_templates;
CREATE POLICY privacy_reply_templates_tenant_policy ON privacy_reply_templates USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
DROP POLICY IF EXISTS privacy_reply_templates_owner ON privacy_reply_templates;
CREATE POLICY privacy_reply_templates_owner ON privacy_reply_templates FOR ALL USING (current_user = 'consentos_owner') WITH CHECK (current_user = 'consentos_owner');
GRANT SELECT, INSERT, UPDATE, DELETE ON privacy_reply_templates TO consentos_app;
DO $$ BEGIN IF to_regproc('public.antimora_ensure_backup_policies') IS NOT NULL THEN PERFORM public.antimora_ensure_backup_policies(); END IF; END $$;
