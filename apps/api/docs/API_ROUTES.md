# ANTIMORA API route reference

Generated from the source code on 2026-12-15. Paths are relative to `/api/v1`. Routes under `/public/v1` (consent loader, consent capture, subject portal, DPDP public pages, payment webhook) need no login; they are marked **public**. "Permission" is the first permission the route checks; an empty cell means the route only needs a signed-in member, or the permission is checked inside the service. All other routes need `Authorization: Bearer <access token>` or, for the machine API, an API key. The machine-readable subset is at `/api/v1/openapi.json`.

390 routes in 23 areas.

## access

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/access` | `organization:read` | access.routes.ts |
| POST | `/organizations/{orgId}/access/custom-domains` | `organization:update` | access.routes.ts |
| DELETE | `/organizations/{orgId}/access/custom-domains/{domainId}` | `organization:update` | access.routes.ts |
| POST | `/organizations/{orgId}/access/custom-domains/{domainId}/verify` | `organization:update` | access.routes.ts |
| PUT | `/organizations/{orgId}/access/email-domains` | `organization:update` | access.routes.ts |
| PUT | `/organizations/{orgId}/access/require-mfa` | `organization:update` | access.routes.ts |
| GET | `/tenant` |  | access.routes.ts |

## analytics

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/analytics/overview` |  | analytics.routes.ts |
| GET | `/organizations/{orgId}/analytics/report` |  | analytics.routes.ts |

## audit

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/audit-logs` | `audit_log:read` | audit.routes.ts |
| GET | `/organizations/{orgId}/audit-logs/verify` | `audit_log:read` | audit.routes.ts |

## auditpack

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/audit-pack` | `compliance:read` | auditpack.routes.ts |

## auth

| Method | Path | Permission | Source |
|---|---|---|---|
| POST | `/auth/forgot-password` |  | auth.routes.ts |
| POST | `/auth/login` |  | auth.routes.ts |
| GET | `/auth/login-history` |  | auth.routes.ts |
| POST | `/auth/logout` |  | auth.routes.ts |
| GET | `/auth/me` |  | auth.routes.ts |
| GET | `/auth/mfa` |  | auth.routes.ts |
| POST | `/auth/mfa/disable` |  | auth.routes.ts |
| POST | `/auth/mfa/recovery-codes` |  | auth.routes.ts |
| POST | `/auth/mfa/setup` |  | auth.routes.ts |
| POST | `/auth/mfa/setup/confirm` |  | auth.routes.ts |
| POST | `/auth/mfa/verify` |  | auth.routes.ts |
| POST | `/auth/password` |  | auth.routes.ts |
| POST | `/auth/refresh` |  | auth.routes.ts |
| POST | `/auth/register` |  | auth.routes.ts |
| POST | `/auth/reset-password` |  | auth.routes.ts |
| GET | `/auth/sessions` |  | auth.routes.ts |
| DELETE | `/auth/sessions/{id}` |  | auth.routes.ts |
| POST | `/auth/verify-email` |  | auth.routes.ts |
| POST | `/auth/verify-email/resend` |  | auth.routes.ts |

## automation

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/health/background` |  | automation.routes.ts |
| PUT | `/organizations/{orgId}/automation` | `compliance:manage` | automation.routes.ts |
| POST | `/organizations/{orgId}/automation/send-report` | `compliance:manage` | automation.routes.ts |
| POST | `/organizations/{orgId}/automation/send-summary` | `compliance:manage` | automation.routes.ts |

## banner

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/websites/{websiteId}/banner` |  | banner.routes.ts |
| PUT | `/organizations/{orgId}/websites/{websiteId}/banner` |  | banner.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/banner/analytics` |  | banner.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/banner/publish` |  | banner.routes.ts |

## billing

