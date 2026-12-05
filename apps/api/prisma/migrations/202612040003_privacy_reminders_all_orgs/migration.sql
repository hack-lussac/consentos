-- ConsentOS: privacy request reminders for every organization.
-- Covers requests that have NO DSR workflow (identity verification pending, Privacy Operations types such as
-- NOMINATION/OTHER). Requests with a workflow are already handled by the DSR SLA sweep (worker:dsr-sla).
-- Same reviewed pattern as dsr_sweep_organization_ids(): the SECURITY DEFINER function returns organization
-- ids only; each organization is then processed in its own tenant transaction under normal RLS.

CREATE POLICY privacy_requests_definer_reminders ON privacy_requests FOR SELECT
  USING (current_user = 'consentos_owner');

CREATE OR REPLACE FUNCTION privacy_reminder_organization_ids(p_now timestamptz DEFAULT now(), p_stalled_days integer DEFAULT 3)
RETURNS TABLE(organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT pr.organization_id FROM public.privacy_requests pr
   WHERE pr.status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED')
     AND NOT EXISTS (SELECT 1 FROM public.dsr_workflows w WHERE w.organization_id = pr.organization_id AND w.request_id = pr.id)
     AND ((pr.due_at IS NOT NULL AND pr.due_at <= p_now + interval '72 hours')
          OR (pr.status IN ('SUBMITTED', 'IDENTITY_VERIFICATION') AND pr.created_at <= p_now - make_interval(days => p_stalled_days)));
$$;
REVOKE ALL ON FUNCTION privacy_reminder_organization_ids(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy_reminder_organization_ids(timestamptz, integer) TO consentos_app;
