# ADR-0003: Short-lived JWT access tokens + rotating opaque refresh tokens

**Status:** Accepted · **Date:** 2026-11-03

## Decision
- Access: signed JWT (asymmetric, `kid` header), 15 min, claims `sub`, `sid`, `jti` only. No roles/org in token; permissions resolved server-side per request (Redis cache ≤60 s, invalidated on change).
- Refresh: 256-bit opaque token, SHA-256 hashed at rest, `family_id`, rotated on every use, default lifetime 7 days (configurable), absolute session cap 30 days.
- Reuse of a rotated token ⇒ revoke family + session, `security_events` row, user notification.
- A small grace window (≤10 s) returns the *same* successor token for concurrent duplicate refreshes from the same session, to avoid false-positive reuse detection from parallel browser tabs.
- Browser: access token in memory; refresh in `__Host-cos_rt` cookie (HttpOnly, Secure, SameSite=Strict); refresh/logout require `X-CSRF-Intent: 1` header + Origin allow-list.

## Consequences
+ Revocation of org access is effectively immediate; stolen refresh tokens are detectable.
− Each request does a permission lookup (cached).
