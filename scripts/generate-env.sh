#!/usr/bin/env bash
# Creates .env with freshly generated secrets for a development/staging host.
# Refuses to overwrite an existing file. Never commit the result (.env is gitignored).
# Overridable: DB_HOST DB_PORT DB_NAME REDIS_URL WEB_ORIGIN PUBLIC_WEB_URL API_PORT
set -euo pipefail
OUT="${1:-.env}"
if [ -e "$OUT" ]; then echo "error: $OUT already exists; refusing to overwrite" >&2; exit 1; fi
command -v openssl >/dev/null || { echo "error: openssl is required" >&2; exit 1; }

rand() { openssl rand -base64 48 | tr -d '/+=\n' | cut -c1-32; }   # URL-safe DB passwords
DB_HOST="${DB_HOST:-localhost}"; DB_PORT="${DB_PORT:-5432}"; DB_NAME="${DB_NAME:-consentos}"
OWNER_PW="$(rand)"; APP_PW="$(rand)"; READER_PW="$(rand)"

umask 077   # secrets file readable by the owner only
cat > "$OUT" <<ENV
# Generated $(date -u +%Y-%m-%dT%H:%M:%SZ) by scripts/generate-env.sh. Development/staging only.
NODE_ENV=development
API_PORT=${API_PORT:-4000}
LOG_LEVEL=info
WEB_ORIGIN=${WEB_ORIGIN:-http://localhost:5173}
PUBLIC_WEB_URL=${PUBLIC_WEB_URL:-http://localhost:5173}
TRUST_PROXY_HOPS=0

DB_HOST=${DB_HOST}
DB_PORT=${DB_PORT}
DB_NAME=${DB_NAME}
DB_OWNER_PASSWORD=${OWNER_PW}
DB_APP_PASSWORD=${APP_PW}
DB_READER_PASSWORD=${READER_PW}
DATABASE_MIGRATION_URL=postgresql://consentos_owner:${OWNER_PW}@${DB_HOST}:${DB_PORT}/${DB_NAME}
DATABASE_URL=postgresql://consentos_app:${APP_PW}@${DB_HOST}:${DB_PORT}/${DB_NAME}
DATABASE_PLATFORM_READER_URL=postgresql://consentos_platform_reader:${READER_PW}@${DB_HOST}:${DB_PORT}/${DB_NAME}
REDIS_URL=${REDIS_URL:-redis://localhost:6379}

JWT_SIGNING_KEY=$(openssl genpkey -algorithm ed25519 2>/dev/null | base64 | tr -d '\n')
JWT_KEY_ID=k1
PASSWORD_PEPPER=$(openssl rand -base64 32)
MFA_ENCRYPTION_KEY=$(openssl rand -base64 32)
# console: verification/reset links are printed to the API's stderr (no real email yet).
EMAIL_TRANSPORT=console
ENV
echo "wrote $OUT (mode 600). Next: scripts/setup-db.sh"
