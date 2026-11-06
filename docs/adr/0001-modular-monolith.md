# ADR-0001: Modular monolith with runtime roles

**Status:** Accepted · **Date:** 2026-11-03

## Context
ConsentOS has ~14 domain modules, a small initial team, and strong transactional coupling between consent events, projections, audit logs and outbox messages. Microservices now would add distributed transactions, network failure modes and deployment overhead before product–market fit.

## Decision
One TypeScript API codebase, strict module boundaries (public `index.ts` only, lint-enforced), cross-module side effects via a transactional outbox. Deployed as separate ECS services by *role* (`api`, `ingest`, `worker`) plus a separately built `scanner` image.

## Consequences
+ Single transaction for event + projection + audit + outbox; simple local dev.
+ Ingest can scale independently of the admin API.
− Boundaries depend on discipline + lint; a shared DB makes accidental coupling possible. Mitigated by per-module Prisma access rules reviewed in CI.
