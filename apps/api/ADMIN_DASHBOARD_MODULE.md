# Admin, Organization & User Dashboard module

## Included
- Organization dashboard at `/o/:orgId/dashboard`.
- Permission-aware module shortcuts based on the organization's effective permissions.
- Read-only KPI summaries using the existing tenant-scoped reporting endpoint.
- Member count and links to existing member and role management screens.
- Organization settings shortcut and status display.
- Navigation entry in the authenticated organization sidebar.

## Security notes
- Dashboard data is fetched from authenticated API endpoints; the UI does not bypass API authorization.
- Module links are filtered for usability only. API permission checks remain authoritative.
- No credentials, tokens, or personal data are stored in the dashboard.
- No billing or deployment code is included in this module.

## API dependencies
- `GET /organizations/:orgId`
- `GET /organizations/:orgId/reports/overview`
- `GET /organizations/:orgId/members`

The reports and members requests are enabled only when the current user's organization permissions allow them. Metrics are derived from the reporting endpoint's existing response shape.

## Validation status
The new page and route wiring were syntax-checked. A full workspace TypeScript check, frontend build, browser test, and live API verification have not been run in this packaging environment. Run these checks in the project's normal pnpm workspace before merging or deployment.