| Method | Path | Permission | Source |
|---|---|---|---|
| POST | `/billing/razorpay-webhook` |  | billing.routes.ts |
| GET | `/organizations/{orgId}/billing` | `organization:read` | billing.routes.ts |
| POST | `/organizations/{orgId}/billing/checkout` | `organization:update` | billing.routes.ts |
| GET | `/organizations/{orgId}/billing/invoices` | `organization:read` | billing.routes.ts |
| GET | `/organizations/{orgId}/billing/invoices/{id}` | `organization:read` | billing.routes.ts |
| POST | `/organizations/{orgId}/billing/verify` | `organization:update` | billing.routes.ts |
| GET | `/organizations/{orgId}/plan` | `organization:read` | plans.routes.ts |
| GET | `/plans` |  | plans.routes.ts |

## breaches

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/breach-watch/alerts` |  | watch.routes.ts |
| POST | `/organizations/{orgId}/breach-watch/alerts/{id}/dismiss` |  | watch.routes.ts |
| POST | `/organizations/{orgId}/breach-watch/alerts/{id}/escalate` |  | watch.routes.ts |
| POST | `/organizations/{orgId}/breach-watch/pages` |  | watch.routes.ts |
| DELETE | `/organizations/{orgId}/breach-watch/pages/{id}` |  | watch.routes.ts |
| PATCH | `/organizations/{orgId}/breach-watch/pages/{id}` |  | watch.routes.ts |
| POST | `/organizations/{orgId}/breach-watch/run` |  | watch.routes.ts |
| GET | `/organizations/{orgId}/breach-watch/settings` |  | watch.routes.ts |
| PUT | `/organizations/{orgId}/breach-watch/settings` |  | watch.routes.ts |
| PUT | `/organizations/{orgId}/breach-watch/settings/hibp-key` |  | watch.routes.ts |
| PUT | `/organizations/{orgId}/breach-watch/settings/leak-emails` |  | watch.routes.ts |
| POST | `/organizations/{orgId}/breach-watch/sources` |  | watch.routes.ts |
| DELETE | `/organizations/{orgId}/breach-watch/sources/{id}` |  | watch.routes.ts |
| GET | `/organizations/{orgId}/breach-watch/summary` |  | watch.routes.ts |
| GET | `/organizations/{orgId}/breaches` |  | breach.routes.ts |
| POST | `/organizations/{orgId}/breaches` |  | breach.routes.ts |
| GET | `/organizations/{orgId}/breaches/summary` |  | breach.routes.ts |
| GET | `/organizations/{orgId}/breaches/{breachId}` |  | breach.routes.ts |
| PATCH | `/organizations/{orgId}/breaches/{breachId}` |  | breach.routes.ts |
| POST | `/organizations/{orgId}/breaches/{breachId}/assessment` |  | breach.routes.ts |
| POST | `/organizations/{orgId}/breaches/{breachId}/deadlines/{kind}/extension` |  | breach.routes.ts |
| POST | `/organizations/{orgId}/breaches/{breachId}/evidence` |  | breach.routes.ts |
| GET | `/organizations/{orgId}/breaches/{breachId}/export.csv` |  | breach.routes.ts |
| POST | `/organizations/{orgId}/breaches/{breachId}/notices` |  | breach.routes.ts |
| PATCH | `/organizations/{orgId}/breaches/{breachId}/notices/{noticeId}` |  | breach.routes.ts |
| POST | `/organizations/{orgId}/breaches/{breachId}/notices/{noticeId}/approve` |  | breach.routes.ts |
| GET | `/organizations/{orgId}/breaches/{breachId}/people` |  | breach.routes.ts |
| POST | `/organizations/{orgId}/breaches/{breachId}/people` |  | breach.routes.ts |
| POST | `/organizations/{orgId}/breaches/{breachId}/people/import-requests` |  | breach.routes.ts |
| DELETE | `/organizations/{orgId}/breaches/{breachId}/people/{personId}` |  | breach.routes.ts |
| GET | `/organizations/{orgId}/breaches/{breachId}/report` | `compliance:read` | breach-report.routes.ts |
| POST | `/organizations/{orgId}/breaches/{breachId}/transition` |  | breach.routes.ts |

## compliance

| Method | Path | Permission | Source |
|---|---|---|---|
| POST | `/organizations/{orgId}/compliance/assessments/{itemId}/auto-evaluate` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/assessments/{itemId}/controls` |  | compliance.routes.ts |
| PUT | `/organizations/{orgId}/compliance/assessments/{itemId}/controls` |  | compliance.routes.ts |
| POST | `/organizations/{orgId}/compliance/assessments/{itemId}/decision` |  | compliance.routes.ts |
| POST | `/organizations/{orgId}/compliance/assessments/{itemId}/findings` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/auto` |  | compliance.routes.ts |
| PUT | `/organizations/{orgId}/compliance/auto` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/due-items` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/evidence` |  | compliance.routes.ts |
| POST | `/organizations/{orgId}/compliance/evidence` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/export` |  | compliance.routes.ts |
| PATCH | `/organizations/{orgId}/compliance/findings/{itemId}` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/framework-controls` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/history` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/posture` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/report-data` |  | compliance.routes.ts |
| POST | `/organizations/{orgId}/compliance/run-now` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/tasks` |  | compliance.routes.ts |
| GET | `/organizations/{orgId}/compliance/{kind}` |  | compliance.routes.ts |
| POST | `/organizations/{orgId}/compliance/{kind}` |  | compliance.routes.ts |

## consent

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/consent-analytics` | `consent:read` | consent.routes.ts |
| GET | `/organizations/{orgId}/consent-proof/report` |  | consent-proof.routes.ts |
| GET | `/organizations/{orgId}/consent-purposes` | `consent_purpose:read` | consent.routes.ts |
| POST | `/organizations/{orgId}/consent-purposes` | `consent_purpose:manage` | consent.routes.ts |
| PATCH | `/organizations/{orgId}/consent-purposes/{key}` | `consent_purpose:manage` | consent.routes.ts |
| GET | `/organizations/{orgId}/consent-purposes/{key}/versions` | `consent_purpose:read` | consent.routes.ts |
| POST | `/organizations/{orgId}/consent-purposes/{key}/versions` | `consent_purpose:manage` | consent.routes.ts |
| POST | `/organizations/{orgId}/consents` | `consent:write` | consent.routes.ts |
| POST | `/organizations/{orgId}/consents/lookup` | `consent:read` | consent.routes.ts |
| POST | `/organizations/{orgId}/consents/receipt` | `consent:read` | consent.routes.ts |
| GET | `/organizations/{orgId}/consents/recent` | `consent:read` | consent.routes.ts |
| POST | `/organizations/{orgId}/consents/withdraw` | `consent:write` | consent.routes.ts |
| GET | `/organizations/{orgId}/websites` | `website:read` | consent.routes.ts |
| POST | `/organizations/{orgId}/websites` | `website:manage` | consent.routes.ts |
| PATCH | `/organizations/{orgId}/websites/{websiteId}` | `website:manage` | consent.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/banner/check` |  | consent-proof.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/banner/end-test` |  | consent-proof.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/banner/versions` |  | consent-proof.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/banner/versions/{version}/restore` |  | consent-proof.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/consent-chain/verify` | `consent:read` | consent.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/rotate-key` | `website:manage` | consent.routes.ts |
| GET | `/receipt-keys` **public** |  | public.routes.ts |
| GET | `/w/{publicKey}/config` **public** |  | public.routes.ts |
| GET | `/w/{publicKey}/cookies` **public** |  | public.routes.ts |

