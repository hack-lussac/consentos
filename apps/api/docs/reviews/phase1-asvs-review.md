# Phase 1 security review: OWASP ASVS 4.0.3, Level 2 (self-review)

**Date:** 2026-11-03 · **Scope:** Phase 1 (API and web app: authentication, sessions, MFA, organizations, access control, audit logging) · **Reviewer:** the development team, not an independent assessor.

> This is a structured self-review, not a penetration test or certification. An external penetration test is planned before production (SECURITY_CHECKLIST S26). Requirements outside Phase 1's scope (file upload, payments, the consent SDK, infrastructure) are reviewed in their own phases.

Legend: ✅ met, with evidence · 🟡 partially met · ⬜ gap (tracked) · n/a not applicable to Phase 1.

## Gaps found by this review and closed before sign-off

| ASVS | Finding | Fix | Evidence |
|---|---|---|---|
| V2.1.5 | Users could not change their password while signed in (only via the email reset). | `POST /auth/password`: requires the current password, rate-limited, keeps this session, signs out all others, emails the user; Security page form. | `auth.test.ts` › change password; E2E "changing the password … signs out other sessions" |
| V14.4.3 / V14.4.7 | The web app was served without a Content-Security-Policy or anti-framing headers (the API already had them). | Strict CSP (no `unsafe-inline`/`unsafe-eval`, nothing external), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP on the built app. | E2E "strict CSP … without a single violation" (mutation-tested: an injected inline script fails it) |

## V2 Authentication

| ID | Requirement (abridged) | Status | Evidence / note |
|---|---|---|---|
| 2.1.1 | Passwords of at least 12 characters | ✅ | `validation.test.ts`; `passwordSchema` |
| 2.1.2 | Passwords of 64+ characters permitted | ✅ | Up to 128 allowed (upper bound caps Argon2 cost) |
| 2.1.3 | No truncation | ✅ | Over-long passwords rejected, never truncated |
| 2.1.4 | Any printable Unicode, incl. spaces and emoji | ✅ | `validation.test.ts` › passphrases with spaces and unicode |
| 2.1.5 | Users can change their password | ✅ | Closed by this review (above) |
| 2.1.6 | Change requires current and new password | ✅ | `auth.test.ts` › change password (wrong current → 401) |
| 2.1.7 | Breached-password check | ⬜ | Planned (k-anonymity range API). Tracked as R3 |
| 2.1.9 | No composition rules | ✅ | NIST 800-63B style policy |
| 2.1.12 | Option to view the typed password | ⬜ | UI enhancement; low risk |
| 2.2.1 | Anti-automation (rate limits, lockout) | ✅ | `auth.test.ts` › rate limits, progressive lockout (mutation-tested) |
| 2.2.3 | Notify users after credential changes | ✅ | Emails on password reset/change, MFA enable/disable, lockout, token reuse |
| 2.4.1 | Passwords stored with an approved KDF | ✅ | Argon2id m=19456,t=2,p=1 + pepper (`auth-primitives.test.ts`) |
| 2.5.1 | Activation/recovery never sends the password | ✅ | Single-use links only |
| 2.5.2 | No password hints or security questions | ✅ | None exist |
| 2.5.6 | Forgotten password uses a secure, single-use, expiring token | ✅ | `auth.test.ts` › password reset (single-use, newest only, purpose-bound) |
| 2.5.7 | Lost MFA recovery preserves assurance | ✅ | Recovery codes; reset does not disable MFA (`mfa.test.ts`) |
| 2.7.x | Out-of-band (SMS/push) authenticators | n/a | Not offered |
| 2.8.1 | Time-based OTP has a defined lifetime | ✅ | 30 s steps, ±1 step (`mfa-primitives.test.ts`, RFC vectors) |
| 2.8.3 | Approved algorithms for OTP | ✅ | RFC 6238 HMAC-SHA1 (authenticator-app standard) |
| 2.8.4 | OTP usable only once in its validity period | ✅ | Atomic replay guard incl. concurrency (`mfa.test.ts`, mutation-tested) |
| 2.8.5 | Reuse attempts logged and notified | 🟡 | Failures logged to login history; reuse attempts not separately alerted |

## V3 Session management

| ID | Requirement | Status | Evidence / note |
|---|---|---|---|
| 3.1.1 | Session tokens never in URLs | ✅ | Bearer header + cookie; email tokens only in URL fragments |
| 3.2.1 | New session token on authentication | ✅ | New session and refresh family per login |
| 3.2.2 | At least 64 bits of entropy | ✅ | 256-bit opaque tokens |
| 3.2.3 | Tokens stored securely in the browser | ✅ | Access token in memory; refresh in HttpOnly cookie (E2E: no web storage, `document.cookie` cannot see it) |
| 3.3.1 | Logout invalidates the session | ✅ | `auth.test.ts` › logout (mutation-tested per-request session check) |
| 3.3.2 | Re-authentication after a maximum lifetime | ✅ | 15 min access, 7 d refresh, 30 d absolute |
| 3.3.3 | Option to end other sessions after a password change | ✅ | Automatic on change and reset |
| 3.3.4 | Users can view and end active sessions | ✅ | `/auth/sessions`, Security page |
| 3.4.1–3.4.5 | Cookie Secure, HttpOnly, SameSite, `__Host-`, Path | ✅ | `auth.test.ts` › hardened refresh cookie; E2E cookie attributes |
| 3.5.2 | Session tokens, not static secrets | ✅ | |
| 3.5.3 | Stateless tokens signed and validated | ✅ | EdDSA only; `alg:none` and HMAC confusion rejected (`auth-primitives.test.ts`) |
| 3.7.1 | Re-authentication for sensitive actions | ✅ | Password for MFA setup/disable and password change; TOTP for code regeneration |

