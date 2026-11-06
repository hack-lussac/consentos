-- ConsentOS DSR Workflow: register granular permissions.
-- Existing role grants are preserved. New sensitive permissions are
-- granted automatically only to existing system organization admins.

INSERT INTO permissions (key, description) VALUES
  ('dsr:sla_manage', 'Manage DSR SLA policies'),
  ('dsr:extension_request', 'Request DSR deadline extensions'),
  ('dsr:approve', 'Approve DSR workflow actions'),
  ('dsr:approve_erasure', 'Approve DSR erasure execution'),
  ('dsr:approve_export', 'Approve DSR export release'),
  ('dsr:communicate', 'Send communications to data subjects'),
  ('dsr:erasure_confirm', 'Confirm execution of DSR erasure'),
  ('evidence:delete', 'Soft-delete DSR evidence metadata')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.key
FROM roles AS r
CROSS JOIN permissions AS p
WHERE r.is_system = true
  AND r.key = 'org_admin'
  AND p.key IN (
    'dsr:sla_manage',
    'dsr:extension_request',
    'dsr:approve',
    'dsr:approve_erasure',
    'dsr:approve_export',
    'dsr:communicate',
    'dsr:erasure_confirm',
    'evidence:delete'
  )
ON CONFLICT (role_id, permission_key) DO NOTHING;
