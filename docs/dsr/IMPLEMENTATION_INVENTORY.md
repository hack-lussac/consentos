# DSR Implementation Inventory and Remaining Gaps

Legend: **Done** = implemented, integrated and covered by an executed test. **Partial** = works with a
stated limitation. **Not done** = absent.

| Area | Capability | Status | Evidence / note |
|---|---|---|---|
| Intake | Register of DSR-type privacy requests (search, type filter, paging) | Done | `GET /dsr-requests`; UI Requests view |
| Identity | Workflow blocked until latest verification is VERIFIED and unexpired | Done | e2e 409 → verify → 201 |
| Identity | Staff verification review (existing feature) | Done (fixed S2) | previously always 500 |
| Workflow | Stage machine with server-side gates, optimistic versioning | Done | domain + integration tests |
| Workflow | Close with reason; pause clock while awaiting subject | Done | domain tests |
| Tasks | Create / assign / status; assignee may update own status | Done | e2e + browser e2e |
| Discovery | Per-system search records; task completion requires a record | Done | integration test |
| Fulfillment | Per-type checklist, protected items, submit, independent review | Done | integration test (SoD) |
| Fulfillment | Per-system and whole-request exceptions | Done | UI + API |
| Fulfillment | Erasure: approval-gated deletion attestation with DELETION evidence | Done (attestation only) | ConsentOS does not delete in external systems |
| Approvals | 5 stages, stage permissions, SoD, assigned approver, cancel, races guarded | Done | integration test |
| SLA | Policies per type/jurisdiction, calendar/business days, holidays | Done | domain tests; UI policy admin |
| SLA | Extensions via approval, subject notice | Done | API + UI |
| SLA | Reminders, escalations L1–L3, concurrent-safe worker | Done | concurrent sweep test |
| Notifications | Staff email (assignment, approval, decision, reply, reminder, escalation) | Done | captured in tests |
| Communication | Internal notes, reviewer notes (restricted), subject messages, delivery status, resend | Done | integration + browser |
| Portal | Invite → emailed code → session; view status, messages, reply, download, sign out | Done | integration + browser e2e |
| Evidence | Upload (validated, encrypted), list, download (audited, integrity), soft delete | Done | integration test |
| Export | Two-approval release, TTL + count cap, portal download, one-time token | Done | integration test |
| Reports | Summary (SLA compliance, throughput, by type/stage/SLA, extensions, escalations) | Done | integration test |
| Reports | CSV export without subject PII, audited | Done | integration + browser |
| Audit | Append-only hash chain, verification endpoint, UI | Done | integration test |
| Security | Grants, RLS coverage tests, log redaction, rate limits | Done | see SECURITY_REVIEW.md |
| Docs | OpenAPI for all 52 DSR operations | Done | contract test |
| Storage | S3/KMS evidence backend | **Not done** | local encrypted disk only |
| Storage | Malware scanning | **Not done** | |
| Retention | Purge jobs (evidence, tokens, closed requests) | **Not done** | |
| Connectors | Automated discovery/deletion in external systems | **Not done** | records are manual by design |
| Intake | Public self-service request submission form for subjects | **Not done** | requests are created by staff in Privacy Operations |
| RBAC | Dedicated approver/DPO role defaults | **Partial** | `org_admin` only by default (see residual risk 1) |
| i18n | Portal and emails in languages other than English | **Not done** | |

## Pre-existing issues outside DSR (documented, not changed)

- Phase 5 compliance tables: `schema.prisma` does not model several FKs/ON DELETE rules (schema-drift test
  fails only for these).
- Browser e2e: "admin enables two-step sign-in, then signing in requires a code" and "admin sets up a website
  and purposes" fail identically on the untouched baseline (MFA step heading; consent page lacks the Websites
  UI the spec expects).
- Web bundle exceeds 500 kB (Vite warning).
- Root `README.md` is an onboarding patch note rather than a project README.

## Repository hygiene performed

The uploaded archive (7,240 files) contained nested historical copies of the project, applied patch folders,
backups and `*.bak*` files. The deliverable contains only the canonical tree (verified as a superset of every
nested copy). Excluded: `ConsentOS_Full_Source_Code/` (nested), `consentos/`, `apps/api/{apps,consentos,consentos-v010,packages}/`,
`backups/`, `ConsentOS_*_Patch/` (all already applied), `*.bak*`, generated Prisma client, build outputs.
These remain in your original upload if needed.
