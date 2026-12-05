#!/usr/bin/env bash
# ConsentOS: check that everything works, with one command. LOCAL USE.
#
#   bash scripts/verify-all.sh
#
# What it does, in order:
#   1. starts the Postgres and Redis containers
#   2. builds SDK, React SDK, API and web app, and applies migrations
#   3. restarts ConsentOS (run.sh) and waits for the health check
#   4. checks API, web app and the 5 background workers
#   5. signs in as the demo admin (from demo-credentials-*.txt) and checks sessions
#   6. starts the Acme demo shop (start-demo.sh), runs a browser cookie scan, auto-classify,
#      public cookie list, scan schedule and alerts
#   7. opens the shop in headless Chromium: banner, blocking, Accept all, withdraw, cookie policy
#   8. checks consent records, webhook delivery and the shop's webhook inbox
#  8a. site audit of the demo shop: crawl, then Reject all / GPC / Accept all tests
#  8c. banner settings: India opt-out refused, draft vs published, snippet delivery
#  8d. banner analytics: anonymous counters, breakdowns, A/B test results
#  8e. cookie database, vendor directory, gzip snippet, policy versions, review before changes
#  8b. breaches: a self-test incident from report to close (deadlines, four-eyes, notices, evidence)
#   9. privacy requests and the reminder worker, compliance posture, audit and consent chains
#  10. leak test (cookie set before consent must be flagged), then puts the shop back to normal
#  11. lockout test (wrong passwords refused, real owner from this machine still gets in)
#  12. go-live check (11 blockers is normal on a local machine)
# A report is saved to logs/verify-<date>.txt. Exit code 0 = no failures.
#
# Options (put in front of the command, e.g. SKIP_BUILD=1 bash scripts/verify-all.sh):
#   SKIP_BUILD=1    don't rebuild or migrate (faster when nothing changed)
#   NO_RESTART=1    don't restart ConsentOS; test what is running now
#   SKIP_DEMO=1     skip everything that needs the demo shop and tunnel (steps 6 to 8 and 10)
#   SKIP_LEAK=1     skip the leak test (saves about a minute)
#   SKIP_LOCKOUT=1  skip the lockout test
#   SKIP_UI=1       skip opening every web app page in a browser
#   SKIP_AUDIT=1    skip the site audit (saves 2 to 5 minutes)
set -uo pipefail

CONSENTOS_DIR="${CONSENTOS_DIR:-/home/kali/Downloads/ConsentOS}"
DEMO_DIR="${DEMO_DIR:-/home/kali/Downloads/acme-demo-site}"
ROOT_URL="${API_URL:-http://localhost:4000}"
API="$ROOT_URL/api/v1"
WEB="${WEB_URL:-http://localhost:5173}"
SHOP="http://localhost:${PORT:-8080}"
PG="${PG_CONTAINER:-consentos-postgres-1}"
STOP_PATTERN='dist/server.js|vite preview|worker-main|dsr-sla-worker|cookie-scan-worker|privacy-reminder-main|breach-worker-main'

cd "$CONSENTOS_DIR" 2>/dev/null || { echo "ConsentOS folder not found: $CONSENTOS_DIR (set CONSENTOS_DIR=...)"; exit 1; }
mkdir -p logs
REPORT="logs/verify-$(date +%Y%m%d-%H%M%S).txt"
exec > >(tee >(sed -u 's/\x1b\[[0-9;]*m//g' > "$REPORT")) 2>&1

PASS=0; FAIL=0; WARN=0; SKIP=0; FAILED=()
G=$'\033[1;32m'; R=$'\033[1;31m'; Y=$'\033[1;33m'; B=$'\033[1;34m'; D=$'\033[2m'; N=$'\033[0m'
section() { printf '\n%s== %s ==%s\n' "$B" "$*" "$N"; }
pass() { PASS=$((PASS+1)); printf '  %sPASS%s  %s %s\n' "$G" "$N" "$1" "${2:+$D($2)$N}"; }
fail() { FAIL=$((FAIL+1)); FAILED+=("$1"); printf '  %sFAIL%s  %s %s\n' "$R" "$N" "$1" "${2:+— $2}"; }
warn() { WARN=$((WARN+1)); printf '  %sWARN%s  %s %s\n' "$Y" "$N" "$1" "${2:+— $2}"; }
skip() { SKIP=$((SKIP+1)); printf '  %sSKIP%s  %s %s\n' "$D" "$N" "$1" "${2:+($2)}"; }
check() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name"; fi; }