## V4 Access control

| ID | Requirement | Status | Evidence / note |
|---|---|---|---|
| 4.1.1 | Enforced server-side | ✅ | E2E: viewer's direct API call gets 403 |
| 4.1.2 | Attributes used by access control cannot be manipulated | ✅ | Permissions resolved from the database per request; no role claims in tokens |
| 4.1.3 | Least privilege | ✅ | 42 granular permissions; anti-escalation rule (`organizations.test.ts`, mutation-tested) |
| 4.1.5 | Fails securely | ✅ | RLS fails closed without context (`tenant-isolation.test.ts`) |
| 4.2.1 | Protection against IDOR | ✅ | Table-driven IDOR test over every org route; RLS + composite FKs |
| 4.2.2 | CSRF protection | ✅ | Custom header + Origin + SameSite=Strict + JSON-only bodies |
| 4.3.1 | Administrative interfaces use MFA | ⬜ | No platform admin console exists yet; MFA enforcement for platform roles is S36 |

## V5 Validation and encoding (Phase 1 surface)

| ID | Requirement | Status | Evidence / note |
|---|---|---|---|
| 5.1.3 | Positive (allow-list) input validation | ✅ | Strict Zod schemas on every endpoint; mass-assignment tests |
| 5.1.4 | Structured data validated against a schema | ✅ | Same schemas generate the OpenAPI document |
| 5.3.3 | Output escaping for the context | ✅ | React escaping; no `dangerouslySetInnerHTML` |
| 5.3.4 | Parameterised queries | ✅ | Prisma and tagged-template raw SQL only |
| 5.3.x | CSV/formula injection | ✅ | `audit-chain.test.ts` › csvCell |

## V7 Error handling and logging

| ID | Requirement | Status | Evidence / note |
|---|---|---|---|
| 7.1.1 | No credentials or session tokens in logs | ✅ | Log-hygiene tests in `app.test.ts`, `auth.test.ts`, `mfa.test.ts`; compiled-server smoke tests |
| 7.1.2 | No other sensitive data in logs | ✅ | Allow-list request serializers; audit metadata sanitiser; no invitee emails in audit |
| 7.1.3 | Security events logged | ✅ | `security_events`, `login_events` |
| 7.2.1 | Authentication decisions logged | ✅ | Login history incl. MFA outcomes |
| 7.2.2 | Access-control failures logged | 🟡 | Logged as request rejections in app logs, not in the audit chain |
| 7.3.1 | Log injection prevented | ✅ | Structured JSON logs; request IDs validated |
| 7.3.3 | Logs protected from modification | 🟡 | Audit chain detects edits and deletions (superuser test); full-tail rewrite needs external anchoring (ADR-0004) |
| 7.4.1 | Generic error messages, with an ID for support | ✅ | RFC 9457 with `instance` = request ID; no stack traces |

## V8 Data protection

| ID | Requirement | Status | Evidence / note |
|---|---|---|---|
| 8.2.1 | Anti-caching headers on sensitive responses | ✅ | `Cache-Control: no-store` on all API responses |
| 8.2.2 | No sensitive data in browser storage | ✅ | E2E asserts empty local/session storage |
| 8.3.1 | Sensitive data not in URLs | ✅ | Tokens in fragments, removed from history after reading |
| 8.3.4 | Sensitive data identified and protected | 🟡 | TOTP secrets AES-256-GCM; IPs truncated; data-retention jobs are Phase 4/8 |

## V13 API and V14 configuration (Phase 1 surface)

| ID | Requirement | Status | Evidence / note |
|---|---|---|---|
| 13.1.3 | No sensitive data in API URLs | ✅ | |
| 13.2.3 | Cookie-authenticated REST endpoints protected from CSRF | ✅ | Refresh/logout |
| 13.2.5 | Content type validated | ✅ | 415 for non-JSON bodies |
| 14.2.1 | Components up to date, no known vulnerabilities | 🟡 | High/critical blocked in CI; 2 accepted moderate (R1) |
| 14.4.1 | Correct Content-Type with charset | ✅ | |
| 14.4.3 | Content-Security-Policy | ✅ | API: `default-src 'none'`; web: strict policy (closed by this review) |
| 14.4.5 | HSTS | ✅ | API in production; web: CDN in Phase 8 |
| 14.4.7 | Not framable | ✅ | `frame-ancestors 'none'` on both |
| 14.5.3 | Strict CORS origin allow-list | ✅ | `app.test.ts` › CORS (lookalike origins rejected) |

## Open items carried out of Phase 1

| Item | Risk | Plan |
|---|---|---|
| Breached-password screening (2.1.7) | Medium | Before production; k-anonymity range API, opt-out for air-gapped deployments |
| Platform-admin MFA enforcement (4.3.1) | High once an admin console exists | Mandatory before any platform-admin endpoint ships |
| External audit anchoring (7.3.3) | Medium | Hash heads to write-once storage (ADR-0004) |
| Real email transport | Blocks production by design | AWS SES adapter |
| Automated accessibility scan | Low | axe-core in E2E |
| Independent penetration test | High | Before first production customer |
