BEGIN;

-- Enable and force tenant isolation on all DSR workflow tables.
DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'dsr_approvals',
    'dsr_audit_events',
    'dsr_deadline_extensions',
    'dsr_discovery_records',
    'dsr_escalations',
    'dsr_evidence',
    'dsr_export_grants',
    'dsr_fulfillments',
    'dsr_messages',
    'dsr_reminders',
    'dsr_sla_policies',
    'dsr_tasks',
    'dsr_workflows'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',
      t
    );

    EXECUTE format(
      'ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',
      t
    );

    EXECUTE format(
      'CREATE POLICY %I ON public.%I
       FOR ALL
       TO consentos_app
       USING (organization_id = app.current_org_id())
       WITH CHECK (organization_id = app.current_org_id())',
      t || '_tenant_isolation',
      t
    );
  END LOOP;
END $$;

-- DSR audit events are append-only.
REVOKE UPDATE, DELETE
ON public.dsr_audit_events
FROM consentos_app;

CREATE OR REPLACE FUNCTION app.reject_dsr_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'DSR audit events are immutable'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS dsr_audit_events_immutable
ON public.dsr_audit_events;

CREATE TRIGGER dsr_audit_events_immutable
BEFORE UPDATE OR DELETE
ON public.dsr_audit_events
FOR EACH ROW
EXECUTE FUNCTION app.reject_dsr_audit_mutation();

COMMIT;
