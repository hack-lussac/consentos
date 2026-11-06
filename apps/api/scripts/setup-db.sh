#!/usr/bin/env bash
# Creates the ConsentOS database and its three roles using the passwords in .env. Idempotent:
# re-running re-syncs role passwords to .env. Needs PostgreSQL superuser access, via either
#   PGSUPERUSER_URL=postgresql://postgres:...@host:port/postgres   (managed/remote servers), or
#   local OS user "postgres" (sudo/runuser), the default on Debian/Ubuntu.
set -euo pipefail
ENV_FILE="${1:-.env}"
[ -f "$ENV_FILE" ] || { echo "error: $ENV_FILE not found (run scripts/generate-env.sh)" >&2; exit 1; }
get() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2-; }
DB_HOST="$(get DB_HOST)"; DB_PORT="$(get DB_PORT)"; DB_NAME="$(get DB_NAME)"
OWNER_PW="$(get DB_OWNER_PASSWORD)"; APP_PW="$(get DB_APP_PASSWORD)"; READER_PW="$(get DB_READER_PASSWORD)"
[ "$DB_NAME" = "consentos" ] || { echo "error: roles.sql.in currently assumes DB_NAME=consentos" >&2; exit 1; }
HERE="$(cd "$(dirname "$0")/.." && pwd)"

psql_super() {
  if [ -n "${PGSUPERUSER_URL:-}" ]; then psql "$PGSUPERUSER_URL" "$@"
  elif [ "$(id -un)" = "postgres" ]; then psql -h "$DB_HOST" -p "$DB_PORT" "$@"
  elif command -v sudo >/dev/null && sudo -n true 2>/dev/null; then sudo -u postgres psql -p "$DB_PORT" "$@"
  elif [ "$(id -u)" = "0" ]; then runuser -u postgres -- psql -p "$DB_PORT" "$@"
  else echo "error: need PGSUPERUSER_URL, or sudo/root to run psql as the postgres OS user" >&2; exit 1; fi
}
# Run SQL from stdin against a database (files are passed via stdin so the postgres OS user needs no access to the repo).
sql() { local db="$1"; shift; if [ -n "${PGSUPERUSER_URL:-}" ]; then psql "${PGSUPERUSER_URL%/*}/$db" -v ON_ERROR_STOP=1 -q "$@"; else psql_super -d "$db" -v ON_ERROR_STOP=1 -q "$@"; fi; }

exists="$(psql_super -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'")"
[ "$exists" = "1" ] || { echo "creating database ${DB_NAME}"; sql postgres -c "CREATE DATABASE ${DB_NAME}"; }

sql "$DB_NAME" -v owner_password="$OWNER_PW" -v app_password="$APP_PW" -v platform_reader_password="$READER_PW" \
  < "$HERE/infrastructure/docker/postgres-init/roles.sql.in"
# Keep passwords in sync with .env on re-runs.
sql "$DB_NAME" -v owner_password="$OWNER_PW" -v app_password="$APP_PW" -v platform_reader_password="$READER_PW" <<'SQL'
SELECT format('ALTER ROLE consentos_owner PASSWORD %L', :'owner_password') \gexec
SELECT format('ALTER ROLE consentos_app PASSWORD %L', :'app_password') \gexec
SELECT format('ALTER ROLE consentos_platform_reader PASSWORD %L', :'platform_reader_password') \gexec
SQL
echo "database ${DB_NAME} and roles ready. Next: pnpm --filter @consentos/api db:migrate:env"
