-- Reminder emails for breach response actions: remember when each open action was last reminded.
ALTER TABLE breach_actions ADD COLUMN IF NOT EXISTS reminded_at timestamptz;

-- The breach worker also wakes for organizations that have open response actions due within 2 days (or overdue).
CREATE OR REPLACE FUNCTION breach_worker_organization_ids(p_now timestamptz DEFAULT now())
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT d.organization_id FROM public.breach_deadlines d
    JOIN public.breach_incidents i ON i.id = d.incident_id
   WHERE d.met_at IS NULL AND NOT d.waived AND i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE')
     AND COALESCE(d.extended_to, d.due_at) <= p_now + interval '26 hours'
  UNION
  SELECT n.organization_id FROM public.breach_notices n WHERE n.status = 'SENDING'
  UNION
  SELECT p.organization_id FROM public.breach_affected_people p
    JOIN public.breach_incidents i ON i.id = p.incident_id
   WHERE p.email IS NOT NULL AND i.closed_at IS NOT NULL AND i.closed_at <= p_now - interval '90 days'
  UNION
  SELECT a.organization_id FROM public.breach_actions a
   WHERE a.status = 'OPEN' AND a.due_at IS NOT NULL AND a.due_at <= p_now + interval '2 days'
     AND (a.reminded_at IS NULL OR a.reminded_at < p_now - interval '1 day');
$$;
REVOKE ALL ON FUNCTION breach_worker_organization_ids(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION breach_worker_organization_ids(timestamptz) TO consentos_app;
