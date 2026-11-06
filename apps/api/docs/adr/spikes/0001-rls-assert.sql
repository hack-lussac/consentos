-- Run as the APP role (consentos_app). Every assertion RAISEs on failure; ON_ERROR_STOP aborts the run.

-- 1. No tenant context -> fail closed
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM spike.purposes;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL no-context: saw % rows', n; END IF;
  RAISE NOTICE 'PASS 1: no tenant context -> 0 rows (fail closed)';
END $$;

BEGIN;
SELECT set_config('app.current_org_id', '11111111-1111-1111-1111-111111111111', true) \g /dev/null
DO $$ DECLARE n int; nm text; BEGIN
  -- 2. Tenant sees only its own rows
  SELECT count(*), max(name) INTO n, nm FROM spike.purposes;
  IF n <> 1 OR nm <> 'acme-analytics' THEN RAISE EXCEPTION 'FAIL acme sees % (%)', n, nm; END IF;
  RAISE NOTICE 'PASS 2: Acme sees only its own row';

  -- 3. Cannot write rows into another tenant
  BEGIN
    INSERT INTO spike.purposes (organization_id, name) VALUES ('22222222-2222-2222-2222-222222222222', 'smuggled');
    RAISE EXCEPTION 'FAIL cross-tenant insert succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS 3: cross-tenant INSERT rejected by WITH CHECK';
  END;

  -- 4. Cannot modify another tenant's rows even when targeting them explicitly
  UPDATE spike.purposes SET name = 'pwned' WHERE organization_id = '22222222-2222-2222-2222-222222222222';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL cross-tenant update hit % rows', n; END IF;
  RAISE NOTICE 'PASS 4: cross-tenant UPDATE affects 0 rows';

  -- 5. Cannot move own row into another tenant
  BEGIN
    UPDATE spike.purposes SET organization_id = '22222222-2222-2222-2222-222222222222';
    RAISE EXCEPTION 'FAIL row re-parented to other tenant';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS 5: re-parenting row to other tenant rejected';
  END;
END $$;
COMMIT;

-- 6. set_config(..., true) is transaction-local: must not leak on a pooled connection
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM spike.purposes;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL context leaked across transactions: % rows', n; END IF;
  RAISE NOTICE 'PASS 6: tenant context does not leak after COMMIT';
END $$;

-- 7. App role cannot disable RLS or alter policy
DO $$ BEGIN
  BEGIN
    EXECUTE 'ALTER TABLE spike.purposes DISABLE ROW LEVEL SECURITY';
    RAISE EXCEPTION 'FAIL app role disabled RLS';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS 7: app role cannot disable RLS';
  END;
END $$;