# pyj EXPR: read JSON on stdin as d, print EXPR (lists/dicts as JSON); prints ERR on bad JSON.
pyj() { python3 -c '
import json,sys
try: d=json.load(sys.stdin)
except Exception: print("ERR"); sys.exit()
try: r=eval(sys.argv[1])
except Exception: print("ERR"); sys.exit()
print(json.dumps(r) if isinstance(r,(dict,list)) else r)' "$1"; }

# call METHOD PATH [BODY]: sets $HTTP and $BODY. PATH starting with / is under /api/v1.
TOKEN=""
call() {
  local method="$1" url="$2" data="${3:-}" tmp; tmp="$(mktemp)"
  [[ "$url" == /* ]] && url="$API$url"
  local args=(-s -o "$tmp" -w '%{http_code}' --max-time "${MAXTIME:-30}" -X "$method" -H 'Content-Type: application/json')
  [ -n "$TOKEN" ] && args+=(-H "Authorization: Bearer $TOKEN")
  [ -n "$data" ] && args+=(-d "$data")
  HTTP="$(curl "${args[@]}" "$url" 2>/dev/null)"; HTTP="${HTTP:-000}"
  BODY="$(cat "$tmp")"; rm -f "$tmp"
}
ok() { [[ "$HTTP" =~ ^2 ]]; }
short() { printf '%s' "$BODY" | tr '\n' ' ' | cut -c1-160; }

for tool in docker pnpm node python3 curl; do
  command -v "$tool" >/dev/null || { echo "${R}Missing $tool${N}"; exit 1; }
done
echo "ConsentOS check started $(date '+%Y-%m-%d %H:%M')   folder: $CONSENTOS_DIR"

# ============================================================================ 1. containers
section "1. Database and Redis"
for c in "$PG" "${REDIS_CONTAINER:-consentos-redis-1}"; do
  docker inspect "$c" >/dev/null 2>&1 && [ "$(docker inspect -f '{{.State.Running}}' "$c")" != true ] && docker start "$c" >/dev/null 2>&1
done
for _ in $(seq 1 30); do docker exec "$PG" pg_isready -q 2>/dev/null && break; sleep 1; done
check "Postgres container ready ($PG)" docker exec "$PG" pg_isready -q
# Redis: whatever answers on 6379 (a container or a Redis installed on Kali) is what the API uses.
REDIS_REPLY="$(timeout 3 bash -c 'exec 3<>/dev/tcp/127.0.0.1/6379; printf "PING\r\n" >&3; read -r -t 2 line <&3; echo "$line"' 2>/dev/null | tr -d '\r\n')"
case "$REDIS_REPLY" in
  +PONG*|-NOAUTH*) pass "Redis answers on 6379" "$(docker ps --format '{{.Names}} {{.Ports}}' | grep 6379 | awk '{print $1}' | head -1 || true)";;
  *) fail "Redis answers on 6379" "no reply; is another program holding the port? (ss -ltnp | grep 6379)";;
esac

# ============================================================================ 2. build + migrate
section "2. Build and migrate"
if [ "${SKIP_BUILD:-}" = 1 ]; then skip "Build and migrate" "SKIP_BUILD=1"
else
  for pkg in sdk react api web; do
    if pnpm --filter "@consentos/$pkg" build > "logs/verify-build-$pkg.log" 2>&1; then pass "Build @consentos/$pkg"
    else fail "Build @consentos/$pkg" "see logs/verify-build-$pkg.log"; tail -n 8 "logs/verify-build-$pkg.log" | sed 's/^/        /'; fi
  done
  if pnpm --filter @consentos/api db:migrate:env > logs/verify-migrate.log 2>&1; then pass "Database migrations"
  else fail "Database migrations" "see logs/verify-migrate.log"; tail -n 8 logs/verify-migrate.log | sed 's/^/        /'; fi
fi

# ============================================================================ 3. restart
section "3. Start ConsentOS"
if [ "${NO_RESTART:-}" = 1 ]; then skip "Restart" "NO_RESTART=1"
else
  pkill -f "$STOP_PATTERN" 2>/dev/null; sleep 2
  # Own session: the services keep running whatever happens to this terminal or sudo session.
  setsid bash run.sh >/dev/null 2>&1 < /dev/null
  echo "  ${D}waiting for the API...${N}"
fi
READY=no
for _ in $(seq 1 60); do curl -sf --max-time 3 "$ROOT_URL/health/ready" | grep -q '"status":"ok"' && { READY=yes; break; }; sleep 1; done
if [ "$READY" = yes ]; then pass "API health is ok" "$ROOT_URL/health/ready"
else
  fail "API health is ok" "not ready after 60 s"; tail -n 15 logs/api.log 2>/dev/null | sed 's/^/        /'
  echo "${R}The API is not running, so the remaining checks can't run. Fix the error above first.${N}"; exit 1
fi

# ============================================================================ 4. services
section "4. Web app and workers"
for _ in $(seq 1 20); do curl -sf -o /dev/null --max-time 3 "$WEB" && break; sleep 1; done
check "Web app answers at $WEB" curl -sf -o /dev/null --max-time 5 "$WEB"
sleep 3
for spec in "Webhook worker|integrations/worker-main|webhooks" "DSR deadline worker|dsr-sla-worker|dsr-sla" \
            "Cookie scan worker|cookie-scan-worker|cookie-scans" "Privacy reminder worker|privacy-reminder-main|privacy-reminders" \
            "Breach deadline worker|breach-worker-main|breach"; do
  IFS='|' read -r name pat log <<<"$spec"
  if pgrep -f "$pat" >/dev/null; then pass "$name running"
  else fail "$name running" "see logs/$log.log"; tail -n 5 "logs/$log.log" 2>/dev/null | sed 's/^/        /'; fi
done

# ============================================================================ 5. sign in
section "5. Sign in"
CRED="$(ls -t demo-credentials-*.txt 2>/dev/null | head -1)"
if [ -z "$CRED" ]; then fail "Demo credentials file" "none found; run: node scripts/demo-data.mjs"; echo "Stopping: the rest needs a login."; exit 1; fi
LINE="$(grep '^Org admin (preparer)' "$CRED")"
EMAIL="$(awk '{print $(NF-1)}' <<<"$LINE")"; PASSWORD="$(awk '{print $NF}' <<<"$LINE")"
ORG="$(sed -n 's/^Organization ID: //p' "$CRED")"
echo "  ${D}account $EMAIL  org $ORG  ($CRED)${N}"
LOGIN_BODY="$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":sys.argv[2]}))' "$EMAIL" "$PASSWORD")"
call POST /auth/login "$LOGIN_BODY"
TOKEN="$(printf '%s' "$BODY" | pyj 'd.get("accessToken","")')"; [ "$TOKEN" = ERR ] && TOKEN=""
if [ -n "$TOKEN" ]; then pass "Login as demo admin"
else fail "Login as demo admin" "HTTP $HTTP $(short)"; echo "Stopping: the rest needs a login."; exit 1; fi
call GET /auth/sessions
if ok; then pass "Session list" "$(printf '%s' "$BODY" | pyj 'len(d["data"])') session(s)"; else fail "Session list" "HTTP $HTTP"; fi
O="/organizations/$ORG"

# ============================================================================ 5b. web app pages
section "5b. Web app pages (real browser)"
if [ "${SKIP_UI:-}" = 1 ]; then skip "Web app pages" "SKIP_UI=1"
elif [ ! -f scripts/verify-ui.mjs ]; then skip "Web app pages" "scripts/verify-ui.mjs not installed"
else
  ENVV="$(grep -E '^COOKIE_SCANNER_CHROMIUM_PATH=' .env 2>/dev/null | cut -d= -f2- | tr -d '"')"
  while IFS=$'\t' read -r st name detail; do
    case "$st" in PASS) pass "$name" "$detail";; FAIL) fail "$name" "$detail";; WARN) warn "$name" "$detail";; esac
  done < <(CONSENTOS_EMAIL="$EMAIL" CONSENTOS_PASSWORD="$PASSWORD" COOKIE_SCANNER_CHROMIUM_PATH="${COOKIE_SCANNER_CHROMIUM_PATH:-$ENVV}" \
           timeout 300 node scripts/verify-ui.mjs "$WEB" "$ORG" "$CONSENTOS_DIR" 2>&1)
  echo "  ${D}screenshots: $CONSENTOS_DIR/logs/ui/${N}"
fi

if ! curl -sf --max-time 5 "$ROOT_URL/health/ready" >/dev/null; then
  fail "API still running after the page check" "it stopped; last lines of logs/api.log:"
  tail -n 6 logs/api.log 2>/dev/null | cut -c1-200 | sed 's/^/        /'
  echo "  ${D}restarting it so the remaining checks can run...${N}"
  setsid bash run.sh >/dev/null 2>&1 < /dev/null
  for _ in $(seq 1 60); do curl -sf --max-time 3 "$ROOT_URL/health/ready" >/dev/null && break; sleep 1; done
fi

# ============================================================================ 6. demo shop + cookies
SITE_ID=""; KEY=""; TUNNEL=""
start_shop() {  # start_shop [LEAKY]
  ( cd "$DEMO_DIR" && LEAKY="${1:-}" ./start-demo.sh ) > logs/verify-demo.log 2>&1
  local rc=$?
  TUNNEL="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$DEMO_DIR/.run/tunnel.log" 2>/dev/null | head -1)"
  KEY="$(grep -o '/public/v1/c/[A-Za-z0-9_-]*\.js' logs/verify-demo.log 2>/dev/null | tail -1 | sed 's|.*/c/||; s|\.js$||')"
  return $rc
}
scan() {  # scan MODE -> sets SCAN_HTTP, SCAN_OUT, SCAN_T0
  SCAN_T0="$(date -u +%Y-%m-%dT%H:%M:%S)"
  local try
  for try in 1 2 3 4; do
    MAXTIME=240 call POST "$O/websites/$SITE_ID/cookie-scans" "{\"origin\":\"$TUNNEL\",\"mode\":\"$1\"}"
    # A brand-new tunnel address can take a little while to resolve; the API refuses it until then.
    [ "$HTTP" = 400 ] && printf '%s' "$BODY" | grep -q unsafe_scan_target && [ "$try" -lt 4 ] || break
    echo "  ${D}tunnel address not resolvable yet, retrying in 20 s ($try/3)...${N}"; sleep 20
  done
  SCAN_HTTP="$HTTP"; SCAN_OUT="$(short)"
}
# Cookies seen in the scan that just ran. Each run's tunnel address is a new cookie domain, so rows from
# earlier tunnels (and earlier leak tests) stay in the inventory; they are not judged here.
cookie_rows() {
  call GET "$O/websites/$SITE_ID/cookies"
  printf '%s' "$BODY" | python3 -c 'import json,sys
d=json.load(sys.stdin); d["data"]=[c for c in d.get("data",[]) if str(c.get("lastDetectedAt") or "")[:19]>=sys.argv[1]]
print(json.dumps(d))' "${SCAN_T0:-0}"
}

if [ "${SKIP_DEMO:-}" = 1 ]; then
  section "6-8. Demo shop, cookies, consent, webhooks"; skip "Demo shop checks" "SKIP_DEMO=1"
else
  section "6. Demo shop and cookie scanning"
  if [ ! -x "$DEMO_DIR/start-demo.sh" ]; then fail "Demo shop found" "$DEMO_DIR/start-demo.sh missing (set DEMO_DIR=...)"; SKIP_DEMO=1
  elif start_shop; then pass "Demo shop started" "$TUNNEL"
  else fail "Demo shop started" "see logs/verify-demo.log"; tail -n 6 logs/verify-demo.log | sed 's/^/        /'; SKIP_DEMO=1; fi
fi

if [ "${SKIP_DEMO:-}" != 1 ]; then
  call GET "$O/websites"
  SITE_ID="$(printf '%s' "$BODY" | pyj '[w["id"] for w in d.get("data",[]) if w["name"]=="Acme demo site" and w.get("status")=="active"][0]')"
  [ "$SITE_ID" = ERR ] && SITE_ID=""
  if [ -n "$SITE_ID" ]; then pass "Website registered" "Acme demo site"; else fail "Website registered" "HTTP $HTTP"; fi
  KEY="${KEY:-$(printf '%s' "$BODY" | python3 -c 'import json,sys
print([w["publicKey"] for w in json.load(sys.stdin)["data"] if w["id"]==sys.argv[1]][0])' "$SITE_ID" 2>/dev/null)}"

  section "6a. One-line snippet"
  SN="$(curl -s -D - -o /tmp/consentos-snippet.js --max-time 10 "$ROOT_URL/public/v1/c/$KEY.js")"
  if grep -q "^HTTP/[0-9.]* 200" <<<"$SN" && grep -qi "content-type: application/javascript" <<<"$SN" && grep -q "installAutoBlocker" /tmp/consentos-snippet.js; then
    pass "Snippet served by ConsentOS" "$(wc -c < /tmp/consentos-snippet.js) bytes, /public/v1/c/<key>.js"
  else fail "Snippet served by ConsentOS" "$(head -1 <<<"$SN") $(head -c 120 /tmp/consentos-snippet.js)"; fi
  grep -qi "cross-origin-resource-policy: cross-origin" <<<"$SN" && pass "Snippet loadable from other websites" "Cross-Origin-Resource-Policy: cross-origin" \
    || fail "Snippet loadable from other websites" "missing Cross-Origin-Resource-Policy: cross-origin"
  if node --check /tmp/consentos-snippet.js 2>/dev/null; then pass "Snippet is valid JavaScript"; else fail "Snippet is valid JavaScript" "$(node --check /tmp/consentos-snippet.js 2>&1 | head -3 | tr '\n' ' ')"; fi
  PAGE="$(curl -s --max-time 10 "$SHOP/")"
  if grep -q "/public/v1/c/$KEY.js" <<<"$PAGE" && ! grep -q "config.js\|/sdk/index.js" <<<"$PAGE"; then pass "Shop uses only the one-line snippet" "plus Google's and Meta's tags as pasted"
  else fail "Shop uses only the one-line snippet" "the page still loads config.js or the SDK directly"; fi
  call POST "$O/websites/quick-setup" "{\"url\":\"$SHOP\"}"
  if ok && [ "$(printf '%s' "$BODY" | pyj 'd["website"]["id"]')" = "$SITE_ID" ]; then
    pass "One-step setup reuses the website" "$(printf '%s' "$BODY" | pyj 'd["scans"]["note"][:70]')"
  else fail "One-step setup reuses the website" "HTTP $HTTP $(short)"; fi

  call GET "$O/cookie-scanner"
  if [ "$(printf '%s' "$BODY" | pyj 'd["browserScanner"]')" = True ]; then
    pass "Browser scanner available" "$(printf '%s' "$BODY" | pyj 'd["knownPatterns"]') known cookie patterns"; MODE=browser
  else warn "Browser scanner available" "Chromium missing, using HTTP scan (npx playwright-core install chromium in apps/api)"; MODE=http; fi

  scan "$MODE"
  if [[ "$SCAN_HTTP" =~ ^2 ]]; then pass "Cookie scan ($MODE)"; else fail "Cookie scan ($MODE)" "HTTP $SCAN_HTTP $SCAN_OUT"; fi

  call POST "$O/websites/$SITE_ID/cookies/auto-classify" '{}'
  if ok; then pass "Auto-classify" "$(printf '%s' "$BODY" | pyj '"classified %s, unclassified %s" % (d["classified"], d["remaining"])')"; else fail "Auto-classify" "HTTP $HTTP"; fi

  ROWS="$(cookie_rows)"
  FOUND="$(printf '%s' "$ROWS" | pyj '" ".join(sorted({c["name"] for c in d.get("data",[])}))')"
  for c in session_id _ga _ga_DEMO123 _fbp; do
    if [[ " $FOUND " == *" $c "* ]]; then pass "Scan found $c" "$(printf '%s' "$ROWS" | pyj "[c['category'] for c in d['data'] if c['name']=='$c'][0]")"
    elif [ "$MODE" = http ] && [ "$c" != session_id ]; then warn "Scan found $c" "HTTP scans can't see cookies set by scripts"
    else fail "Scan found $c" "found: ${FOUND:-nothing}"; fi
  done
  CATS="$(printf '%s' "$ROWS" | pyj '",".join(c["name"]+"="+c["category"] for c in d.get("data",[]) if c["name"] in ("_ga","_fbp"))')"
  if [[ "$CATS" == *"_ga=ANALYTICS"* && "$CATS" == *"_fbp=ADVERTISING"* ]]; then pass "Categories correct" "$CATS"
  elif [ "$MODE" = http ]; then skip "Categories correct" "needs browser scan"; else fail "Categories correct" "$CATS"; fi
  VIOL="$(printf '%s' "$ROWS" | pyj 'sum(1 for c in d.get("data",[]) if c.get("preConsentStatus")=="VIOLATION")')"
  if [ "$VIOL" = 0 ]; then pass "No cookies set before consent"; else fail "No cookies set before consent" "$VIOL violation(s); is the shop in LEAKY mode?"; fi

  PUB="$(curl -s --max-time 10 "$ROOT_URL/public/v1/w/$KEY/cookies" | pyj 'len(d["cookies"])')"
  if [[ "$PUB" =~ ^[1-9] ]]; then pass "Public cookie list" "$PUB cookies"; else fail "Public cookie list" "got: $PUB"; fi

  call GET "$O/websites/$SITE_ID/cookie-schedule"
  if ok; then
    S="$(printf '%s' "$BODY" | pyj '"not set up" if d["data"] is None else "%s, %s" % (d["data"]["frequency"], "on" if d["data"]["enabled"] else "off")')"
    pass "Scan schedule readable" "$S"
  else fail "Scan schedule readable" "HTTP $HTTP"; fi
  call GET "$O/cookie-alerts"
  if ok; then pass "Cookie alerts readable" "$(printf '%s' "$BODY" | pyj 'len(d["data"])') open"; else fail "Cookie alerts readable" "HTTP $HTTP"; fi
  if grep -qiE 'error|fail' logs/cookie-scans.log 2>/dev/null; then warn "Cookie scan worker log" "$(grep -iE 'error|fail' logs/cookie-scans.log | tail -1 | cut -c1-140)"
  else pass "Cookie scan worker log clean"; fi

  # ========================================================================== 7. browser
  section "7. Banner in a real browser"
  call GET "$O/consent-analytics?websiteId=$SITE_ID"
  EV_BEFORE="$(printf '%s' "$BODY" | pyj 'd["events"]["grant"]+d["events"]["withdraw"]')"
  T0="$(date -u +%Y-%m-%dT%H:%M:%S)"
  ENVV="$(grep -E '^COOKIE_SCANNER_CHROMIUM_PATH=' .env 2>/dev/null | cut -d= -f2- | tr -d '"')"
  while IFS=$'\t' read -r st name detail; do
    case "$st" in PASS) pass "$name" "$detail";; FAIL) fail "$name" "$detail";; WARN) warn "$name" "$detail";; esac
  done < <(COOKIE_SCANNER_CHROMIUM_PATH="${COOKIE_SCANNER_CHROMIUM_PATH:-$ENVV}" timeout 120 node scripts/verify-browser.mjs "$SHOP" "$CONSENTOS_DIR" 2>&1)

  # ========================================================================== 8. consent + webhooks
  section "8. Consent records and webhooks"
  call GET "$O/websites/install-status"
  ST="$(printf '%s' "$BODY" | python3 -c 'import json,sys