## cookies

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/cookie-alerts` |  | cookie.routes.ts |
| POST | `/organizations/{orgId}/cookie-alerts/{alertId}/acknowledge` |  | cookie.routes.ts |
| GET | `/organizations/{orgId}/cookie-audits/{auditId}` |  | cookie-audit.routes.ts |
| GET | `/organizations/{orgId}/cookie-audits/{auditId}/export.csv` |  | cookie-audit.routes.ts |
| GET | `/organizations/{orgId}/cookie-audits/{auditId}/findings` |  | cookie-audit.routes.ts |
| GET | `/organizations/{orgId}/cookie-review-settings` |  | cookie-governance.routes.ts |
| PUT | `/organizations/{orgId}/cookie-review-settings` |  | cookie-governance.routes.ts |
| GET | `/organizations/{orgId}/cookie-reviews` |  | cookie-governance.routes.ts |
| POST | `/organizations/{orgId}/cookie-reviews/{requestId}/{path}` |  | cookie-governance.routes.ts |
| GET | `/organizations/{orgId}/cookie-scanner` |  | cookie.routes.ts |
| PATCH | `/organizations/{orgId}/cookies/{cookieId}` |  | cookie.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookie-audits` |  | cookie-audit.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/cookie-audits` |  | cookie-audit.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookie-policy` |  | cookie-governance.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookie-policy/health` |  | cookie-governance.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/cookie-policy/publish` |  | cookie-governance.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookie-policy/text` |  | cookie-governance.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookie-policy/versions/{version}` |  | cookie-governance.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookie-policy/versions/{version}/export.csv` |  | cookie-governance.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookie-scans` |  | cookie.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/cookie-scans` |  | cookie.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookie-scans/{scanId}/changes` |  | cookie.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookie-schedule` |  | cookie.routes.ts |
| PUT | `/organizations/{orgId}/websites/{websiteId}/cookie-schedule` |  | cookie.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/cookies` |  | cookie.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/cookies/accept-suggestions` |  | cookie.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/cookies/archive-stale` |  | cookie.routes.ts |
| POST | `/organizations/{orgId}/websites/{websiteId}/cookies/auto-classify` |  | cookie.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/trackers` |  | cookie.routes.ts |

## dataconnect

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/data-connections` | `privacy_ops:read` | dataconnect.routes.ts |
| POST | `/organizations/{orgId}/data-connections` | `webhook:manage` | dataconnect.routes.ts |
| DELETE | `/organizations/{orgId}/data-connections/{connectionId}` | `webhook:manage` | dataconnect.routes.ts |
| POST | `/organizations/{orgId}/data-connections/{connectionId}/test` | `webhook:manage` | dataconnect.routes.ts |
| POST | `/organizations/{orgId}/privacy/requests/{requestId}/data-connections/erase` | `privacy_ops:manage` | dataconnect.routes.ts |
| POST | `/organizations/{orgId}/privacy/requests/{requestId}/data-connections/find` | `privacy_ops:manage` | dataconnect.routes.ts |
| GET | `/organizations/{orgId}/privacy/requests/{requestId}/data-connections/runs` | `privacy_ops:read` | dataconnect.routes.ts |

