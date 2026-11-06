# DSR Security Review

Scope: the DSR module, its integration points (auth, RBAC, tenancy/RLS, email, storage, public routes)
and the defects found while integrating it. Method: source review plus executed tests against a real
PostgreSQL 16 with the project's role model (`consentos_owner` / `consentos_app` NOBYPASSRLS /
`consentos_platform_reader`), Redis, and a real Chromium against the production build and its CSP.

## 1. Defects found and fixed

| # | Severity | Finding | Fix | Evidence |
|---|---|---|---|---|
| S1 | Critical (availability) | No table grants on the 13 DSR tables for `consentos_app`; every DSR endpoint failed with "permission denied" | Least-privilege grants in `202611070001` (no DELETE anywhere; audit/escalations/discovery append-only) | `rls-coverage.test.ts` APPEND_ONLY / NO_HARD_DELETE; upgrade-path test |
| S2 | High (availability, existing feature) | Identity-verification review used `SELECT … FOR UPDATE` on an immutable table the app cannot update → every review returned 500, so no request could ever be verified | Removed the redundant row lock (request row lock + unique decision constraint still serialise) | `dsr-workflow.test.ts` identity scenario |
| S3 | High (confidentiality) | Export download token in the URL path was written verbatim to API access and error logs | `safePath` redacts `<uuid>.<secret>` path segments | `tests/unit/dsr-security.test.ts` |
| S4 | High (integrity) | Emails/notifications were sent inside DB transactions: a rolled-back action could still email the subject; a failed send could roll back the business action | `afterCommit` hooks; delivery status recorded separately; resend endpoint | e2e: delivery status `SENT` after commit |
| S5 | Medium (integrity) | Audit hash chain used app-clock timestamps; same-millisecond or skewed-clock events could fail verification | Monotonic timestamp per organization under the existing advisory lock | `dsr-workflow.test.ts` chain verify over 20+ events |
| S6 | Medium (race) | `cancelApproval` could overwrite a concurrent decision; export-grant revoke unguarded | Guarded `UPDATE … WHERE status='PENDING'` / `revoked_at IS NULL` | `dsr-workflow.test.ts` cancel-after-decide → 409 |
| S7 | Medium (privacy) | Global stylesheet of `/ui-preview` triggered a third-party Google Fonts request from every page (blocked by CSP but attempted) | Import removed; preview route lazy-loaded | e2e asserts zero CSP violations |
| S8 | Medium (deploy safety) | First draft of the new migration would fail on databases with NULL policy arrays (FORCE RLS hid rows from the backfill) | Lift FORCE only inside the migration transaction | Upgrade-path test (previous release → new) |
| S9 | Low (correctness) | Stale compiled `.js` files in `src/` shadowed TypeScript sources under `tsx` | Deleted | — |
| S10 | Low | Committed Redis `dump.rdb` (from local testing) | Removed; `*.rdb` ignored | Secret scan |

## 2. Controls verified

**Authentication.** Staff routes: existing JWT bearer + live session check + `orgContext` (non-members → 404).
Portal: invite link (7 days, one active per request) → 6-digit code to the address on file (10 min,
5 attempts committed durably, max 5 codes / 15 min) → 30-minute bearer session in memory. Revoking access
ends sessions immediately. Tokens are 256-bit, stored only as SHA-256. Tested: wrong code, lockout,
single-use challenge, forged org prefix (401), revoke (401).

**Authorization / RBAC.** Every service function checks its permission against the live, DB-resolved set.
Stage-specific approval permissions; separation of duties excludes requester, preparer, reviewer and (for
exports) uploader; assignee-only status updates. Tested: viewer 403s, requester and reviewer SoD 403s.

**Tenant isolation.** All DSR tables ENABLE+FORCE RLS; every transaction sets `app.current_org_id`
transaction-locally; services filter by organization as well. The only cross-tenant path is the
`SECURITY DEFINER` sweep function that returns organization ids only. Tested: outsider gets 404 via both
their own and the victim's organization paths; app role sees zero rows without context.

**Evidence and exports.** Type allow-list + extension match + magic-byte sniffing + filename
sanitisation + 25 MB limit; multer runs only after auth and permission; multipart accepted only on that
route. AES-256-GCM at rest, symlink-safe private directory, SHA-256 integrity check on every read,
download headers `attachment` / `nosniff` / sandbox CSP. Release requires two approvals (final response,
export release for that file), TTL and atomic download cap.

**Data minimisation.** Audit metadata redacts emails and free text; CSV export has no subject names/emails
and neutralises formula injection; portal view excludes internal notes and staff identities; the subject
email never contains the export token.

**Rate limiting.** Redis fixed windows on every public endpoint, keyed by truncated IP. If Redis is
unavailable the limiter throws and the request fails closed (500), never open.

**Web.** Portal uses `credentials: "omit"`, no cookies, no web storage; invite token is read from the URL
fragment (never sent to servers) and removed from the address bar. Verified in Chromium.

## 3. Residual risks and decisions (not fixed; require your decision or infrastructure)

1. **Default role grants.** `org_admin` holds every DSR permission, including `dsr:approve_erasure` and
   `dsr:approve_export`. Existing organizations got DSR permissions only on `org_admin` (migrations
   202611050003/202611060001); organizations created after those use `DEFAULT_ROLE_PERMISSIONS`, where
   `privacy_officer`/`dpo` also get `dsr:manage`/`dsr:resolve` but no role except `org_admin` can approve.
   With SoD on, an organization needs at least two or three distinct people with the right permissions.
   Recommendation: create a dedicated approver role per organization via the existing Roles UI.
2. **Evidence storage is single-node local disk.** Not suitable for multi-instance deployments without a
   shared encrypted volume. An S3/KMS `EvidenceStorage` implementation is not included.
3. **No malware scanning.** Content sniffing prevents type confusion but does not detect malicious PDFs/ZIPs.
   Integrate a scanner (e.g. ClamAV) before accepting files from untrusted staff.
4. **No retention/purge job** for soft-deleted evidence, expired portal tokens or closed requests.
5. **Portal factor strength.** Link and code both prove mailbox control (same factor, twice). A compromised
   mailbox grants portal access to that request. Identity verification for fulfilment remains staff-reviewed.
6. **Key management.** `DSR_EVIDENCE_KEY` is a single static key from the environment; there is no rotation
   or envelope encryption. Losing it makes evidence unreadable.
7. **Staff-written message bodies** are emailed to the subject as written; staff must not include third-party
   data. Bodies are not logged.
8. **Dependency advisory.** One moderate advisory (`minimatch`, GHSA-g3hv-75wg-m249) reachable only through
   ESLint tooling, not shipped at runtime.
9. **CI credentials.** `.github/workflows/ci.yml` contains passwords for disposable CI service containers
   (pre-existing). They are not production secrets but should be CI secrets by policy.
10. **Audit-chain throughput.** Appends are serialised per organization (advisory lock); very high-volume
    tenants may see contention.