w=[w for w in json.load(sys.stdin)["data"] if w["id"]==sys.argv[1]][0]; print(w["state"], w["lastSeenOrigin"], "late:", w["lateTrackers"], "seen", w["minutesSinceSeen"], "min ago")' "$SITE_ID" 2>/dev/null)"
  if [[ "$ST" == INSTALLED* ]]; then pass "Install detected (snippet ping)" "$ST"; else fail "Install detected (snippet ping)" "${ST:-HTTP $HTTP $(short)}"; fi
  sleep 2
  call GET "$O/consent-analytics?websiteId=$SITE_ID"
  EV_AFTER="$(printf '%s' "$BODY" | pyj 'd["events"]["grant"]+d["events"]["withdraw"]')"
  if [[ "$EV_BEFORE" =~ ^[0-9]+$ && "$EV_AFTER" =~ ^[0-9]+$ && "$EV_AFTER" -gt "$EV_BEFORE" ]]; then
    pass "Consent choices recorded in ConsentOS" "grant+withdraw events $EV_BEFORE -> $EV_AFTER"
  else fail "Consent choices recorded in ConsentOS" "events before $EV_BEFORE, after $EV_AFTER"; fi
  call GET "$O/websites/$SITE_ID/consent-chain/verify"
  if ok && [ "$(printf '%s' "$BODY" | pyj 'd["valid"]')" = True ]; then pass "Consent record chain valid"
  else fail "Consent record chain valid" "HTTP $HTTP $(short)"; fi

  echo "  ${D}waiting up to 2 min for webhooks (a new tunnel address can take a minute to resolve)...${N}"
  GOT_TEST=""; GOT_CONSENT=""
  for _ in $(seq 1 60); do
    EVJ="$(curl -s --max-time 5 "$SHOP/api/webhook-events")"
    GOT_TEST="$(printf '%s' "$EVJ" | pyj 'sum(1 for e in d["events"] if e.get("type")=="consentos.test")')"
    GOT_CONSENT="$(printf '%s' "$EVJ" | python3 -c 'import json,sys
