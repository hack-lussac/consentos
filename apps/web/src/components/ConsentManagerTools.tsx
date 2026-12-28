import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { errorText } from "../pages/dpdp-readiness";
import { Button, Notice } from "./ui";

export interface Health { state: "OK" | "ATTENTION" | "PAUSED" | "NEW"; problems: string[]; notes: string[] }
interface Dry { valid: boolean; sample: unknown; decisions: { from: string; purpose: string; action: string; known: boolean }[]; problems: string[]; note: string }
interface Ping { ok: boolean; status: number | null; error: string | null; ms: number; note: string }
const ACTION: Record<string, string> = { grant: "grant", deny: "deny", withdraw: "withdraw" };

/** Plain-language state of one connection (from the server), problems first, then notes. */
export function HealthList({ health }: { health: Health }) {
  if (!health.problems.length && !health.notes.length) return null;
  return (
    <div className="mt-2 text-sm">
      {health.problems.length > 0 && <ul className="list-disc pl-5">{health.problems.map((t) => <li key={t}>{t}</li>)}</ul>}
      {health.notes.length > 0 && <ul className="list-disc pl-5 text-muted">{health.notes.map((t) => <li key={t}>{t}</li>)}</ul>}
    </div>
  );
}

/** "Try it" actions. The first checks an event without recording anything; the second pings the callback address. */
export function ConsentManagerTools({ base, id, hasCallback }: { base: string; id: string; hasCallback: boolean }) {
  const [text, setText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const dry = useMutation({ mutationFn: (event?: unknown) => api.post<Dry>(`${base}/${id}/test-event`, event === undefined ? {} : { event }) });
  const ping = useMutation({ mutationFn: () => api.post<Ping>(`${base}/${id}/test-callback`) });
  const run = () => {
    setJsonError(null);
    if (!text.trim()) return dry.mutate(undefined);
    try { dry.mutate(JSON.parse(text)); } catch { setJsonError("That is not valid JSON."); }
  };
  const d = dry.data; const p = ping.data;
  return (
    <div className="mt-3 flex flex-col gap-4 rounded-lg border border-rule p-4">
      <section aria-label="Check an event">
        <h4 className="text-sm font-semibold">Check an event (nothing is recorded)</h4>
        <p className="text-sm text-muted">Runs an event through the same checks as a real one and shows what would be recorded. Leave the box empty to use a sample built from your purpose mapping.</p>
        <label className="mt-2 flex flex-col gap-1 text-sm">Event JSON (optional)
          <textarea className="min-h-24 rounded-lg border border-rule bg-surface px-3 py-2 font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder='{"id":"evt-1","type":"consent.granted","principal":{"kind":"user","ref":"person-1"},"purposes":[{"id":"A1","status":"granted"}]}' />
        </label>
        <div className="mt-2"><Button variant="secondary" disabled={dry.isPending} onClick={run}>{dry.isPending ? "Checking…" : "Check event"}</Button></div>
        {jsonError && <p role="alert" className="mt-2 text-sm text-red-700">{jsonError}</p>}
        {dry.isError && <Notice tone="error">{errorText(dry.error)}</Notice>}
        {d && (
          <div className="mt-3 text-sm" aria-live="polite">
            <p className="font-semibold">{d.valid ? "This event would be accepted." : "This event would be refused."}</p>
            {d.problems.length > 0 && <ul className="list-disc pl-5">{d.problems.map((t) => <li key={t}>{t}</li>)}</ul>}
            {d.decisions.length > 0 && (
              <table className="mt-2 w-full text-left text-xs">
                <caption className="sr-only">What would be recorded</caption>
                <thead><tr><th scope="col" className="py-1 pr-3">Their purpose id</th><th scope="col" className="py-1 pr-3">Your purpose</th><th scope="col" className="py-1">Would record</th></tr></thead>
                <tbody>{d.decisions.map((x, n) => <tr key={n} className="border-t border-rule"><td className="py-1 pr-3"><code>{x.from}</code></td><td className="py-1 pr-3"><code>{x.purpose}</code>{!x.known && " (not found)"}</td><td className="py-1">{ACTION[x.action] ?? x.action}</td></tr>)}</tbody>
              </table>
            )}
            <p className="mt-1 text-xs text-muted">{d.note}</p>
          </div>
        )}
      </section>
      <section aria-label="Test the callback">
        <h4 className="text-sm font-semibold">Test the callback address</h4>
        <p className="text-sm text-muted">Sends one signed message of type <code>test.ping</code> to the callback address. It carries no person and changes no consent.</p>
        <div className="mt-2"><Button variant="secondary" disabled={ping.isPending || !hasCallback} onClick={() => ping.mutate()}>{ping.isPending ? "Sending…" : "Send test message"}</Button>{!hasCallback && <span className="ml-2 text-sm text-muted">Add a callback address first (Edit).</span>}</div>
        {ping.isError && <Notice tone="error">{errorText(ping.error)}</Notice>}
        {p && <p role="status" className="mt-2 text-sm">{p.ok ? `The Consent Manager answered ${p.status} in ${p.ms} ms.` : `Not delivered. ${p.error ?? ""}`} <span className="text-muted">{p.note}</span></p>}
      </section>
    </div>
  );
}

const sample = (origin: string, id: string) => {
  const url = `${origin}/public/v1/consent-managers/${id}/events`;
  const event = '{"id":"evt-1001","type":"consent.granted","principal":{"kind":"user","ref":"person-42"},"purposes":[{"id":"A1","status":"granted"}]}';
  return {
    curl: `BODY='${event}'
TS=$(date +%s)
SIG=$(printf '%s' "$TS.$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')
curl -X POST '${url}' \\
  -H 'Content-Type: application/json' \\
  -H "X-Antimora-Timestamp: $TS" \\
  -H "X-Antimora-Signature: v1=$SIG" \\
  --data "$BODY"`,
    node: `import { createHmac } from "node:crypto";
const body = JSON.stringify(${event});
const ts = String(Math.floor(Date.now() / 1000));
const sig = createHmac("sha256", process.env.SECRET).update(\`\${ts}.\${body}\`).digest("hex");
const res = await fetch("${url}", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Antimora-Timestamp": ts, "X-Antimora-Signature": \`v1=\${sig}\` },
  body,
});
console.log(res.status, await res.json());`,
    python: `import hashlib, hmac, json, os, time, urllib.request
body = json.dumps(${event}, separators=(",", ":"))
ts = str(int(time.time()))
sig = hmac.new(os.environ["SECRET"].encode(), f"{ts}.{body}".encode(), hashlib.sha256).hexdigest()
req = urllib.request.Request("${url}", data=body.encode(), method="POST",
    headers={"Content-Type": "application/json", "X-Antimora-Timestamp": ts, "X-Antimora-Signature": f"v1={sig}"})
print(urllib.request.urlopen(req).read().decode())`,
  };
};

/** Step-by-step guide for the Consent Manager's developers. The secret is never shown here: examples read it from SECRET. */
export function ConsentManagerGuide({ origin, id }: { origin: string; id: string }) {
  const s = sample(origin, id);
  const [lang, setLang] = useState<"curl" | "node" | "python">("curl");
  return (
    <div className="mt-3 flex flex-col gap-3 rounded-lg border border-rule p-4 text-sm">
      <h4 className="font-semibold">How a Consent Manager connects</h4>
      <ol className="list-decimal pl-5">
        <li>Send consent events with <b>POST</b> to <code className="break-all">{origin}/public/v1/consent-managers/{id}/events</code>. The body is JSON.</li>
        <li>Sign every request. Take the current time in seconds since 1970 (<code>X-Antimora-Timestamp</code>), join it to the exact body with a dot, make an HMAC-SHA256 with the connection secret, and send <code>X-Antimora-Signature: v1=&lt;hex&gt;</code>. The time must be within 5 minutes of ours.</li>
        <li>Give each event its own <code>id</code>. Sending the same <code>id</code> again returns the first answer and records nothing twice.</li>
        <li>Event types: <code>consent.granted</code>, <code>consent.updated</code>, <code>consent.withdrawn</code>. List purposes as <code>{`{ "id", "status" }`}</code> with status <code>granted</code>, <code>denied</code> or <code>withdrawn</code>. A withdrawal with no purposes withdraws everything.</li>
        <li>To read a person's current consent, send <b>GET</b> <code>/public/v1/consent-managers/{id}/status?kind=user&amp;ref=…</code>. Sign the text <code>GET </code> followed by the path and query exactly as sent (starting at <code>/public/v1/</code>), in the same way.</li>
        <li>Answers: <code>200</code> recorded (<code>status</code> is <code>applied</code> or <code>duplicate</code>), <code>401</code> signature wrong or too old, <code>409</code> connection paused, <code>422</code> event refused (the message says why), <code>429</code> too many requests.</li>
      </ol>
      <div role="tablist" aria-label="Example language" className="flex gap-2">
        {(["curl", "node", "python"] as const).map((l) => (
          <button key={l} role="tab" aria-selected={lang === l} type="button" onClick={() => setLang(l)}
            className={`rounded-lg border px-3 py-1 text-xs font-semibold ${lang === l ? "border-notary bg-notary/10" : "border-rule"}`}>{l === "node" ? "Node.js" : l === "python" ? "Python" : "curl"}</button>
        ))}
      </div>
      <pre className="overflow-x-auto rounded-lg bg-navy p-3 text-xs text-white/90"><code>{s[lang]}</code></pre>
      <p className="text-xs text-muted">Put the connection secret in an environment variable called SECRET. Never put it in a web page or app. Use "Check an event" above to see what an event would do before sending it.</p>
    </div>
  );
}
