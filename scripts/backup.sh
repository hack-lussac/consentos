#!/usr/bin/env bash
# ANTIMORA: back up the database to one file you can restore later.
#
#   bash scripts/backup.sh              backup using DATABASE_MIGRATION_URL from .env (or the environment)
#   BACKUP_KEEP=30 bash scripts/backup.sh     keep the newest 30 backups (default 14)
#   BACKUP_DIR=/safe/place bash scripts/backup.sh
#
# The file holds personal data. Keep it somewhere private (an encrypted disk or private bucket); it is never committed to git.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="${BACKUP_DIR:-$ROOT/backups}"
KEEP="${BACKUP_KEEP:-14}"
die() { printf '\033[1;31m[x]\033[0m %s\n' "$*" >&2; exit 1; }
command -v pg_dump >/dev/null || die "pg_dump is not installed (Debian/Kali: sudo apt install postgresql-client)."
URL="${DATABASE_MIGRATION_URL:-}"
if [ -z "$URL" ] && [ -f "$ROOT/.env" ]; then URL="$(grep -m1 '^DATABASE_MIGRATION_URL=' "$ROOT/.env" | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true)"; fi
[ -n "$URL" ] || die "No database address: set DATABASE_MIGRATION_URL in .env or the environment."
# Row-level security applies to the owner too, so make sure the backup role can read every table (adds read-only policies; safe to repeat).
if command -v psql >/dev/null; then
  psql "$URL" -Atq -c "select public.antimora_ensure_backup_policies()" >/dev/null 2>&1 || die "The database isn't ready for backups. Run the update first: cd apps/api && pnpm run db:migrate:env (migration 202612290001_backup_read)."
fi
mkdir -p "$DIR"; chmod 700 "$DIR"
[ -f "$DIR/.gitignore" ] || printf '*\n' > "$DIR/.gitignore"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
OUT="$DIR/antimora-$STAMP.dump"
printf 'Backing up ... '
if ! pg_dump --format=custom --compress=6 --enable-row-security --no-password --dbname="$URL" --file="$OUT.part" 2> "$OUT.err"; then
  sed -E 's#(postgres(ql)?://)[^@ ]+@#\1***@#g' "$OUT.err" >&2; rm -f "$OUT.part" "$OUT.err"; die "The backup failed (details above)."
fi
rm -f "$OUT.err"
mv "$OUT.part" "$OUT"; chmod 600 "$OUT"
# A backup you haven't opened is a guess: check that the file lists its tables.
TABLES="$(pg_restore --list "$OUT" | grep -c ' TABLE DATA ' || true)"
[ "$TABLES" -gt 0 ] || { rm -f "$OUT"; die "The backup file looks empty, so it was removed."; }
for t in organizations users websites consent_records privacy_requests vendors; do
  printf '%s %s\n' "$t" "$(psql "$URL" -Atq -c "select count(*) from $t" 2>/dev/null || echo '?')"
done > "$OUT.counts"
( cd "$DIR" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256" )
SIZE="$(du -h "$OUT" | cut -f1)"
echo "done"
echo "  file:   $OUT ($SIZE, $TABLES tables)"
echo "  check:  cd $DIR && sha256sum -c $(basename "$OUT").sha256"
# Keep only the newest KEEP backups.
ls -1t "$DIR"/antimora-*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do rm -f "$old" "$old.sha256" "$old.counts"; echo "  removed old backup $(basename "$old")"; done
exit 0
