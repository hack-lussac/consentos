# ADR-0005: Data residency via regional cells

**Status:** Proposed (enforced in Phase 8) · **Date:** 2026-11-03

## Decision
A full independent stack per region (India `ap-south-1`, EU `eu-central-1`, US `us-east-1`). Organization `data_region` is set at creation, immutable via API. A minimal global directory stores only routing data (org → region, login email → home region). Regional SDK/ingest endpoints. Cross-region replication disabled by SCP; KMS keys region-bound.

## Consequences
+ Real, infrastructure-enforced residency.
− A user who belongs to orgs in two regions has one account per region in v1 (linked by the directory for login convenience). Revisit with a federated identity design if customers need it.
− 3× baseline infra cost in production; dev/staging run a single region.
