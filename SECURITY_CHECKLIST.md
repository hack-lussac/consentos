# Security Checklist

Each item is checked only when backed by a passing automated test or a documented review. Column "Evidence" links to the test or document.

| # | Control | Phase | Status | Evidence |
|---|---|---|---|---|
| S1 | Tenant isolation: RLS enabled + forced on all tenant tables | 1 | ✅ | rls-coverage.test.ts; tenant-isolation.test.ts (mutation-tested) |
| S2 | API connects as non-owner role without BYPASSRLS | 1 | ✅ | rls-coverage.test.ts › app role privileges; readiness.test.ts runtime check |
| S3 | Membership verified server-side for every org-scoped request | 1 | ✅ | organizations.test.ts (mutation-tested); permissions/index.ts orgContext |
| S4 | Cross-tenant IDOR suite for every tenant resource route | 1 | ✅ | organizations.test.ts › IDOR on every organization route (12 routes) |
| S5 | Argon2id password hashing (OWASP parameters) | 1 | ✅ | auth-primitives.test.ts (params, pepper); auth.test.ts › stores only an Argon2id hash |
| S6 | Refresh token rotation + reuse detection | 1 | ✅ | auth.test.ts › refresh token rotation (mutation-tested) |
| S7 | Cookies: __Host- prefix, HttpOnly, Secure, SameSite=Strict | 1 | ✅ | auth.test.ts › login › hardened refresh cookie |
| S8 | CSRF defence on cookie-authenticated endpoints | 1 | ✅ | auth-primitives.test.ts › CSRF; auth.test.ts › refresh is CSRF-protected (mutation-tested) |
| S9 | MFA (TOTP) with replay protection and hashed recovery codes | 1 | ✅ | mfa-primitives.test.ts (RFC vectors); mfa.test.ts (replay, brute force, race; mutation-tested) |
| S10 | No user enumeration on login / reset | 1 | ✅ | auth.test.ts (register, login, forgot-password identical responses) |
| S11 | Rate limiting on auth endpoints | 1 | ✅ | auth.test.ts › rate limits per email; progressive lockout (mutation-tested) |
| S12 | Append-only, hash-chained audit logs; secrets redacted | 1 | ✅ | audit.test.ts (superuser tampering detected; mutation-tested); audit-chain.test.ts |
| S13 | Security headers (CSP, HSTS, frame-ancestors) | 1 | ✅ | app.test.ts › security headers |
| S14 | Input validation (Zod) on every endpoint | 1 | 🟡 middleware + shared schemas ✅; per-endpoint coverage from 1.4 | app.test.ts › request validation |
| S15 | Errors never leak stack traces / internals | 1 | ✅ | app.test.ts › error handling |
| S16 | Secrets never in repo (gitleaks in CI) | 1 | ✅ | ci.yml › security; local scan clean |
| S17 | Dependency + container scanning in CI | 1/8 | 🟡 dependency audit ✅ (blocks high); container scanning Phase 8 | ci.yml |
| S18 | Public website key cannot perform admin actions; Origin checks | 2–3 | ⬜ | |
| S19 | Consent events append-only + hash chain + checkpoints | 2 | ⬜ | |
| S20 | Scanner SSRF controls (private ranges, metadata, DNS pinning, redirects) | 3 | ⬜ | |
| S21 | Upload validation + malware scanning + presigned URLs ≤5 min | 5 | ⬜ | |
| S22 | Webhook HMAC signatures + SSRF-safe delivery | 7 | ⬜ | |
| S23 | KMS encryption at rest, per-region keys | 8 | ⬜ | |
| S24 | Least-privilege IAM per ECS service | 8 | ⬜ | |
| S25 | Backup restore tested; DR runbook | 8 | ⬜ | |
| S26 | External penetration test | 8 | ⬜ | |

| S27 | Composite FKs prevent cross-tenant references | 1 | ✅ | tenant-isolation.test.ts › composite FK |
| S28 | Org must keep an admin; data region immutable; system roles protected | 1 | ✅ | integrity-triggers.test.ts |
| S29 | CI supply chain: actions pinned to SHAs, tool checksums verified, least-privilege token | 1 | ✅ | ci.yml |
| S30 | Non-JSON request bodies rejected (CSRF via simple requests) | 1 | ✅ | app.test.ts › body handling |

| S31 | JWT hardening: EdDSA only, alg:none and HMAC confusion rejected, minimal claims | 1 | ✅ | auth-primitives.test.ts › AccessTokenService |
| S32 | Immediate revocation: session checked on every authenticated request | 1 | ✅ | auth.test.ts › logout (mutation-tested) |
| S33 | Platform reader cannot read tenant rows, even with a spoofed context | 1 | ✅ | rls-coverage.test.ts › platform reader role |

| S34 | TOTP secrets encrypted at rest (AES-256-GCM, bound to user) | 1 | ✅ | mfa-primitives.test.ts › SecretBox; mfa.test.ts › stores the secret only encrypted |
| S35 | MFA challenge is not a session; single-use; attempt-limited | 1 | ✅ | mfa.test.ts › sign-in with MFA |
| S36 | Platform roles must use MFA | 1+ | ⬜ | enforced with admin console |

| S37 | Anti-escalation: grants limited to a subset of the actor's permissions | 1 | ✅ | organizations.test.ts › privilege escalation (mutation-tested) |
| S38 | Permission changes and removals take effect immediately | 1 | ✅ | organizations.test.ts › cache invalidation (mutation-tested) |
| S39 | Invitations bound to the invited email, single-use, tenant-bound token | 1 | ✅ | organizations.test.ts › invitations |
| S40 | Authorization before input processing on org routes | 1 | ✅ | organizations.test.ts › IDOR (bad bodies still 404) |

| S41 | Password change while signed in (current password, others signed out) | 1 | ✅ | auth.test.ts › change password; phase1.spec.ts |
| S42 | Web app strict CSP and security headers, no violations in a real browser | 1 | ✅ | phase1.spec.ts › strict CSP (mutation-tested) |
| S43 | Access token never in web storage; refresh cookie invisible to scripts | 1 | ✅ | phase1.spec.ts › session survives a reload; api.test.ts |
| S44 | Breached-password screening | 1+ | ⬜ | ASVS 2.1.7; see docs/reviews/phase1-asvs-review.md |

## Accepted risks

| ID | Risk | Decision | Review |
|---|---|---|---|
| R3 | No breached-password screening yet (ASVS 2.1.7) | Accepted for Phase 1 only; required before production | Before production |
| R2 | Organization slug existence observable via 409 on creation | Accepted: slugs are public identifiers (future custom domains/URLs) | Revisit if slugs become sensitive |
| R1 | `minimatch` <11.0.1 ReDoS (moderate), reachable only via typescript-eslint glob matching on our own lint config | Accepted: no untrusted input reaches it; forcing a transitive major override risks breaking lint | When typescript-eslint updates its dependency |
