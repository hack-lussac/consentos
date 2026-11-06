# Security release notes

## Changes in this package

1. Added reporting endpoints scoped by organization membership and `compliance:read` permission. Aggregate SQL runs through `withTenant` and explicitly filters by organization ID.
2. Added a Reports & Analytics frontend page and organization navigation links for the existing consent, cookie, privacy, compliance and integrations pages.
3. Hardened cookie scanning: HTTPS-only; no embedded credentials; public IP classification using the shared IP classifier; all DNS answers must be public; the HTTPS request is pinned to the selected validated address; redirects are limited to the same origin; response streaming is capped at 1 MB; request timeout is 8 seconds.
4. Cookie `Domain` attributes are only inventoried when the domain matches the scan host or is a valid parent domain.

## Important limitations

- A static source review is not a penetration test. No security certification is implied.
- Cookie scanning is an HTTP response-header scan, not a browser automation crawler.
- The reporting module uses current retained tables and does not create immutable historical snapshots.
- DSR workflow tracking does not itself perform data deletion/portability in connected third-party systems.
- Provider integrations need production OAuth credentials, scopes, callback URLs and provider-specific security review.

## Required before production

- Run unit and integration tests against a disposable, isolated PostgreSQL database.
- Verify tenant RLS for every tenant-owned table and every report query.
- Add tests for DNS rebinding, IPv4/IPv6 special ranges, redirect chains, malformed headers, response caps and timeouts.
- Review permission matrix, secrets lifecycle, audit retention, backups, restore drills, incident response and privacy legal bases.
- Configure and test production email, webhook delivery workers, dead-letter handling, observability and alerting.
