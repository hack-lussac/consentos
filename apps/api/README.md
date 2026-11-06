# ConsentOS Phase 1–10 UI preview

This is a frontend-only React + TypeScript UI starter covering all ten ConsentOS roadmap phases.

## Included
- Overview dashboard and navigation
- Consent center
- Cookie manager and banner preview toggle
- Privacy request queue with a local create-request interaction
- Compliance workspace (RoPA, DPIA, risk register, controls/evidence)
- Integrations catalog, API key and webhook overview
- Billing and usage
- Enterprise members, roles and audit log
- AI privacy recommendations
- Workspace settings

## Install into the existing project
1. Back up your current frontend source.
2. Copy `src/App.tsx` and `src/App.css` into your active frontend's source directory (usually `apps/web/src/`).
3. Ensure the frontend entry point renders `<App />` and imports the CSS through `App.tsx`.
4. Run your existing web build command and fix any project-specific import or TypeScript settings.

No backend API calls are made. All metrics and records are demo data; buttons show local preview feedback. Do not treat this UI as connected to production ConsentOS data until API endpoints, authorization, validation, and error handling are integrated and tested.

## Additional modules in this source package

- **Cookie scanner hardening:** registered HTTPS origins only, full DNS answer validation, pinned HTTPS socket, same-origin redirects, 8-second timeout and a 1 MB response cap. Detection is based on HTTP `Set-Cookie` headers; JavaScript/browser-only cookies are outside this scanner's scope.
- **Reporting API:** organization-scoped overview, consent trend and privacy-request aging endpoints are documented in `IMPLEMENTATION_STATUS.md`.
- **Organization UI routes:** cookie management, privacy requests, compliance, integrations and reports are available under `/o/:orgId/...` when the current user has the corresponding permissions.

See `IMPLEMENTATION_STATUS.md` and `SECURITY_RELEASE_NOTES.md` for implementation boundaries and production-readiness requirements.