d=json.load(sys.stdin); print(sum(1 for e in d["events"] if str(e.get("type","")).startswith("consent.") and e.get("receivedAt","")[:19]>=sys.argv[1]))' "$T0" 2>/dev/null || echo 0)"
    [[ "$GOT_TEST" =~ ^[1-9] && "$GOT_CONSENT" =~ ^[1-9] ]] && break; sleep 2
  done
  if [[ "$GOT_TEST" =~ ^[1-9] ]]; then pass "Test webhook received by the shop"; else fail "Test webhook received by the shop" "nothing in $SHOP/webhooks.html"; fi
  if [[ "$GOT_CONSENT" =~ ^[1-9] ]]; then pass "Consent webhooks received and signature valid" "$GOT_CONSENT event(s)"; else fail "Consent webhooks received and signature valid" "none after 2 min; see the delivery errors below"; fi
  call GET "$O/integrations/webhooks"
  HOOK_ID="$(printf '%s' "$BODY" | pyj '[w["id"] for w in d["data"] if w["name"]=="Acme demo site webhook" and w["isActive"]][0]')"
  OTHER="$(printf '%s' "$BODY" | pyj '", ".join(w["url"] for w in d["data"] if w["isActive"] and w["name"]!="Acme demo site webhook")')"
  [ -n "$OTHER" ] && [ "$OTHER" != ERR ] && warn "Other active webhooks" "$OTHER (their failures don't affect the demo)"
  call GET "$O/integrations/deliveries?limit=100"
  if ok; then
    BODY="$(printf '%s' "$BODY" | python3 -c 'import json,sys
d=json.load(sys.stdin); d["data"]=[x for x in d["data"] if x["endpointId"]==sys.argv[1]]; print(json.dumps(d))' "$HOOK_ID")"
    read -r DELIV FAILD <<<"$(printf '%s' "$BODY" | pyj '"%d %d" % (sum(1 for x in d["data"] if x["status"]=="DELIVERED"), sum(1 for x in d["data"] if x["status"]=="FAILED"))')"
    if [[ "$DELIV" =~ ^[1-9] ]]; then pass "Delivery log shows DELIVERED" "demo webhook: $DELIV delivered, $FAILD failed"
    else
      fail "Delivery log shows DELIVERED" "none delivered to the demo webhook"
      printf '%s' "$BODY" | python3 -c 'import json,sys
for x in json.load(sys.stdin)["data"][:6]: print("        %-9s attempts=%s %-22s %s" % (x["status"], x["attempts"], x["eventType"], (x.get("lastError") or "")[:110]))'
      tail -n 5 logs/webhooks.log 2>/dev/null | cut -c1-160 | sed 's/^/        log: /'
    fi
  else fail "Delivery log readable" "HTTP $HTTP"; fi
fi

# ============================================================================ 8a. site audit
if [ "${SKIP_DEMO:-}" != 1 ] && [ "${SKIP_AUDIT:-}" != 1 ] && [ -n "$SITE_ID" ] && [ -n "$TUNNEL" ]; then
  section "8a. Site audit (crawl + Reject / GPC / Accept tests)"
  for try in 1 2 3 4; do
    call POST "$O/websites/$SITE_ID/cookie-audits" "{\"origin\":\"$TUNNEL\",\"maxPages\":5}"
    [ "$HTTP" = 400 ] && printf '%s' "$BODY" | grep -q unsafe_scan_target && [ "$try" -lt 4 ] || break
    echo "  ${D}tunnel address not resolvable yet, retrying in 20 s ($try/3)...${N}"; sleep 20
  done
  AUD="$(printf '%s' "$BODY" | pyj 'd.get("id","")')"
  if [ "$HTTP" = 202 ] && [ -n "$AUD" ] && [ "$AUD" != ERR ]; then
    pass "Site audit started"
    echo "  ${D}auditing up to 5 pages, four times each (2-5 minutes)...${N}"
    AST=RUNNING
    for _ in $(seq 1 80); do
      sleep 5; call GET "$O/cookie-audits/$AUD"
      AST="$(printf '%s' "$BODY" | pyj 'd.get("status","")')"; [ "$AST" = RUNNING ] || break
    done
    if [ "$AST" = COMPLETED ]; then
      ABODY="$BODY"
      pass "Site audit finished" "$(printf '%s' "$ABODY" | pyj '"%d pages, %d violations, %d to review" % (len(d["pages"]), d["violationCount"], d["warningCount"])')"
      for ph in "NO_ACTION|Nothing tracks before any choice" "REJECT|Nothing tracks after Reject all" "GPC|No advertising with the GPC signal"; do
        IFS='|' read -r code label <<<"$ph"
        V="$(printf '%s' "$ABODY" | pyj "[p for p in d['phases'] if p['phase']=='$code'][0]['verdict']")"
        case "$V" in
          PASS) pass "$label";;
          REVIEW)
            call GET "$O/cookie-audits/$AUD/findings?severity=WARNING&phase=$code"
            OTHER="$(printf '%s' "$BODY" | pyj 'sum(1 for f in d["data"] if f["rule"] != "downloaded_not_run")')"
            HELD="$(printf '%s' "$BODY" | pyj 'sum(1 for f in d["data"] if f["rule"] == "downloaded_not_run")')"
            if [ "$OTHER" = 0 ]; then pass "$label" "$HELD tag file(s) downloaded but blocked from running; Site audit shows the one-line fix"
            else warn "$label" "$OTHER item(s) to review; open Site audit in the app"; fi;;
          NO_BUTTON) fail "$label" "the scanner found no Reject button on the banner";;
          *) fail "$label" "verdict $V: $(printf '%s' "$ABODY" | pyj "[p for p in d['phases'] if p['phase']=='$code'][0]['violations']") violation(s); open Site audit in the app";;
        esac
      done
      VEND="$(printf '%s' "$ABODY" | pyj '",".join(sorted(v["vendor"] for v in d["vendors"]))')"
      [[ "$VEND" == *"Google Analytics"* && "$VEND" == *"Meta Pixel"* ]] && pass "Trackers found after Accept all" "$VEND" || fail "Trackers found after Accept all" "got: ${VEND:-none}"
      call GET "$O/cookie-audits/$AUD/findings?severity=VIOLATION"
      ok && pass "Audit findings readable" "$(printf '%s' "$BODY" | pyj 'len(d["data"])') violation(s)" || fail "Audit findings readable" "HTTP $HTTP"
      call GET "$O/cookie-audits/$AUD/export.csv"
      ok && pass "Audit CSV export" "$(printf '%s' "$BODY" | grep -c .) lines" || fail "Audit CSV export" "HTTP $HTTP"
    else fail "Site audit finished" "status $AST $(printf '%s' "$BODY" | pyj 'd.get("error") or ""')"; fi
  else fail "Site audit started" "HTTP $HTTP $(short)"; fi
