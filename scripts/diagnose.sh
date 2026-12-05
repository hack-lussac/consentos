#!/usr/bin/env bash
# ConsentOS diagnostics for two verify-all failures. Read-only: it changes nothing.
#   1. Audit log chain: recomputes the first rows' hashes and shows which field doesn't match.
#   2. Webhooks: delivery rows, their errors, the worker process and its log.
# Run: cd /home/kali/Downloads/ConsentOS && bash scripts/diagnose.sh     (paste the whole output back)
set -uo pipefail
CONSENTOS_DIR="${CONSENTOS_DIR:-/home/kali/Downloads/ConsentOS}"
PG="${PG_CONTAINER:-consentos-postgres-1}"
cd "$CONSENTOS_DIR" || exit 1
CRED="$(ls -t demo-credentials-*.txt 2>/dev/null | head -1)"
ORG="${ORG:-$(sed -n 's/^Organization ID: //p' "$CRED" 2>/dev/null)}"
[[ "$ORG" =~ ^[0-9a-f-]{36}$ ]] || { echo "No organization id found (set ORG=...)"; exit 1; }
sql() { docker exec -i "$PG" sh -c 'psql -U "$POSTGRES_USER" -d "${POSTGRES_DB:-consentos}" -tAq -v ON_ERROR_STOP=1'; }
echo "org $ORG   database container $PG"

echo; echo "== 1. Audit log chain =="
sql <<SQL > /tmp/consentos-audit.json
SELECT coalesce(json_agg(t ORDER BY t.n), '[]') FROM (
  SELECT seq AS n, seq::text AS seq, organization_id, actor_user_id, actor_type::text AS actor_type, action, resource_type,
         resource_id, result, request_id, source_ip_truncated::text AS ip_text, host(source_ip_truncated) AS ip_host,
         metadata, metadata::text AS metadata_text,
         to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS created_us,
         encode(prev_hash, 'hex') AS prev, encode(hash, 'hex') AS hash
  FROM audit_logs WHERE organization_id = '$ORG' ORDER BY seq) t;
SQL
node - /tmp/consentos-audit.json <<'JS'
const { createHash } = require("node:crypto");
const rows = JSON.parse(require("node:fs").readFileSync(process.argv[2], "utf8") || "[]");
const canon = (v) => v === null || typeof v !== "object" ? JSON.stringify(v ?? null)
  : Array.isArray(v) ? `[${v.map(canon).join(",")}]`
  : `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => `${JSON.stringify(k)}:${canon(x)}`).join(",")}}`;
const hash = (prev, r, o = {}) => createHash("sha256").update(prev ? Buffer.from(prev, "hex") : Buffer.alloc(0)).update("\n").update(canon({
  v: 1, organizationId: r.organization_id, seq: r.seq, actorUserId: r.actor_user_id, actorType: r.actor_type, action: r.action,
  resourceType: r.resource_type, resourceId: r.resource_id, result: r.result, requestId: r.request_id,
  sourceIp: "ip" in o ? o.ip : r.ip_host, metadata: "meta" in o ? o.meta : r.metadata,
  createdAt: (o.created ?? r.created_us.slice(0, 23)) + "Z",
}), "utf8").digest("hex");
// Rows written before the inet fix hashed IPv6 as truncateIp() spelled it ("0:0:0::"), Postgres returns "::".
const legacy = (ip) => { if (!ip || !ip.includes(":")) return ip; const [h, t] = ip.split("::"); const a = h ? h.split(":") : [], b = t ? t.split(":") : [];
  const g = t === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill("0"), ...b]; return g.slice(0, 3).map((x) => parseInt(x || "0", 16).toString(16)).join(":") + "::"; };
console.log(`rows: ${rows.length}`);
let prev = null, firstBad = null, bad = 0;
for (const r of rows) {
  if (hash(prev, r) !== r.hash && hash(prev, r, { ip: legacy(r.ip_host) }) !== r.hash) { bad++; firstBad ??= r; }
  prev = r.hash;
}
if (!bad) { console.log("All rows match (old rows by the pre-fix IP spelling). The chain is intact."); process.exit(0); }
console.log(`rows whose hash doesn't match: ${bad} of ${rows.length}; first: seq ${firstBad.seq}`);
const r = firstBad, p = rows[rows.indexOf(r) - 1]?.hash ?? null;
console.log(`  action=${r.action} actor=${r.actor_type} created=${r.created_us} ip=${r.ip_text} prev=${r.prev ? "set" : "empty"}`);
console.log(`  metadata=${r.metadata_text.slice(0, 200)}`);
const tries = {
  "IP with mask": { ip: r.ip_text }, "IP null": { ip: null },
  "time with microseconds": { created: r.created_us.slice(0, 26) },
  "metadata empty {}": { meta: {} }, "metadata null": { meta: null },
};
const hit = Object.entries(tries).filter(([, o]) => hash(p, r, o) === r.hash).map(([k]) => k);
console.log(hit.length ? `  MATCHES when: ${hit.join(", ")}` : "  no simple variant matches: this row was probably written by another program (seed or older code), or edited.");
const writers = {};
for (const x of rows.filter((x) => hash(rows[rows.indexOf(x) - 1]?.hash ?? null, x) !== x.hash)) writers[x.action] = (writers[x.action] ?? 0) + 1;
console.log("  non-matching rows by action:", JSON.stringify(writers).slice(0, 400));
JS

echo; echo "== 2. Webhooks =="
sql <<SQL
SELECT rpad(status, 10) || ' attempts=' || attempts || '  ' || rpad(event_type, 22) || to_char(created_at, 'HH24:MI:SS') ||
       '  next=' || to_char(next_attempt_at, 'HH24:MI:SS') || '  ' || left(coalesce(last_error, ''), 120)
FROM webhook_deliveries WHERE organization_id = '$ORG' ORDER BY created_at DESC LIMIT 10;
SQL
echo "-- counts"
sql <<SQL
SELECT status || ': ' || count(*) FROM webhook_deliveries WHERE organization_id = '$ORG' GROUP BY status;
SQL
echo "-- worker processes"
pgrep -af 'worker-main|worker:webhooks' | cut -c1-150 || echo "none running"
echo "-- logs/webhooks.log (last 15 lines)"
tail -n 15 logs/webhooks.log 2>/dev/null | cut -c1-200
echo "-- demo shop worker log (last 5 lines)"
tail -n 5 /home/kali/Downloads/acme-demo-site/.run/worker.log 2>/dev/null | cut -c1-200
echo "-- can this machine reach the tunnel?"
T="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' /home/kali/Downloads/acme-demo-site/.run/tunnel.log 2>/dev/null | head -1)"
[ -n "$T" ] && curl -s -o /dev/null -w "  $T -> HTTP %{http_code}\n" --max-time 10 "$T/" || echo "  no tunnel running"

echo; echo "== 3. Redis on 6379 =="
ss -ltnp 2>/dev/null | grep ':6379 ' || echo "nothing listening"
docker ps -a --format '{{.Names}}\t{{.Status}}\t{{.Ports}}' | grep -i -E 'redis|postgres'
