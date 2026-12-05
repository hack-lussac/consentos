#!/usr/bin/env bash
# Creates .env.production with FRESH secrets for a production ConsentOS. Never reuse development secrets.
#   bash scripts/generate-prod-env.sh app.yourdomain.com [no-reply@yourdomain.com]
# Fill in the remaining <...> values (database host, Redis, Resend key), then check it:
#   node scripts/go-live-check.mjs --env .env.production
set -euo pipefail
DOMAIN="${1:-}"; FROM="${2:-no-reply@${DOMAIN#*.}}"
[[ "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "usage: $0 app.yourdomain.com [no-reply@yourdomain.com]" >&2; exit 1; }
OUT=".env.production"
[ -e "$OUT" ] && { echo "error: $OUT already exists; refusing to overwrite" >&2; exit 1; }
command -v openssl >/dev/null || { echo "error: openssl is required" >&2; exit 1; }
umask 077
cat > "$OUT" <<ENV
# Generated $(date -u +%Y-%m-%dT%H:%M:%SZ) by scripts/generate-prod-env.sh. PRODUCTION. Keep out of git and chat.
NODE_ENV=production
API_PORT=4000
LOG_LEVEL=info
WEB_ORIGIN=https://${DOMAIN}
PUBLIC_WEB_URL=https://${DOMAIN}
# 1 when an HTTPS reverse proxy / load balancer sits in front of the API.
TRUST_PROXY_HOPS=1

DATABASE_URL=postgresql://consentos_app:$(openssl rand -hex 24)@<db-host>:5432/consentos?sslmode=require
DATABASE_MIGRATION_URL=postgresql://consentos_owner:$(openssl rand -hex 24)@<db-host>:5432/consentos?sslmode=require
DATABASE_PLATFORM_READER_URL=postgresql://consentos_platform_reader:$(openssl rand -hex 24)@<db-host>:5432/consentos?sslmode=require
REDIS_URL=rediss://:<redis-password>@<redis-host>:6380

JWT_SIGNING_KEY=$(openssl genpkey -algorithm ed25519 | base64 -w0)
JWT_KEY_ID=prod-$(date -u +%Y-%m)
PASSWORD_PEPPER=$(openssl rand -base64 32)
MFA_ENCRYPTION_KEY=$(openssl rand -base64 32)
MFA_ISSUER=ConsentOS
SUBJECT_REF_KEY=$(openssl rand -base64 32)
DSR_EVIDENCE_DIR=/var/lib/consentos/dsr-evidence
DSR_EVIDENCE_KEY=$(openssl rand -base64 32)
CONSENTOS_INTEGRATION_ENCRYPTION_KEY=$(openssl rand -base64 32)

# Resend: verify ${DOMAIN#*.} (SPF + DKIM) in the Resend dashboard first.
EMAIL_TRANSPORT=resend
RESEND_API_KEY=<re_...>
EMAIL_FROM=${FROM}
ENV
echo "wrote $OUT (mode 600) with fresh secrets. Fill in the <...> values, then: node scripts/go-live-check.mjs --env $OUT"
echo "Back this file up somewhere safe (a password manager or secret store): losing it locks you out of encrypted data."