## discovery

| Method | Path | Permission | Source |
|---|---|---|---|
| POST | `/organizations/{orgId}/privacy/requests/{requestId}/access-package` | `privacy_ops:manage` | person-report.routes.ts |
| POST | `/organizations/{orgId}/discovery/find-person` |  | discovery.routes.ts |
| GET | `/organizations/{orgId}/discovery/findings` |  | discovery.routes.ts |
| GET | `/organizations/{orgId}/discovery/findings.csv` |  | discovery.routes.ts |
| POST | `/organizations/{orgId}/discovery/findings/review` |  | discovery.routes.ts |
| POST | `/organizations/{orgId}/discovery/findings/tasks` |  | discovery.routes.ts |
| GET | `/organizations/{orgId}/discovery/inventory` |  | discovery.routes.ts |
| GET | `/organizations/{orgId}/discovery/inventory.csv` |  | discovery.routes.ts |
| GET | `/organizations/{orgId}/discovery/keywords` |  | discovery.routes.ts |
| POST | `/organizations/{orgId}/discovery/keywords` |  | discovery.routes.ts |
| DELETE | `/organizations/{orgId}/discovery/keywords/{id}` |  | discovery.routes.ts |
| GET | `/organizations/{orgId}/discovery/overview` |  | discovery.routes.ts |
| GET | `/organizations/{orgId}/discovery/scans` |  | discovery.routes.ts |
| GET | `/organizations/{orgId}/discovery/settings` |  | discovery.routes.ts |
| PUT | `/organizations/{orgId}/discovery/settings` |  | discovery.routes.ts |
| GET | `/organizations/{orgId}/discovery/sources` |  | discovery.routes.ts |
| POST | `/organizations/{orgId}/discovery/sources` |  | discovery.routes.ts |
| DELETE | `/organizations/{orgId}/discovery/sources/{id}` |  | discovery.routes.ts |
| PATCH | `/organizations/{orgId}/discovery/sources/{id}` |  | discovery.routes.ts |
| POST | `/organizations/{orgId}/discovery/sources/{id}/draft-entry` |  | discovery.routes.ts |
| POST | `/organizations/{orgId}/discovery/sources/{id}/scan` |  | discovery.routes.ts |
| POST | `/organizations/{orgId}/discovery/sources/{id}/test` |  | discovery.routes.ts |

