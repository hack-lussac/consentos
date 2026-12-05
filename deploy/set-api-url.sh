#!/usr/bin/env bash
# Writes vercel.json so the web app on Vercel forwards /api and /public to your Render service.
#   bash deploy/set-api-url.sh https://consentos-api.onrender.com
set -euo pipefail
cd "$(dirname "$0")/.."
URL="${1:-}"
[[ "$URL" =~ ^https://[a-z0-9.-]+$ ]] || { echo "usage: bash deploy/set-api-url.sh https://your-service.onrender.com   (https, no path, no trailing slash)" >&2; exit 1; }
sed "s#__API_URL__#${URL}#" deploy/vercel/vercel.template.json > vercel.json
python3 -c "import json; json.load(open('vercel.json'))"
echo "vercel.json now sends /api/* and /public/* to ${URL}"
echo "Next: git add vercel.json && git commit -m 'Point Vercel at Render' && git push"
