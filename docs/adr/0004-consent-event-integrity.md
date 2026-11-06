# ADR-0004: Append-only consent events with hash chains and external checkpoints

**Status:** Proposed (implemented and verified in Phase 2) · **Date:** 2026-11-03

## Decision
- `consent_events`: INSERT/SELECT grants only for the app role; trigger rejects UPDATE/DELETE; monthly partitions.
- Hash chain per `(organization_id, website_id)`; sequence assigned under a row lock on `consent_chain_heads`. Canonical JSON (RFC 8785 JCS) for hashing.
- Hourly checkpoints of chain heads to S3 with Object Lock (compliance mode) so DB-level rewrites are detectable.
- `consent_records` projection updated in the same transaction; outbox row emitted for delivery.

## Open questions
- Per-website chain serialises writes per website; measure throughput in Phase 2 and shard chains (`chain_shard = hash(subject) mod N`) if needed.
- Retention vs. immutability: events past retention are dropped by partition, and the checkpoint records the dropped range so verification remains meaningful.
