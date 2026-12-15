-- Lets the operator role (consentos_owner) READ every table, so a full database backup can be taken.
-- Row-level security applies to the owner too (FORCE), so without this pg_dump stops with "query would be affected by row-level security policy".
-- It adds a read-only policy for consentos_owner only. The app role (consentos_app) is not affected and still sees one organization at a time.
CREATE OR REPLACE FUNCTION public.antimora_ensure_backup_policies() RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c
    WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND c.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'owner_backup_read')
  LOOP
    EXECUTE format('CREATE POLICY owner_backup_read ON public.%I FOR SELECT TO consentos_owner USING (true)', r.relname);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.antimora_ensure_backup_policies() FROM PUBLIC;
SELECT public.antimora_ensure_backup_policies();
