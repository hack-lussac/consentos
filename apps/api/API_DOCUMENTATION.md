# API Documentation

Base path: `/api/v1`.

**Machine-readable spec:** `GET /api/v1/openapi.json` (OpenAPI 3.1, development/staging only; not exposed in production). It is generated from the same Zod schemas the server validates with, and a contract test fails the build if any registered route is undocumented or any documented route does not exist. Import it into Postman, Insomnia, or any OpenAPI viewer.

```bash
curl -s localhost:4000/api/v1/openapi.json > consentos-openapi.json
```

Conventions (binding from Phase 1):
- Errors: RFC 9457 `application/problem+json` with `type`, `title`, `status`, `detail`, `instance` (request ID). No internals.
- Pagination: cursor-based `?limit=&cursor=`, response `{ data, nextCursor }`; `limit` max 100.
- Org-scoped routes: `/api/v1/organizations/:orgId/...`. Cross-tenant or unknown resources return 404.
- Idempotency: `Idempotency-Key` header supported on POST endpoints that create billable or externally visible effects.

## Implemented endpoints (Step 1.4)

All under `/api/v1/auth`. Errors are problem+json. "Generic 202" means the same body is returned whether or not the account exists.

| Method & path | Auth | Body | Success | Notes |
|---|---|---|---|---|
| POST `/register` | — | `{email, password, displayName}` | 202 generic | Existing email: owner gets an `account_exists` email instead; rate limited per IP |
| POST `/verify-email` | — | `{token}` | 204 | Single-use, 24 h; 400 "invalid or expired" otherwise |
| POST `/verify-email/resend` | — | `{email}` | 202 generic | 3 per window per email |
| POST `/login` | — | `{email, password}` | 200 `{accessToken, tokenType, expiresIn, user}` + `__Host-cos_rt` cookie, **or** 200 `{mfaRequired: true, challengeToken, expiresIn}` (no cookie) | 401 generic for wrong password, unknown email or locked; 403 `email_not_verified` / `account_unavailable` only after a correct password; 429 with `Retry-After` |
| POST `/mfa/verify` | — | `{challengeToken, code}` or `{challengeToken, recoveryCode}` | 200 as login | Challenge: 5 min, single-use, 5 attempts then destroyed; codes cannot be replayed |
| POST `/refresh` | cookie + `X-CSRF-Intent: 1` + allowed `Origin` | — | 200 as login (new cookie, or none in the concurrent-refresh grace window) | Reuse of a rotated token revokes the family and session and emails the user |
| POST `/logout` | cookie + CSRF | — | 204 | Idempotent; revokes the session |
| POST `/forgot-password` | — | `{email}` | 202 generic | 30 min single-use link; only the newest link works |
| POST `/reset-password` | — | `{token, password}` | 204 | Revokes all sessions; emails `password_changed` |
| GET `/me` | Bearer | — | 200 profile | |
| POST `/password` | Bearer | `{currentPassword, newPassword}` | 204 | Keeps this session, signs out all others, emails the user |
| GET `/sessions` | Bearer | — | 200 `{data: [...], current}` | Active sessions only |
| DELETE `/sessions/:id` | Bearer | — | 204 | Another user's session returns 404 |
| GET `/login-history` | Bearer | — | 200 `{data}` | Last 50; IPs truncated |
| GET `/mfa` | Bearer | — | 200 `{enabled, recoveryCodesRemaining}` | |
| POST `/mfa/setup` | Bearer | `{password}` | 200 `{otpauthUri, secret}` | Re-authentication required; secret is pending until confirmed |
| POST `/mfa/setup/confirm` | Bearer | `{code}` | 200 `{recoveryCodes}` (shown once) | Activates MFA |
| POST `/mfa/recovery-codes` | Bearer | `{code}` | 200 `{recoveryCodes}` | Replaces the whole set |
| POST `/mfa/disable` | Bearer | `{password, code}` | 204 | Both factors required; user is emailed |

Every Bearer request re-checks the session in the database, so revocation is immediate.

## Organizations, members, invitations, roles (Step 1.6)

All require `Authorization: Bearer`. For org-scoped routes the order of checks is **membership → permission → input validation**: non-members always get **404** (existence is never disclosed), members without the permission get **403**, then invalid input gets **400**.

| Method & path | Permission | Body | Success | Notes |
|---|---|---|---|---|
| POST `/organizations` | verified email | `{name, slug, dataRegion: in\|eu\|us}` | 201 | Creator becomes Organization Admin; 7 built-in roles; free plan. Slug taken → 409 |
| GET `/organizations` | — | — | 200 `{data:[{id,name,slug,dataRegion,role,roleName}]}` | Only your active memberships |
| GET `/organizations/:orgId` | organization:read | — | 200 incl. your `role` and `permissions` | |
| PATCH `/organizations/:orgId` | organization:update | `{name}` | 200 | `dataRegion` is immutable |
| GET `/organizations/:orgId/members` | member:read | — | 200 | |
| PATCH `/organizations/:orgId/members/:userId` | member:update | `{roleKey?, status?: active\|suspended}` | 204 | Anti-escalation (below); last admin → 409 |
| DELETE `/organizations/:orgId/members/:userId` | member:remove (none to leave) | — | 204 | Last admin → 409 |
| POST `/organizations/:orgId/invitations` | member:invite | `{email, roleKey}` | 201 | 7-day link `…/accept-invitation#token=<orgId>.<secret>`; duplicate pending or existing member → 409 |
| GET `/organizations/:orgId/invitations` | member:read | — | 200 | Pending only |
| DELETE `/organizations/:orgId/invitations/:invitationId` | member:invite | — | 204 | Revoke |
| POST `/invitations/accept` | verified email | `{token}` | 200 `{organization}` | Bound to the invited email; single-use |
| GET `/organizations/:orgId/roles` | role:read | — | 200 incl. permissions and member counts | |
| POST `/organizations/:orgId/roles` | role:manage | `{key: "custom:<name>", name, description?, permissions[]}` | 201 | Unknown permission → 400 |
| PATCH `/organizations/:orgId/roles/:roleKey` | role:manage | `{name?, description?, permissions?}` | 204 | Built-in roles' permissions are fixed → 409 |
| DELETE `/organizations/:orgId/roles/:roleKey` | role:manage | — | 204 | Built-in or in-use → 409 |

**Anti-escalation rule:** you may only grant a role (by invitation, member update, or role edit) whose permissions are a subset of your own, and you may not change, suspend or remove a member whose current role exceeds your permissions.

**Permission changes are immediate:** the per-request permission cache (60 s) is versioned per organization and invalidated on every membership or role change.

## Audit log (Step 1.7)

| Method & path | Permission | Notes |
|---|---|---|
| GET `/organizations/:orgId/audit-logs` | audit_log:read | Newest first; `limit`, `cursor`, `action`, `actorUserId`, `resourceType`, `from`, `to` |
| GET `/organizations/:orgId/audit-logs/verify` | audit_log:read | `{valid, checked, headSeq}` or `{valid: false, brokenAtSeq, reason}` |
| GET `/organizations/:orgId/audit-logs/export` | audit_log:export | CSV download, formula-injection safe |

Audited actions: organization.created/updated, member.role_changed/updated/removed/left, invitation.created/revoked/accepted, role.created/updated/deleted.