## dpdp

| Method | Path | Permission | Source |
|---|---|---|---|
| POST | `/consent-managers/{id}/events` |  | dpdp.routes.ts |
| GET | `/consent-managers/{id}/status` |  | dpdp.routes.ts |
| GET | `/dpdp/notice.css` |  | dpdp.routes.ts |
| POST | `/guardian/view` |  | dpdp.routes.ts |
| POST | `/integrations/machine/dpdp/activity` | `consent:write` | dpdp.routes.ts |
| GET | `/integrations/machine/dpdp/erasures` | `consent:read` | dpdp.routes.ts |
| POST | `/integrations/machine/dpdp/erasures/confirm` | `consent:write` | dpdp.routes.ts |
| POST | `/integrations/machine/dpdp/guardian-requests` | `consent:write` | dpdp.routes.ts |
| GET | `/integrations/machine/dpdp/guardian-requests/{id}` | `consent:read` | dpdp.routes.ts |
| GET | `/integrations/machine/dpdp/guardian-status` | `consent:read` | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/attestations` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/consent-managers` |  | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/consent-managers` |  | dpdp.routes.ts |
| DELETE | `/organizations/{orgId}/dpdp/consent-managers/{id}` |  | dpdp.routes.ts |
| PUT | `/organizations/{orgId}/dpdp/consent-managers/{id}` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/consent-managers/{id}/events` |  | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/consent-managers/{id}/secret` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/guardians` |  | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/guardians` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/guardians/{id}` |  | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/guardians/{id}/resend` |  | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/guardians/{id}/review` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/notice-templates` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/notices/{websiteId}` |  | dpdp.routes.ts |
| PUT | `/organizations/{orgId}/dpdp/notices/{websiteId}` |  | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/notices/{websiteId}/publish` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/notices/{websiteId}/versions/{version}` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/readiness` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/retention` |  | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/retention/confirm` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/retention/records` |  | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/retention/rules` |  | dpdp.routes.ts |
| DELETE | `/organizations/{orgId}/dpdp/retention/rules/{id}` |  | dpdp.routes.ts |
| PUT | `/organizations/{orgId}/dpdp/retention/rules/{id}` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/settings` |  | dpdp.routes.ts |
| PUT | `/organizations/{orgId}/dpdp/settings` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/site-scans` |  | dpdp.routes.ts |
| POST | `/organizations/{orgId}/dpdp/site-scans` |  | dpdp.routes.ts |
| DELETE | `/organizations/{orgId}/dpdp/site-scans/{id}` |  | dpdp.routes.ts |
| GET | `/organizations/{orgId}/dpdp/site-scans/{id}` |  | dpdp.routes.ts |

## iab

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/iab/vendors` | `website:read` | iab.routes.ts |
| GET | `/organizations/{orgId}/websites/{websiteId}/iab` | `website:read` | iab.routes.ts |
| PUT | `/organizations/{orgId}/websites/{websiteId}/iab` | `website:manage` | iab.routes.ts |

## integrations