fi

# ============================================================================ 9. DSR, posture, audit
# ============================================================================ 8c. banner settings
if [ -n "${SITE_ID:-}" ]; then
  section "8c. Banner: regions, languages, design"
  BN="$O/websites/$SITE_ID/banner"
  call GET "$BN"
  if ok; then
    pass "Banner settings readable" "$(printf '%s' "$BODY" | pyj '"live version %s" % d["version"]')"
    ORIG_DRAFT="$(printf '%s' "$BODY" | pyj 'd["draft"]')"; ORIG_PUB="$(printf '%s' "$BODY" | pyj 'd["published"] or {}')"
    SNIP_URL="$ROOT_URL/public/v1/c/$(printf '%s' "$BODY" | pyj 'd["publicKey"]').js"
    # whole snippet to a file first: grep -q on a pipe makes the writer fail under pipefail
    snip_has() { curl -s --max-time 10 "$SNIP_URL" > logs/verify-snippet.js; grep -q "$1" logs/verify-snippet.js; }
    call PUT "$BN" '{"rules":{"IN":{"mode":"OPT_OUT"}}}'
    [ "$HTTP" = 400 ] && pass "Opt-out refused for India (DPDP)" || fail "Opt-out refused for India (DPDP)" "HTTP $HTTP"
    MARK="Verify$(date +%s)"
    call PUT "$BN" "{\"languages\":[\"en\",\"hi\"],\"texts\":{\"en\":{\"title\":\"$MARK {site}\"}},\"rules\":{\"US\":{\"mode\":\"OPT_OUT\"}},\"design\":{\"layout\":\"bar\",\"accent\":\"#0f766e\"}}"
    ok && pass "Draft saved" || fail "Draft saved" "HTTP $HTTP $(short)"
    if snip_has detectRegion; then pass "Snippet includes region rules and languages"; else fail "Snippet includes region rules and languages" "SDK not rebuilt? run: pnpm --filter @consentos/sdk build"; fi
    snip_has "$MARK" && fail "Draft is not live before publishing" || pass "Draft is not live before publishing"
    call POST "$BN/publish"
    if ok && snip_has "$MARK"; then pass "Published settings reach the snippet" "version $(printf '%s' "$BODY" | pyj 'd["version"]')"
    else fail "Published settings reach the snippet" "HTTP $HTTP $(short)"; fi
    # put the demo shop's banner back the way it was: the live version first, then the draft
    call PUT "$BN" "$ORIG_PUB"; call POST "$BN/publish"; call PUT "$BN" "$ORIG_DRAFT"
    snip_has "$MARK" && fail "Banner restored" "test wording still live" || pass "Banner restored"
  else fail "Banner settings readable" "HTTP $HTTP $(short)"; fi
fi

# ============================================================================ 8d. banner analytics
if [ -n "${SITE_ID:-}" ]; then
  section "8d. Banner analytics and A/B tests"
  BN="$O/websites/$SITE_ID/banner"
  call GET "$BN"
  KEYP="$(printf '%s' "$BODY" | pyj 'd["publicKey"]')"
  ORIG_DRAFT="$(printf '%s' "$BODY" | pyj 'd["draft"]')"; ORIG_PUB="$(printf '%s' "$BODY" | pyj 'd["published"] or {}')"
  EV="$ROOT_URL/public/v1/w/$KEYP/e"
  call GET "$BN/analytics?days=7"; V0="$(printf '%s' "$BODY" | pyj 'd["total"]["views"]')"; A0="$(printf '%s' "$BODY" | pyj 'd["total"]["accept"]')"
  CODES=""
  for q in "ev=view&v=A&r=IN&l=en&m=OPT_IN&p=/verify" "ev=view&v=A&r=IN&l=hi&m=OPT_IN&p=/verify" "ev=view&v=A&r=EU&l=en&m=OPT_IN&p=/verify/123456" \
           "ev=accept&v=A&r=IN&l=en&m=OPT_IN&p=/verify" "ev=reject&v=A&r=EU&l=en&m=OPT_IN&p=/verify" "ev=hacked&p=/x"; do
    CODES="$CODES $(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$EV?$q")"
  done
  [[ "$CODES" == " 204 204 204 204 204 204" ]] && pass "Banner counters accepted" "anonymous, no-cors" || fail "Banner counters accepted" "HTTP$CODES"
  call GET "$BN/analytics?days=7"
  if ok; then
    DV=$(( $(printf '%s' "$BODY" | pyj 'd["total"]["views"]') - V0 )); DA=$(( $(printf '%s' "$BODY" | pyj 'd["total"]["accept"]') - A0 ))
    [ "$DV" = 3 ] && [ "$DA" = 1 ] && pass "Analytics counts views and choices" "+$DV views, +$DA accept; unknown event ignored" || fail "Analytics counts views and choices" "+$DV views, +$DA accepts (expected +3, +1)"
    printf '%s' "$BODY" | grep -q '"/verify/:id"' && pass "Page paths keep no ids" "/verify/123456 stored as /verify/:id" || fail "Page paths keep no ids"
  else fail "Analytics readable" "HTTP $HTTP $(short)"; fi
  TID="v$(date +%s)"
  call PUT "$BN" "{\"ab\":{\"enabled\":true,\"id\":\"$TID\",\"split\":50,\"b\":{\"texts\":{\"en\":{\"title\":\"B $TID\"}}}}}"
  call POST "$BN/publish"
  curl -s --max-time 10 "$ROOT_URL/public/v1/c/$KEYP.js" > logs/verify-snippet.js
  grep -q "$TID" logs/verify-snippet.js && grep -q "consentos:ab" logs/verify-snippet.js && pass "A/B test reaches the snippet" "$TID" || fail "A/B test reaches the snippet"
  for v in A B; do for i in 1 2; do curl -s -o /dev/null --max-time 10 "$EV?ev=view&v=$v&t=$TID&r=IN&l=en&m=OPT_IN&p=/verify"; done; done
  curl -s -o /dev/null --max-time 10 "$EV?ev=accept&v=B&t=$TID&r=IN&l=en&m=OPT_IN&p=/verify"
  call GET "$BN/analytics?days=7&test=$TID"
  ABR="$(printf '%s' "$BODY" | pyj '"%s %s %s %s" % (d["ab"]["A"]["views"], d["ab"]["B"]["views"], d["ab"]["B"]["accept"], d["ab"]["verdict"])')"
  [ "$ABR" = "2 2 1 NOT_ENOUGH_DATA" ] && pass "A/B results per version" "no winner called on 2 views each" || fail "A/B results per version" "got $ABR"
  call PUT "$BN" "$ORIG_PUB"; call POST "$BN/publish"; call PUT "$BN" "$ORIG_DRAFT"
  curl -s --max-time 10 "$ROOT_URL/public/v1/c/$KEYP.js" > logs/verify-snippet.js
  grep -q "$TID" logs/verify-snippet.js && fail "Banner restored after A/B check" || pass "Banner restored after A/B check"
