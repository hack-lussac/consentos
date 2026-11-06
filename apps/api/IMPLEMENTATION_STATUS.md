# ConsentOS implementation status — source package

This release is a development implementation package assembled from the supplied `consentos-v010` source. It is not a production certification or a claim that every jurisdictional requirement is satisfied.

## Included product areas

| Area | Included implementation | Boundaries / follow-up |
|---|---|---|
| Consent Engine | Organization-scoped websites and origins, purpose/version management, consent recording and withdrawal, pseudonymous subject references, public consent endpoints, consent receipts and event-chain verification. | Complete jurisdiction-specific policy wording, consent UX review, retention policy, and legal review before production use. |
| Cookie Management | Website cookie inventory, manual classification, scan history, scan results, cookie metadata and API endpoints. | Scanner only observes HTTP `Set-Cookie` response headers. It does not execute JavaScript, load third-party resources, or claim full browser cookie discovery. |
| Cookie Scanner | Authorized registered-origin scan, HTTPS-only transport, DNS answer validation, IP pinning, redirect restrictions, request timeout and response byte cap. | Requires formal SSRF regression tests and operational allow-list/rate controls before internet-facing deployment. |
| Privacy Operations / DSR | Request intake, status workflow, assignment, due dates, comments and event history. | Identity verification, actual fulfillment/deletion across external systems, evidence of completion, appeal and jurisdiction-specific SLA configuration require operational integrations and policy decisions. |
| Compliance Management | RoPA, DPIA, privacy risks, assessments, framework controls, evidence references, approvals, due items and export. | Evidence references are metadata, not binary evidence storage. Control mappings and assessment criteria must be reviewed by qualified compliance/legal owners. |
| Integrations / Webhooks | API keys, webhook endpoints, secret rotation, delivery queue, retry endpoint, signed HTTPS transport, IP validation, redirects disabled and worker entry points. Salesforce and HubSpot connector modules are present. | Configure real provider credentials and OAuth scopes in deployment secrets. Add provider contract tests, dead-letter operations and delivery SLO monitoring. |
| Notifications | Email sender abstractions, privacy reminder worker and outbox-oriented notifications. | Production email provider, templates, bounce/complaint handling and delivery monitoring must be configured. |
| Reporting / Analytics | New tenant-scoped overview, consent trend and privacy aging endpoints, plus a React Reports page. | Metrics are aggregate operational counts; exports, scheduled reports, retention-aware historical snapshots and dashboard filters remain future work. |

## Reporting API

All endpoints require a bearer-authenticated organization member with `compliance:read` permission. Queries execute inside the existing tenant transaction context and filter by `organization_id`.

- `GET /api/v1/organizations/:orgId/reports/overview?from=<ISO>&to=<ISO>` — consent, privacy request, cookie inventory/scan, compliance assessment and webhook delivery counts.
- `GET /api/v1/organizations/:orgId/reports/consent-trend?from=<ISO>&to=<ISO>` — daily consent event counts by action.
- `GET /api/v1/organizations/:orgId/reports/privacy-aging` — open, overdue, due-soon and median completed-request age metrics.

Default reporting window is the previous 30 days. `from` and `to` must be ISO-8601 timestamps with offsets, and `from` cannot be later than `to`.

## Frontend routes

The following organization pages are wired into the authenticated application router:

- `/o/:orgId/consent`
- `/o/:orgId/cookies`
- `/o/:orgId/privacy`
- `/o/:orgId/compliance`
- `/o/:orgId/integrations`
- `/o/:orgId/reports`

The UI preview at `/ui-preview` remains a design preview and must not be treated as an operational source of truth.

## Secure handling

- Never commit `.env`, private keys, database dumps, Redis snapshots, provider credentials or production exports.
- Generate independent secrets per environment and store them in a managed secret store (AWS Secrets Manager/KMS or equivalent).
- Use TLS for API, PostgreSQL and Redis in production; terminate HTTPS at a trusted load balancer and set `TRUST_PROXY_HOPS` to the actual topology.
- Use a dedicated least-privilege database role; retain row-level security and tenant transaction context.
- Restrict cookie scans to websites/origins explicitly registered by an authorized organization member.
- Cookie scans now require HTTPS, validate every DNS answer, pin the socket to a validated address, reject redirects outside the registered origin, cap response bytes and enforce a timeout.
- Keep access tokens in memory and refresh tokens in HttpOnly cookies as implemented by the existing auth client/server.
- Run dependency, unit, integration, tenant-isolation, API authorization, DAST and manual security reviews before production.

## Build and verification

This archive is source code only. Dependency installation, build, typecheck, lint, unit tests and isolated-database integration tests must be run in the target environment. Do not point integration tests at a production or developer database. Do not use destructive schema reset commands.