| Method | Path | Permission | Source |
|---|---|---|---|
| POST | `/integrations/machine/consents/lookup` | `consent:read` | integrations.routes.ts |
| POST | `/integrations/machine/consents/receipt` | `consent:read` | integrations.routes.ts |
| GET | `/integrations/machine/whoami` |  | integrations.routes.ts |
| GET | `/organizations/{orgId}/integrations/api-keys` |  | integrations.routes.ts |
| POST | `/organizations/{orgId}/integrations/api-keys` |  | integrations.routes.ts |
| DELETE | `/organizations/{orgId}/integrations/api-keys/{id}` |  | integrations.routes.ts |
| POST | `/organizations/{orgId}/integrations/api-keys/{id}/rotate` |  | integrations.routes.ts |
| GET | `/organizations/{orgId}/integrations/deliveries` |  | integrations.routes.ts |
| POST | `/organizations/{orgId}/integrations/deliveries/{id}/retry` |  | integrations.routes.ts |
| GET | `/organizations/{orgId}/integrations/webhooks` |  | integrations.routes.ts |
| POST | `/organizations/{orgId}/integrations/webhooks` |  | integrations.routes.ts |
| PATCH | `/organizations/{orgId}/integrations/webhooks/{id}` |  | integrations.routes.ts |
| POST | `/organizations/{orgId}/integrations/webhooks/{id}/rotate-secret` |  | integrations.routes.ts |
| POST | `/organizations/{orgId}/integrations/webhooks/{id}/test` |  | integrations.routes.ts |

## organizations

| Method | Path | Permission | Source |
|---|---|---|---|
| POST | `/invitations/accept` |  | organizations.routes.ts |
| GET | `/organizations` |  | organizations.routes.ts |
| POST | `/organizations` |  | organizations.routes.ts |
| GET | `/organizations/{orgId}` | `organization:read` | organizations.routes.ts |
| PATCH | `/organizations/{orgId}` | `organization:update` | organizations.routes.ts |
| GET | `/organizations/{orgId}/invitations` | `member:read` | organizations.routes.ts |
| POST | `/organizations/{orgId}/invitations` | `member:invite` | organizations.routes.ts |
| DELETE | `/organizations/{orgId}/invitations/{invitationId}` | `member:invite` | organizations.routes.ts |
| GET | `/organizations/{orgId}/members` | `member:read` | organizations.routes.ts |
| DELETE | `/organizations/{orgId}/members/{userId}` | `member:remove` | organizations.routes.ts |
| PATCH | `/organizations/{orgId}/members/{userId}` | `member:update` | organizations.routes.ts |
| GET | `/organizations/{orgId}/roles` | `role:read` | organizations.routes.ts |
| POST | `/organizations/{orgId}/roles` | `role:manage` | organizations.routes.ts |
| DELETE | `/organizations/{orgId}/roles/{roleKey}` | `role:manage` | organizations.routes.ts |
| PATCH | `/organizations/{orgId}/roles/{roleKey}` | `role:manage` | organizations.routes.ts |

