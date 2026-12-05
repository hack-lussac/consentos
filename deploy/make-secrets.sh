#!/usr/bin/env bash
# Creates deploy-secrets.txt with the two values you paste into Render (and Vercel). It is kept out of git.
#   bash deploy/make-secrets.sh
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=deploy-secrets.txt
[ -e "$OUT" ] && { echo "$OUT already exists; it is reused (delete it first to make new values)."; exit 0; }
command -v openssl >/dev/null || { echo "openssl is needed: apt install openssl" >&2; exit 1; }
umask 077
{
  echo "# ConsentOS hosting secrets, made $(date -u +%Y-%m-%dT%H:%M:%SZ). Do not commit, paste in chat or share."
  echo "# Render (consentos-api > Environment) and Vercel (Settings > Environment Variables) both need ORIGIN_SECRET."
  echo "ORIGIN_SECRET=$(openssl rand -hex 32)"
  echo "# Render only:"
  echo "JWT_SIGNING_KEY=$(openssl genpkey -algorithm ed25519 | base64 -w0)"
} > "$OUT"
echo "wrote $OUT (only you can read it). Open it with: cat $OUT"