fi

# ============================================================================ 8e. cookie governance
if [ -n "${SITE_ID:-}" ]; then
  section "8e. Cookie database, policy versions, reviews"
  call GET "/organizations/$ORG/cookie-scanner"
  KP="$(printf '%s' "$BODY" | pyj 'd["knownPatterns"]')"
  [ "${KP:-0}" -ge 2000 ] 2>/dev/null && pass "Cookie database loaded" "$KP known cookies and patterns" || fail "Cookie database loaded" "got $KP"
  call GET "/organizations/$ORG/cookie-vendors?q=google"
  if ok; then
    pass "Vendor directory" "$(printf '%s' "$BODY" | pyj '"%d companies match google" % d["total"]')"
    call GET "/organizations/$ORG/cookie-vendors?seen=1"
    SEEN="$(printf '%s' "$BODY" | pyj '", ".join(v["name"] for v in d["vendors"][:5])')"
    [[ "$SEEN" == *"Google Analytics"* ]] && pass "Companies on your sites recognised" "$SEEN" || warn "Companies on your sites recognised" "got: ${SEEN:-none}"
  else fail "Vendor directory" "HTTP $HTTP $(short)"; fi
  GZ="$(curl -s -o /dev/null -w '%{size_download} %header{content-encoding}' -H 'Accept-Encoding: gzip' --max-time 10 "$ROOT_URL/public/v1/c/$KEY.js" 2>/dev/null)"
  [[ "$GZ" == *gzip* ]] && pass "Snippet sent compressed" "${GZ%% *} bytes" || warn "Snippet sent compressed" "got: $GZ"
  PB="$O/websites/$SITE_ID/cookie-policy"
  call GET "$PB"
  if ok; then
    CUR="$(printf '%s' "$BODY" | pyj 'd["current"]["version"]')"; CHG="$(printf '%s' "$BODY" | pyj 'd["pending"]["hasChanges"]')"
    pass "Cookie policy readable" "live version $CUR, changes to publish: $CHG"
    if [ "$CHG" = True ]; then
      call POST "$PB/publish" '{"note":"Published by verify-all (no re-consent)","reconsent":[]}'
      if ok; then pass "Policy version published" "version $(printf '%s' "$BODY" | pyj 'd["version"]'), visitors not asked again"
      elif [ "$HTTP" = 409 ]; then warn "Policy version published" "$(short)"
      else fail "Policy version published" "HTTP $HTTP $(short)"; fi
      call GET "$PB"; CUR="$(printf '%s' "$BODY" | pyj 'd["current"]["version"]')"
    fi
    if [ "$CUR" != 0 ]; then
      call GET "$PB/versions/$CUR/export.csv"
      ok && pass "Policy version CSV" "$(printf '%s' "$BODY" | grep -c .) lines" || fail "Policy version CSV" "HTTP $HTTP"
    fi
  else fail "Cookie policy readable" "HTTP $HTTP $(short)"; fi
  call GET "/organizations/$ORG/cookie-review-settings"; WAS="$(printf '%s' "$BODY" | pyj 'd["requireReview"]')"
  call PUT "/organizations/$ORG/cookie-review-settings" '{"requireReview":true}'
  call GET "$O/websites/$SITE_ID/cookies"
  CID="$(printf '%s' "$BODY" | pyj 'next((c["id"] for c in d["data"] if c["name"] == "_ga"), "")')"
  if [ -n "$CID" ] && [ "$CID" != ERR ]; then
    call PATCH "/organizations/$ORG/cookies/$CID" '{"purpose":"verify-all review test"}'
    RQ="$(printf '%s' "$BODY" | pyj 'd.get("requestId","")')"
    [ "$HTTP" = 202 ] && [ -n "$RQ" ] && pass "Change waits for review (202)" || fail "Change waits for review (202)" "HTTP $HTTP $(short)"
    call POST "/organizations/$ORG/cookie-reviews/$RQ/approve" '{"note":""}'
    [ "$HTTP" = 403 ] && pass "Can't approve your own change (403)" || fail "Can't approve your own change (403)" "HTTP $HTTP"
    call POST "/organizations/$ORG/cookie-reviews/$RQ/reject" '{"note":"verify-all"}'
    call GET "$O/websites/$SITE_ID/cookies"
    printf '%s' "$BODY" | grep -q "verify-all review test" && fail "Rejected change not applied" || pass "Rejected change not applied"
  else warn "Review test" "no _ga cookie in the inventory"; fi
  [ "$WAS" = True ] || call PUT "/organizations/$ORG/cookie-review-settings" '{"requireReview":false}'
fi

# ============================================================================ 8b. breaches
section "8b. Breach management"
# A self-test incident goes through the whole life cycle and is closed at the end, so nothing stays open.
bj() { python3 -c 'import json,sys; print(json.dumps(json.loads(sys.argv[1])))' "$1"; }
call GET "$O/breaches/summary"
if ok; then
  pass "Breach summary" "$(printf '%s' "$BODY" | pyj '"%d open, %d missed deadlines" % (d["open"], d["overdue"])')"
  AWARE="$(python3 -c 'import datetime as t;print((t.datetime.now(t.timezone.utc)-t.timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))')"
  call POST "$O/breaches" "$(bj "{\"title\":\"Self-test $(date '+%Y-%m-%d %H:%M') (verify-all)\",\"description\":\"Automatic check by scripts/verify-all.sh. Not a real incident.\",\"awareAt\":\"$AWARE\",\"dataCategories\":[\"Email address\"],\"peopleEstimate\":2,\"contactDetails\":\"privacy@example.com\"}")"
  BID="$(printf '%s' "$BODY" | pyj 'd.get("id","")')"; BREF="$(printf '%s' "$BODY" | pyj 'd.get("reference","")')"
  if ok && [ -n "$BID" ] && [ "$BID" != ERR ]; then pass "Report a breach" "$BREF"; else fail "Report a breach" "HTTP $HTTP $(short)"; BID=""; fi
else fail "Breach summary" "HTTP $HTTP $(short) (is the breach module installed and migrated?)"; BID=""; fi

