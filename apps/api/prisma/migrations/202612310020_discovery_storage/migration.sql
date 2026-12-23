-- Data discovery: cloud storage buckets (S3-compatible) as a source type. Additive: existing sources are untouched.
ALTER TABLE discovery_sources DROP CONSTRAINT IF EXISTS discovery_sources_type_check;
ALTER TABLE discovery_sources ADD CONSTRAINT discovery_sources_type_check CHECK (type IN ('POSTGRES', 'MYSQL', 'STORAGE', 'FILE', 'SCHEMA', 'WEBSITE', 'CONNECTION'));

-- The background worker also picks up scheduled storage sources.
CREATE OR REPLACE FUNCTION discovery_due_sources(p_now timestamptz)
RETURNS TABLE(organization_id uuid, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.organization_id, s.id FROM public.discovery_sources s
   WHERE s.next_scan_at IS NOT NULL AND s.next_scan_at <= p_now AND s.schedule <> 'MANUAL' AND s.type IN ('POSTGRES', 'MYSQL', 'STORAGE', 'WEBSITE', 'SCHEMA', 'CONNECTION')
   ORDER BY s.next_scan_at LIMIT 50;
$$;
REVOKE ALL ON FUNCTION discovery_due_sources(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION discovery_due_sources(timestamptz) TO consentos_app;