## platform

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/live` |  | health.ts |
| GET | `/ready` |  | health.ts |

## privacy

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/privacy-templates` |  | privacy-extras.routes.ts |
| DELETE | `/organizations/{orgId}/privacy-templates/{key}` |  | privacy-extras.routes.ts |
| PUT | `/organizations/{orgId}/privacy-templates/{key}` |  | privacy-extras.routes.ts |
| POST | `/organizations/{orgId}/privacy-templates/{key}/render` |  | privacy-extras.routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/downloads/{grantId}` |  | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsr-approvals/{approvalId}/cancel` | `dsr:manage` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsr-approvals/{approvalId}/decision` | `dsr:approve` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-audit/verify` | `audit:read` | routes.ts |
| DELETE | `/organizations/{orgId}/privacy-workflow/dsr-evidence/{evidenceId}` | `evidence:delete` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-evidence/{evidenceId}/download` | `evidence:read` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsr-evidence/{evidenceId}/export-grants` | `dsr:manage` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsr-export-grants/{grantId}/revoke` | `dsr:manage` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsr-messages/{messageId}/resend` | `dsr:communicate` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-requests` | `dsr:read` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-sla-policies` | `dsr:read` | routes.ts |
| PUT | `/organizations/{orgId}/privacy-workflow/dsr-sla-policies` | `dsr:sla_manage` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsr-sla-policies/{policyId}/deactivate` | `dsr:sla_manage` | routes.ts |
| PATCH | `/organizations/{orgId}/privacy-workflow/dsr-tasks/{taskId}` | `dsr:manage` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-workflow/dashboard` | `dsr:read` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-workflow/members` | `dsr:read` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-workflow/my-approvals` | `dsr:approve` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-workflow/my-tasks` | `dsr:read` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-workflow/reports/summary` | `dsr:read` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsr-workflow/reports/workflows.csv` | `dsr:read` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/approvals` | `dsr:manage` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/audit` | `audit:read` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/discovery` | `dsr:read` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/discovery` | `dsr:manage` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/evidence` | `evidence:read` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/export-grants` | `evidence:read` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/extensions` | `dsr:extension_request` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/fulfillment` | `dsr:read` | routes.ts |
| PATCH | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/fulfillment/checklist/{key}` | `dsr:manage` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/fulfillment/confirm-deletion` | `dsr:erasure_confirm` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/fulfillment/exceptions` | `dsr:manage` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/fulfillment/review` | `dsr:resolve` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/fulfillment/submit` | `dsr:manage` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/fulfillment/whole-exception` | `dsr:manage` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/messages` | `dsr:read` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/notes` | `dsr:read` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/portal-access` | `dsr:read` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/portal-access/revoke` | `dsr:communicate` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/portal-invitations` | `dsr:communicate` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/subject-messages` | `dsr:communicate` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/tasks` | `dsr:read` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/tasks` | `dsr:manage` | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/workflow` | `dsr:read` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/workflow` | `dsr:manage` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/workflow/transition` | `dsr:manage` | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/logout` |  | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/me` |  | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/messages` |  | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/start` |  | routes.ts |
| POST | `/organizations/{orgId}/privacy-workflow/verify` |  | routes.ts |
| GET | `/organizations/{orgId}/privacy-workflow/{token}` |  | routes.ts |
| GET | `/organizations/{orgId}/privacy/requests` |  | privacy.routes.ts |
| POST | `/organizations/{orgId}/privacy/requests` |  | privacy.routes.ts |
| GET | `/organizations/{orgId}/privacy/requests/{requestId}` |  | privacy.routes.ts |
| PATCH | `/organizations/{orgId}/privacy/requests/{requestId}` |  | privacy.routes.ts |
| POST | `/organizations/{orgId}/privacy/requests/{requestId}/comments` |  | privacy.routes.ts |
| GET | `/organizations/{orgId}/privacy/requests/{requestId}/record` |  | privacy-extras.routes.ts |
| GET | `/organizations/{orgId}/privacy/requests/{requestId}/verification` |  | privacy.routes.ts |
| POST | `/organizations/{orgId}/privacy/requests/{requestId}/verification` |  | privacy.routes.ts |
| POST | `/organizations/{orgId}/privacy/requests/{requestId}/verification/{verificationId}/review` |  | privacy.routes.ts |
| GET | `/public/privacy-request/{key}` **public** |  | public-request.routes.ts |
| POST | `/public/privacy-request/{key}` **public** |  | public-request.routes.ts |
| POST | `/public/privacy-request/{key}/confirm` **public** |  | public-request.routes.ts |