if [ -n "$BID" ]; then
  BP="$O/breaches/$BID"
  call GET "$BP"
  DL="$(printf '%s' "$BODY" | pyj '"/".join(str(round((__import__("datetime").datetime.fromisoformat(x["dueAt"].replace("Z","+00:00")) - __import__("datetime").datetime.fromisoformat(d["awareAt"].replace("Z","+00:00"))).total_seconds()/3600, 2)) for k in ("BOARD_INITIAL","BOARD_REPORT") for x in d["deadlines"] if x["kind"]==k)')"
  [ "$DL" = "24.0/72.0" ] && pass "Deadlines set from awareness time" "Board: 24 h first notice, 72 h report" || fail "Deadlines set from awareness time" "got $DL hours"

  call POST "$BP/transition" '{"to":"ASSESSING"}'; ok || fail "Move to assessing" "HTTP $HTTP $(short)"
  call POST "$BP/transition" '{"to":"CONTAINING"}'
  [ "$HTTP" = 409 ] && pass "Can't skip the assessment (409)" || fail "Can't skip the assessment (409)" "got HTTP $HTTP"

  call POST "$BP/assessment" '{"personalData":true,"impact":{"confidentiality":true,"integrity":false,"availability":false},"sensitiveData":false,"childrenData":false,"encrypted":false,"likelyHarm":"LOW","peopleEstimate":2,"notes":"self-test"}'
  call GET "$BP"
  BR="$(printf '%s' "$BODY" | pyj '"%s %s" % (d["reportable"], d["severity"])')"
  [ "$BR" = "True LOW" ] && pass "Assessment" "reportable, low severity" || fail "Assessment" "got $BR"

  call POST "$BP/people" '{"people":[{"name":"Test One","email":"breach-check-1@example.com"},{"email":"breach-check-2@example.com"},{"email":"BREACH-CHECK-1@example.com"}],"source":"MANUAL"}'
  BR="$(printf '%s' "$BODY" | pyj '"%s/%s" % (d.get("added"), d.get("skipped"))')"
  [ "$BR" = "2/1" ] && pass "Add affected people" "2 added, duplicate skipped" || fail "Add affected people" "HTTP $HTTP added/skipped=$BR"
  call GET "$BP/people"
  if ok && printf '%s' "$BODY" | grep -q '\*\*\*' && ! printf '%s' "$BODY" | grep -q 'breach-check-1@'; then pass "People list hides full emails"
  else fail "People list hides full emails" "$(short)"; fi
  # "since now" checks the import without adding real customers to the self-test.
  call POST "$BP/people/import-requests" "$(bj "{\"since\":\"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\"}")"
  ok && pass "Import from privacy requests" "$(printf '%s' "$BODY" | pyj '"%s found" % d.get("found")')" || fail "Import from privacy requests" "HTTP $HTTP $(short)"

  # Notices. Four-eyes: someone other than the author approves, unless the author is the only manager.
  APPROVER_TOKEN=""
  approve() { # approve NOTICE_ID -> sets APPROVED=yes|no
    APPROVED=no
    call POST "$BP/notices/$1/approve"
    if ok; then APPROVED=yes; return; fi
    [ "$HTTP" = 403 ] || { fail "Approve notice" "HTTP $HTTP $(short)"; return; }
    if [ -z "$APPROVER_TOKEN" ]; then
      while read -r line; do
        local em pw; em="$(awk '{print $(NF-1)}' <<<"$line")"; pw="$(awk '{print $NF}' <<<"$line")"
        [ "$em" = "$EMAIL" ] && continue
        local saved="$TOKEN"; TOKEN=""
        call POST /auth/login "$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":sys.argv[2]}))' "$em" "$pw")"
        local t; t="$(printf '%s' "$BODY" | pyj 'd.get("accessToken","")')"; TOKEN="$saved"
        [ -n "$t" ] && [ "$t" != ERR ] || continue
        local s2="$TOKEN"; TOKEN="$t"; call POST "$BP/notices/$1/approve"; TOKEN="$s2"
        if ok; then APPROVER_TOKEN="$t"; APPROVED=yes; APPROVER="$em"; return; fi
      done < <(grep -E '[^ ]+@[^ ]+ +[^ ]+$' "$CRED")
    else
      local s2="$TOKEN"; TOKEN="$APPROVER_TOKEN"; call POST "$BP/notices/$1/approve"; TOKEN="$s2"; ok && APPROVED=yes
    fi
  }
  call POST "$BP/notices" '{"kind":"PEOPLE"}'; N_PEOPLE="$(printf '%s' "$BODY" | pyj 'd.get("id","")')"
  call POST "$BP/notices" '{"kind":"BOARD_INITIAL"}'; N_B1="$(printf '%s' "$BODY" | pyj 'd.get("id","")')"
  call POST "$BP/notices" '{"kind":"BOARD_REPORT"}'; N_B2="$(printf '%s' "$BODY" | pyj 'd.get("id","")')"
  call GET "$BP"
  if printf '%s' "$BODY" | pyj '[n for n in d["notices"] if n["kind"]=="PEOPLE"][0]["body"]' | grep -q "privacy@example.com"; then pass "Notices drafted from the breach facts" "3 drafts"
  else fail "Notices drafted from the breach facts" "$(short)"; fi

  approve "$N_PEOPLE"
  if [ "$APPROVED" = yes ]; then
    if [ -n "$APPROVER_TOKEN" ]; then pass "Four-eyes approval" "author blocked, approved by $APPROVER"
    else pass "Approval" "$(printf '%s' "$BODY" | pyj '"you are the only manager, so self-approval was allowed and recorded" if d.get("soleManager") else "approved"')"; fi
    approve "$N_B1"; approve "$N_B2"
    call POST "$BP/notices/$N_B1/send" '{}'
    [ "$HTTP" = 400 ] && pass "Board notice needs a filing reference (400)" || fail "Board notice needs a filing reference (400)" "got HTTP $HTTP"
    call POST "$BP/notices/$N_B1/send" '{"reference":"SELF-TEST-1"}'; ok || fail "Record Board notice as filed" "HTTP $HTTP $(short)"
    call POST "$BP/notices/$N_B2/send" '{"reference":"SELF-TEST-2"}'; ok || fail "Record Board report as filed" "HTTP $HTTP $(short)"
    call POST "$BP/notices/$N_PEOPLE/send" '{}'
    BR="$(printf '%s' "$BODY" | pyj '"%s %s %s" % (d.get("status"), d.get("sent"), d.get("failed"))')"
    if [[ "$BR" =~ ^SENT\ ([0-9]+)\ 0$ ]] && [ "${BASH_REMATCH[1]}" -ge 2 ]; then pass "Email notice to affected people" "${BASH_REMATCH[1]} sent"
    else fail "Email notice to affected people" "HTTP $HTTP $(short)"; fi
    call GET "$BP"
    BR="$(printf '%s' "$BODY" | pyj '",".join(sorted(x["kind"] for x in d["deadlines"] if x["metAt"]))')"
    [ "$BR" = "BOARD_INITIAL,BOARD_REPORT,PEOPLE" ] && pass "Deadlines marked met" || fail "Deadlines marked met" "met: $BR"

    printf 'self-test evidence %s\n' "$(date)" > /tmp/consentos-breach-evidence.txt
    EV_SHA="$(sha256sum /tmp/consentos-breach-evidence.txt | cut -d' ' -f1)"
    EV="$(curl -s --max-time 30 -H "Authorization: Bearer $TOKEN" -F "file=@/tmp/consentos-breach-evidence.txt;type=text/plain" --form-string "description=self-test" "$API$BP/evidence")"
    EV_ID="$(printf '%s' "$EV" | pyj 'd.get("id","")')"
    if [ "$(printf '%s' "$EV" | pyj 'd.get("sha256","")')" = "$EV_SHA" ]; then pass "Evidence upload" "SHA-256 recorded"; else fail "Evidence upload" "$(printf '%s' "$EV" | cut -c1-160)"; fi
    if [ -n "$EV_ID" ] && [ "$EV_ID" != ERR ] && [ "$(curl -s --max-time 30 -H "Authorization: Bearer $TOKEN" "$API$BP/evidence/$EV_ID/download" | sha256sum | cut -d' ' -f1)" = "$EV_SHA" ]; then
      pass "Evidence download matches"; else fail "Evidence download matches"; fi
    rm -f /tmp/consentos-breach-evidence.txt

    call GET "$BP/export.csv"
    ok && printf '%s' "$BODY" | grep -q "$BREF" && pass "Breach report CSV" "$(printf '%s' "$BODY" | grep -c .) lines" || fail "Breach report CSV" "HTTP $HTTP"

    call POST "$BP/transition" '{"to":"CONTAINING"}'; call POST "$BP/transition" '{"to":"NOTIFYING"}'; call POST "$BP/transition" '{"to":"REMEDIATING"}'
    ok || fail "Move to remediation" "HTTP $HTTP $(short)"
    call POST "$BP/transition" '{"to":"CLOSED"}'
    [ "$HTTP" = 409 ] && pass "Can't close without a root cause (409)" || fail "Can't close without a root cause (409)" "got HTTP $HTTP"
    call PATCH "$BP" '{"rootCause":"Self-test incident created by verify-all.","lessonsLearned":"None, this was a test."}'
    call POST "$BP/transition" '{"to":"CLOSED","note":"self-test finished"}'
    ok && pass "Close breach" "$BREF closed" || fail "Close breach" "HTTP $HTTP $(short)"
  else
    warn "Approve and send notices" "four-eyes rule: another manager must approve, and no second manager login is in $CRED"
    call POST "$BP/assessment" '{"personalData":false,"impact":{"confidentiality":false,"integrity":false,"availability":false},"sensitiveData":false,"childrenData":false,"encrypted":false,"likelyHarm":"NONE","peopleEstimate":0,"notes":"self-test"}'
    call POST "$BP/transition" '{"to":"NOT_REPORTABLE","note":"self-test finished"}'
    ok && pass "Close self-test breach" "$BREF marked not reportable" || fail "Close self-test breach" "HTTP $HTTP $(short)"
  fi

  call GET "$BP"
  printf '%s' "$BODY" | pyj 'len(d["events"])' | grep -qE '^[0-9]+$' && pass "Breach timeline" "$(printf '%s' "$BODY" | pyj 'len(d["events"])') entries" || fail "Breach timeline"
  if [ "$(grep -m1 -oE '^EMAIL_TRANSPORT=.*' .env 2>/dev/null | cut -d= -f2)" = console ] || ! grep -q '^EMAIL_TRANSPORT=' .env 2>/dev/null; then
    grep -q "breach_notice -> breach-check-1@example.com" logs/api.log 2>/dev/null && pass "Breach email in the dev email log" "logs/api.log" || warn "Breach email in the dev email log" "not found in logs/api.log"
  fi
