-- ConsentOS DSR RBAC catalogue completion.
-- Additive only: does not alter existing roles, grants, tables, or tenant policies.
-- Run after 202611050003_dsr_workflow_permissions.

INSERT INTO permissions (key, description) VALUES
  ('dsr:read',       'Read DSR requests and workflow records'),
  ('dsr:manage',     'Manage DSR tasks, discovery, fulfillment and workflow stages'),
  ('dsr:resolve',    'Review and resolve DSR fulfillment'),
  ('evidence:read',  'Read DSR evidence metadata'),
  ('evidence:upload','Upload DSR evidence metadata'),
  ('audit:read',     'Read DSR audit history')
ON CONFLICT (key) DO NOTHING;

-- Follow the existing 202611050003 policy: sensitive DSR permissions are
-- initially assigned only to the organization's system org_admin role.
-- Additional least-privilege roles should be assigned through the RBAC UI/API
-- after the organization has explicitly configured them.
INSERT INTO role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.key
FROM roles AS r
JOIN permissions AS p ON p.key IN (
  'dsr:read',
  'dsr:manage',
  'dsr:resolve',
  'evidence:read',
  'evidence:upload',
  'audit:read'
)
WHERE r.is_system = true
  AND r.key = 'org_admin'
ON CONFLICT (role_id, permission_key) DO NOTHING;