## records

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/records/activities` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/activities` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/activities/export.csv` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/activities/suggestions` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/activities/suggestions` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/activities/templates` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/activities/{id}` |  | records.routes.ts |
| PUT | `/organizations/{orgId}/records/activities/{id}` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/activities/{id}/reviewed` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/catalog` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/checklists` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/checklists` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/checklists/{id}` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/checklists/{id}/auto-evaluate` |  | records.routes.ts |
| PUT | `/organizations/{orgId}/records/checklists/{id}/controls/{code}` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/checklists/{id}/controls/{code}/task` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/data-map` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/dpias` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/dpias` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/dpias/{id}` |  | records.routes.ts |
| PUT | `/organizations/{orgId}/records/dpias/{id}` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/dpias/{id}/decision` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/dpias/{id}/reopen` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/dpias/{id}/risks/{index}/register` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/dpias/{id}/submit` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/files` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/files` |  | records.routes.ts |
| DELETE | `/organizations/{orgId}/records/files/{id}` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/files/{id}` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/overview` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/risks` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/risks` |  | records.routes.ts |
| GET | `/organizations/{orgId}/records/risks/suggestions` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/risks/suggestions` |  | records.routes.ts |
| PUT | `/organizations/{orgId}/records/risks/{id}` |  | records.routes.ts |
| POST | `/organizations/{orgId}/records/screen` |  | records.routes.ts |

## training

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/training/items` |  | training.routes.ts |
| POST | `/organizations/{orgId}/training/items` |  | training.routes.ts |
| DELETE | `/organizations/{orgId}/training/items/{id}` |  | training.routes.ts |
| PATCH | `/organizations/{orgId}/training/items/{id}` |  | training.routes.ts |
| GET | `/organizations/{orgId}/training/items/{id}/people` |  | training.routes.ts |
| POST | `/organizations/{orgId}/training/items/{id}/remind` |  | training.routes.ts |
| GET | `/organizations/{orgId}/training/log.csv` |  | training.routes.ts |
| GET | `/organizations/{orgId}/training/mine` |  | training.routes.ts |
| POST | `/organizations/{orgId}/training/mine/{id}/complete` |  | training.routes.ts |
| POST | `/organizations/{orgId}/training/starter` |  | training.routes.ts |

## vendors

| Method | Path | Permission | Source |
|---|---|---|---|
| GET | `/organizations/{orgId}/vendors` |  | vendor.routes.ts |
| POST | `/organizations/{orgId}/vendors` |  | vendor.routes.ts |
| GET | `/organizations/{orgId}/vendors-risk-report` |  | vendor-plus.routes.ts |
| GET | `/organizations/{orgId}/vendors.csv` |  | vendor.routes.ts |
| POST | `/organizations/{orgId}/vendors/import` |  | vendor.routes.ts |
| POST | `/organizations/{orgId}/vendors/import-csv` |  | vendor.routes.ts |
| GET | `/organizations/{orgId}/vendors/suggestions` |  | vendor.routes.ts |
| GET | `/organizations/{orgId}/vendors/template.csv` |  | vendor.routes.ts |
| DELETE | `/organizations/{orgId}/vendors/{id}` |  | vendor.routes.ts |
| PATCH | `/organizations/{orgId}/vendors/{id}` |  | vendor.routes.ts |
| GET | `/organizations/{orgId}/vendors/{id}/questionnaires` |  | vendor-plus.routes.ts |
| POST | `/organizations/{orgId}/vendors/{id}/questionnaires` |  | vendor-plus.routes.ts |
| POST | `/organizations/{orgId}/vendors/{id}/reviewed` |  | vendor.routes.ts |
| GET | `/public/vendor-questionnaire/{token}` |  | vendor-plus.routes.ts |
| POST | `/public/vendor-questionnaire/{token}` |  | vendor-plus.routes.ts |

## Routes declared in a form the generator reads less reliably

| Method | Path | Permission | Area |
|---|---|---|---|
| POST | `/organizations/{orgId}/person-report` |  | discovery |
| GET | `/organizations/{orgId}/audit-logs/export` |  | audit |
| GET | `/organizations/{orgId}/automation` |  | automation |
| GET | `/organizations/{orgId}/cookie-vendors` |  | cookies |
| GET | `/organizations/{orgId}/websites/install-status` | `website:read` | consent |
| POST | `/organizations/{orgId}/websites/quick-setup` | `website:manage` | consent |
| POST | `/organizations/{orgId}/breaches/{breachId}/notices/{noticeId}/send` |  | breaches |
| POST | `/organizations/{orgId}/privacy-workflow/dsrs/{requestId}/evidence` | `evidence:upload` | privacy |