fi
if pgrep -f breach-worker-main >/dev/null; then
  grep -qiE '"level":(50|60)' logs/breach.log 2>/dev/null && warn "Breach worker log" "$(grep -iE '"level":(50|60)' logs/breach.log | tail -1 | cut -c1-140)" || pass "Breach worker log clean"
fi

section "9. Privacy requests, compliance posture, audit log"
call GET "$O/privacy/requests"
if ok; then pass "Privacy requests list" "$(printf '%s' "$BODY" | pyj 'len(d["data"])') requests"; else fail "Privacy requests list" "HTTP $HTTP"; fi
if pgrep -f privacy-reminder-main >/dev/null; then
  if grep -qiE '"level":(50|60)|error' logs/privacy-reminders.log 2>/dev/null; then warn "Reminder worker log" "$(grep -iE 'error' logs/privacy-reminders.log | tail -1 | cut -c1-140)"
  else pass "Reminder worker log clean" "$(grep -c . logs/privacy-reminders.log 2>/dev/null || echo 0) lines"; fi
else skip "Reminder worker log" "worker not running (see section 4)"; fi
call GET "$O/compliance/posture"
if ok; then
  pass "Compliance posture" "$(printf '%s' "$BODY" | pyj '"score %s, %d checks: %d pass, %d warn, %d fail" % (d["score"], len(d["checks"]), d["counts"]["PASS"], d["counts"]["WARN"], d["counts"]["FAIL"])')"
  N_CHECKS="$(printf '%s' "$BODY" | pyj 'len(d["checks"])')"
  [ "$N_CHECKS" -ge 12 ] 2>/dev/null && pass "Posture has all checks" "$N_CHECKS" || fail "Posture has all checks" "got $N_CHECKS, expected 12 or more"
  printf '%s' "$BODY" | grep -q '"BREACHES"' && pass "Posture includes breach reporting" || fail "Posture includes breach reporting" "no BREACHES check"
else fail "Compliance posture" "HTTP $HTTP"; fi
call GET "$O/audit-logs/verify"
if ok && [ "$(printf '%s' "$BODY" | pyj 'd["valid"]')" = True ]; then pass "Audit log chain valid" "$(printf '%s' "$BODY" | pyj 'd["checked"]') entries checked"
else fail "Audit log chain valid" "HTTP $HTTP $(short)"; echo "        run: bash scripts/diagnose.sh   (shows which field breaks the hash)"; fi
call GET "$O/audit-logs?cursor=not-a-cursor"
[ "$HTTP" = 400 ] && pass "Bad audit cursor refused (400)" || warn "Bad audit cursor refused (400)" "got HTTP $HTTP"

# ============================================================================ 10. leak test
if [ "${SKIP_DEMO:-}" != 1 ]; then
  section "10. Leak test (cookie set before consent)"
  if [ "${SKIP_LEAK:-}" = 1 ]; then skip "Leak test" "SKIP_LEAK=1"
  elif start_shop 1; then
    scan "$MODE"
    if [[ "$SCAN_HTTP" =~ ^2 ]]; then
      ROWS="$(cookie_rows)"
      V="$(printf '%s' "$ROWS" | pyj '",".join(c["name"] for c in d.get("data",[]) if c.get("preConsentStatus")=="VIOLATION")')"
      if [[ "$V" == *_ga* ]]; then pass "Leaked _ga flagged as VIOLATION"; else fail "Leaked _ga flagged as VIOLATION" "violations: ${V:-none}"; fi
    else fail "Leak scan" "HTTP $SCAN_HTTP $SCAN_OUT"; fi
    echo "  ${D}putting the shop back to normal...${N}"
    if start_shop && scan "$MODE" && [[ "$SCAN_HTTP" =~ ^2 ]]; then
      V="$(cookie_rows | pyj 'sum(1 for c in d.get("data",[]) if c.get("preConsentStatus")=="VIOLATION")')"
      [ "$V" = 0 ] && pass "Shop back to normal, violation cleared" || fail "Shop back to normal, violation cleared" "$V violation(s) left"
    else fail "Shop back to normal" "see logs/verify-demo.log"; tail -n 6 logs/verify-demo.log | sed 's/^/        /'; fi
  else fail "Leak test" "could not start the shop in LEAKY mode"; tail -n 6 logs/verify-demo.log | sed 's/^/        /'; start_shop >/dev/null 2>&1; fi
fi

# ============================================================================ 11. lockout
section "11. Login protection"
if [ "${SKIP_LOCKOUT:-}" = 1 ]; then skip "Lockout test" "SKIP_LOCKOUT=1"
else
  SAVED="$TOKEN"; TOKEN=""; CODES=""
  BAD="$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":"wrong-password-verify"}))' "$EMAIL")"
  for _ in 1 2 3 4 5 6; do call POST /auth/login "$BAD"; CODES="$CODES $HTTP"; done
  if [[ "$CODES" == *" 000"* ]]; then fail "6 wrong passwords refused" "API not answering (HTTP$CODES)"
  elif [[ "$CODES" != *" 2"* ]]; then pass "6 wrong passwords refused" "HTTP$CODES"; else fail "6 wrong passwords refused" "HTTP$CODES"; fi
  call POST /auth/login "$LOGIN_BODY"
  if ok; then pass "Real owner from this machine still signs in" "known-network rule"
  elif [ "$HTTP" = 429 ]; then warn "Real owner still signs in" "rate limiter (429) is blocking this IP for now; that is also protection. Wait 15 min before running again"
  else fail "Real owner still signs in" "HTTP $HTTP $(short)"; fi
  TOKEN="$SAVED"
fi

# ============================================================================ 12. go-live
section "12. Go-live check"
if [ -f scripts/go-live-check.mjs ]; then
  GL="$(node scripts/go-live-check.mjs 2>&1 | grep -E 'blocker' | tail -1)"
  P="$(grep -oE '[0-9]+ passed' <<<"$GL" | grep -oE '[0-9]+')"
  if [[ "${P:-0}" -ge 12 ]]; then pass "Go-live check" "$GL (blockers are expected on a local machine)"
  else fail "Go-live check" "${GL:-no summary}; run node scripts/go-live-check.mjs to see which"; fi
else skip "Go-live check" "scripts/go-live-check.mjs not installed"; fi

# ============================================================================ summary
section "Result"
printf '  %s%d passed%s, %s%d failed%s, %s%d warnings%s, %d skipped\n' "$G" "$PASS" "$N" "$R" "$FAIL" "$N" "$Y" "$WARN" "$N" "$SKIP"
if [ "$FAIL" -gt 0 ]; then printf '  Failed:\n'; printf '   - %s\n' "${FAILED[@]}"; fi
cat <<EOF

  Still to check by hand (need a person): MFA sign-in, role escalation as a Viewer,
  moving a privacy request between stages, Auto-evaluate on an assessment.
  Shop: $SHOP   App: $WEB   Report: $CONSENTOS_DIR/$REPORT
EOF
[ "$FAIL" -eq 0 ]
