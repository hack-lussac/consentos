#!/usr/bin/env bash
# ANTIMORA: restore a backup made by scripts/backup.sh into an EMPTY database.
#
#   TARGET_DATABASE_URL=postgres://owner:pw@host:5432/newdb bash scripts/restore.sh backups/antimora-20261215-101500.dump
#
# - The target must be an empty database that already has the two ANTIMORA roles (consentos_owner and consentos_app;
#   deploy/render/prepare-database.mjs creates them). Use a NEW database, then point DATABASE_URL at it once it checks out.
# - It refuses to write into a database that already holds ANTIMORA tables, and into the live database named in .env.
# - After restoring it counts the main tables so you can see the data is there.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
die() { printf '\033[1;31m[x]\033[0m %s\n' "$*" >&2; exit 1; }
FILE="${1:-}"; [ -n "$FILE" ] && [ -f "$FILE" ] || die "Usage: TARGET_DATABASE_URL=... bash scripts/restore.sh <backup.dump>"
command -v pg_restore >/dev/null && command -v psql >/dev/null || die "Install the PostgreSQL client tools first (sudo apt install postgresql-client)."
TARGET="${TARGET_DATABASE_URL:-}"; [ -n "$TARGET" ] || die "Set TARGET_DATABASE_URL to the new, empty database."
if [ -f "$FILE.sha256" ]; then (cd "$(dirname "$FILE")" && sha256sum -c --quiet "$(basename "$FILE").sha256") || die "The backup file doesn't match its checksum; it may be damaged."; fi
LIVE=""; if [ -f "$ROOT/.env" ]; then LIVE="$(grep -m1 '^DATABASE_MIGRATION_URL=' "$ROOT/.env" | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true)"; fi
[ -z "$LIVE" ] || [ "$LIVE" != "$TARGET" ] || die "That is the live database from .env. Restore into a new database instead."
EXIST="$(psql "$TARGET" -Atc "select count(*) from information_schema.tables where table_schema='public' and table_name='organizations'" 2>/dev/null || echo err)"
[ "$EXIST" != err ] || die "Couldn't connect to the target database."
[ "$EXIST" = 0 ] || die "The target already has ANTIMORA tables. Use a new, empty database."
for r in consentos_owner consentos_app; do
  [ "$(psql "$TARGET" -Atc "select count(*) from pg_roles where rolname='$r'")" = 1 ] || die "Role $r is missing on that server. Create the roles first (deploy/render/prepare-database.mjs)."
done
printf 'Restoring ... '
if ! pg_restore --no-password --exit-on-error --dbname="$TARGET" "$FILE" 2> /tmp/antimora-restore.err; then
  sed -E 's#(postgres(ql)?://)[^@ ]+@#\1***@#g' /tmp/antimora-restore.err >&2; rm -f /tmp/antimora-restore.err; die "The restore stopped with an error (details above)."
fi
rm -f /tmp/antimora-restore.err
echo done
for t in organizations users websites consent_records privacy_requests vendors; do
  n="$(psql "$TARGET" -Atc "select count(*) from $t" 2>/dev/null || echo '?')"
  was="$(grep "^$t " "$FILE.counts" 2>/dev/null | cut -d' ' -f2 || true)"
  note=""; if [ -n "$was" ]; then if [ "$was" = "$n" ]; then note="(same as when backed up)"; else note="(was $was at backup; a small gap is normal if the system was busy)"; fi; fi
  printf '  %-20s %s %s\n' "$t" "$n" "$note"
done
echo "Next: point DATABASE_URL and DATABASE_MIGRATION_URL at the restored database and restart the API."
