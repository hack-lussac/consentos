import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Notice, PageHeader, SelectField, TextField } from "../components/ui";
import { api } from "../lib/api";
import { useCan } from "../lib/hooks";
import { errorText, Panel } from "./dpdp-readiness";
import { fmtDateTime } from "../lib/format";
import { ForDevelopers } from "../components/help";
import { ConsentManagerGuide, ConsentManagerTools, HealthList, type Health } from "../components/ConsentManagerTools";
import { Loading } from "../components/Loading";

type Manager = {
  id: string; name: string; registrationNo: string; websiteId: string; websiteName: string; callbackUrl: string | null;
  purposeMap: Record<string, string>; status: "ACTIVE" | "PAUSED"; receivedCount: number; lastEventAt: string | null; createdAt: string;
  people: number; rejected7: number; failedOut: number; pendingOut: number; health: Health;
};
type Ev = { id: string; direction: "IN" | "OUT"; externalId: string; type: string; artefactId: string | null; purposes: { id: string; status: string }[]; status: string; error: string | null; attempts: number; createdAt: string };
type Form = { name: string; registrationNo: string; websiteId: string; callbackUrl: string; rows: { cm: string; key: string }[]; status?: "ACTIVE" | "PAUSED" };
const empty = (websiteId = ""): Form => ({ name: "", registrationNo: "", websiteId, callbackUrl: "", rows: [{ cm: "", key: "" }] });
const toForm = (m: Manager): Form => ({ name: m.name, registrationNo: m.registrationNo, websiteId: m.websiteId, callbackUrl: m.callbackUrl ?? "", status: m.status,
  rows: [...Object.entries(m.purposeMap).map(([cm, key]) => ({ cm, key })), { cm: "", key: "" }] });
const STATUS_WORD: Record<string, [string, "notary" | "caution" | "danger" | "neutral"]> = {
  APPLIED: ["Recorded", "notary"], REJECTED: ["Refused", "danger"], PENDING: ["Waiting", "neutral"], SENT: ["Delivered", "notary"], FAILED: ["Not delivered", "danger"],
};

export function DpdpConsentManagersPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/dpdp/consent-managers`;
  const list = useQuery({ queryKey: ["dpdp-cm", orgId], queryFn: () => api.get<{ data: Manager[] }>(base).then((r) => r.data) });
  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: { id: string; name: string }[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const purposes = useQuery({ queryKey: ["consent-purposes-list", orgId], queryFn: () => api.get<{ data: { key: string; name: string; isEssential: boolean; status: string }[] }>(`/organizations/${orgId}/consent-purposes`).then((r) => r.data.filter((p) => p.status === "active")) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["dpdp-cm", orgId] });

  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<Form>(empty());
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [secret, setSecret] = useState<{ id: string; name: string; value: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [guide, setGuide] = useState<string | null>(null);
  const [tools, setTools] = useState<string | null>(null);

  const body = (f: Form) => ({
    name: f.name.trim(), registrationNo: f.registrationNo.trim(), websiteId: f.websiteId, callbackUrl: f.callbackUrl.trim() || null,
    purposeMap: Object.fromEntries(f.rows.filter((r) => r.cm.trim() && r.key).map((r) => [r.cm.trim(), r.key])), ...(f.status ? { status: f.status } : {}),
  });
  const save = useMutation({
    mutationFn: () => editing === "new"
      ? api.post<{ manager: Manager; secret?: string }>(base, body(form))
      : api.request<{ manager: Manager; secret?: string }>("PUT", `${base}/${editing}`, body(form)),
    onSuccess: (r) => {
      if (r.secret) setSecret({ id: r.manager.id, name: r.manager.name, value: r.secret });
      setFlash({ tone: "success", text: editing === "new" ? `${r.manager.name} is connected. Give it the address and secret below.` : "Saved." });
      setEditing(null); setErr(null); void refresh();
    },
    onError: (e) => setErr(errorText(e)),
  });
  const rotate = useMutation({
    mutationFn: (m: Manager) => api.post<{ secret: string }>(`${base}/${m.id}/secret`).then((r) => ({ m, secret: r.secret })),
    onSuccess: ({ m, secret: s }) => { setSecret({ id: m.id, name: m.name, value: s }); setFlash({ tone: "success", text: `New secret made for ${m.name}. The old one stops working now.` }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const toggle = useMutation({
    mutationFn: (m: Manager) => api.request("PUT", `${base}/${m.id}`, body({ ...toForm(m), status: m.status === "ACTIVE" ? "PAUSED" : "ACTIVE" })),
    onSuccess: () => void refresh(),
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const remove = useMutation({
    mutationFn: (m: Manager) => api.del(`${base}/${m.id}`).then(() => m),
    onSuccess: (m) => { setFlash({ tone: "success", text: `${m.name} is disconnected. Consent it recorded stays in your consent log.` }); if (secret?.id === m.id) setSecret(null); void refresh(); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(); };
  const origin = window.location.origin;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Consent Managers">
        Some people manage their consent through a Consent Manager registered with the Data Protection Board (section 6(7)–(9), Rule 4).
        Connect each one your users rely on: what they choose there is recorded in your consent log, and changes they make with you directly are passed back.
      </PageHeader>
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}

      {secret && (
        <Panel title={`Connection details for ${secret.name}`} description="Send these to the Consent Manager over a secure channel. The secret is shown only now; make a new one if it is lost.">
          <dl className="grid gap-3 text-sm">
            <Copyable label="Send consent events to (POST)" value={`${origin}/public/v1/consent-managers/${secret.id}/events`} />
            <Copyable label="Read a person's consent (GET)" value={`${origin}/public/v1/consent-managers/${secret.id}/status?kind=user&ref=…`} />
            <Copyable label="Signing secret" value={secret.value} secret />
          </dl>
          <div><Button variant="secondary" onClick={() => setSecret(null)}>I've saved the secret</Button></div>
        </Panel>
      )}

      <Panel title="Connected Consent Managers" actions={manage && editing === null ? <Button onClick={() => { setForm(empty(sites.data?.[0]?.id ?? "")); setEditing("new"); setErr(null); }}>Connect a Consent Manager</Button> : undefined}>
        {list.isLoading && <Loading />}
        {list.isError && <Notice tone="error">{errorText(list.error)}</Notice>}
        {list.data && !list.data.length && editing === null && (
          <p className="text-sm text-muted">None connected. You only need this once a person tells you they use a registered Consent Manager, or one asks to connect.</p>
        )}
        <ul className="flex flex-col gap-3">
          {list.data?.map((m) => {
            const state = m.health.state;
            return (
              <li key={m.id} className="rounded-lg border border-rule p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold">{m.name} <span className="font-normal text-muted">· {m.registrationNo}</span></p>
                    <p className="text-sm text-muted">
                      {m.websiteName} · {m.people} {m.people === 1 ? "person" : "people"} · {m.receivedCount} event{m.receivedCount === 1 ? "" : "s"} recorded
                      {m.lastEventAt ? ` · last ${fmtDateTime(m.lastEventAt)}` : ""}{m.pendingOut ? ` · ${m.pendingOut} waiting to be passed back` : ""}
                    </p>
                  </div>
                  <Badge tone={state === "OK" ? "notary" : state === "ATTENTION" ? "caution" : "neutral"}>{state === "OK" ? "Working" : state === "ATTENTION" ? "Needs attention" : state === "PAUSED" ? "Paused" : "Waiting for first event"}</Badge>
                </div>
                <HealthList health={m.health} />
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => setOpen(open === m.id ? null : m.id)} aria-expanded={open === m.id}>{open === m.id ? "Hide activity" : "Activity"}</Button>
                  <Button variant="secondary" onClick={() => setGuide(guide === m.id ? null : m.id)} aria-expanded={guide === m.id}>{guide === m.id ? "Hide guide" : "Guide"}</Button>
                  {manage && <Button variant="secondary" onClick={() => setTools(tools === m.id ? null : m.id)} aria-expanded={tools === m.id}>{tools === m.id ? "Hide tests" : "Test"}</Button>}
                  {manage && <>
                    <Button variant="secondary" onClick={() => { setForm(toForm(m)); setEditing(m.id); setErr(null); }}>Edit</Button>
                    <Button variant="secondary" disabled={toggle.isPending} onClick={() => toggle.mutate(m)}>{m.status === "ACTIVE" ? "Pause" : "Resume"}</Button>
                    <Button variant="secondary" disabled={rotate.isPending} onClick={() => { if (window.confirm(`Make a new secret for ${m.name}? The current one stops working at once.`)) rotate.mutate(m); }}>New secret</Button>
                    <Button variant="danger" disabled={remove.isPending} onClick={() => { if (window.confirm(`Disconnect ${m.name}? Consent already recorded stays in your log.`)) remove.mutate(m); }}>Disconnect</Button>
                  </>}
                </div>
                {guide === m.id && <ConsentManagerGuide origin={origin} id={m.id} />}
                {tools === m.id && manage && <ConsentManagerTools base={base} id={m.id} hasCallback={!!m.callbackUrl} />}
                {open === m.id && <Activity orgId={orgId} id={m.id} />}
              </li>
            );
          })}
        </ul>
      </Panel>

      {manage && editing !== null && (
        <Panel title={editing === "new" ? "Connect a Consent Manager" : `Edit ${form.name}`}
          description="Use the name and registration number from the Data Protection Board's list of registered Consent Managers.">
          {err && <Notice tone="error">{err}</Notice>}
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="grid gap-4 md:grid-cols-2">
              <TextField label="Name" value={form.name} maxLength={120} required onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <TextField label="Registration number" value={form.registrationNo} maxLength={80} required onChange={(e) => setForm({ ...form, registrationNo: e.target.value })} hint="As issued by the Data Protection Board" />
              <SelectField label="Record consent for" value={form.websiteId} onChange={(e) => setForm({ ...form, websiteId: e.target.value })}>
                {sites.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </SelectField>
              <TextField label="Callback address (optional)" placeholder="https://" value={form.callbackUrl} maxLength={500} onChange={(e) => setForm({ ...form, callbackUrl: e.target.value })}
                hint="Where ANTIMORA tells the Consent Manager about changes a person made with you directly" />
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold">Purposes</legend>
              <p className="text-sm text-muted">If the Consent Manager uses its own ids for your purposes, match them here. Ids that already equal your purpose keys need no line.</p>
              {form.rows.map((r, i) => (
                <div key={i} className="grid items-end gap-2 md:grid-cols-[1fr_1fr_auto]">
                  <TextField label="Consent Manager's purpose id" value={r.cm} maxLength={64} onChange={(e) => setForm({ ...form, rows: form.rows.map((x, j) => (j === i ? { ...x, cm: e.target.value } : x)) })} />
                  <SelectField label="Your purpose" value={r.key} onChange={(e) => setForm({ ...form, rows: form.rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)) })}>
                    <option value="">Choose…</option>
                    {purposes.data?.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
                  </SelectField>
                  <Button variant="quiet" aria-label="Remove this line" onClick={() => setForm({ ...form, rows: form.rows.length > 1 ? form.rows.filter((_, j) => j !== i) : [{ cm: "", key: "" }] })}>Remove</Button>
                </div>
              ))}
              <div><Button variant="secondary" onClick={() => setForm({ ...form, rows: [...form.rows, { cm: "", key: "" }] })}>Add a line</Button></div>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : editing === "new" ? "Connect" : "Save"}</Button>
              <Button variant="quiet" onClick={() => { setEditing(null); setErr(null); }}>Cancel</Button>
            </div>
          </form>
        </Panel>
      )}
      {!manage && <Notice tone="info">An administrator connects Consent Managers here.</Notice>}

      <Panel title="Technical details for the Consent Manager" description="Send this to the Consent Manager's technical team. The law doesn't fix a format, so this is what ANTIMORA accepts.">
        <ForDevelopers title="Show the technical details">
        <div className="flex flex-col gap-3 text-sm">
          <p>Sign every request with two headers: <code>X-Antimora-Timestamp</code> (Unix seconds, within 5 minutes) and <code>X-Antimora-Signature: v1=&lt;hex&gt;</code>,
            the HMAC-SHA256 of <code>&lt;timestamp&gt;.&lt;body&gt;</code> with the secret. For the status call the body is <code>GET &lt;path and query&gt;</code>.</p>
          <p>A consent event (POST). <code>id</code> is the Consent Manager's own event id: sending the same id again returns the first answer.
            <code> consent.withdrawn</code> with no purposes withdraws everything the person granted.</p>
          <pre className="overflow-x-auto rounded-lg bg-paper p-3 text-xs">{`{
  "id": "evt_8812",
  "type": "consent.granted" | "consent.updated" | "consent.withdrawn",
  "artefactId": "ART-2291",
  "principal": { "kind": "user", "ref": "<the id you and the organization share for this person>" },
  "purposes": [ { "id": "MKT-01", "status": "granted" | "denied" | "withdrawn" } ]
}`}</pre>
          <p>The answer lists what was recorded and a signed consent receipt. When the person changes consent with the organization directly, ANTIMORA sends
            <code> consent.changed</code> to the callback address, signed the same way, with the same principal, artefact id and purpose ids, and retries for about a day if it can't be delivered.</p>
        </div>
        </ForDevelopers>
      </Panel>
    </div>
  );
}

function Copyable({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <dt className="font-semibold">{label}</dt>
      <dd className="mt-1 flex flex-wrap items-center gap-2">
        <code className={`break-all rounded bg-paper px-2 py-1 text-xs ${secret ? "font-semibold" : ""}`}>{value}</code>
        <Button variant="quiet" onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>{copied ? "Copied" : "Copy"}</Button>
      </dd>
    </div>
  );
}

function Activity({ orgId, id }: { orgId: string; id: string }) {
  const q = useQuery({ queryKey: ["dpdp-cm-events", orgId, id], queryFn: () => api.get<{ data: Ev[] }>(`/organizations/${orgId}/dpdp/consent-managers/${id}/events`).then((r) => r.data) });
  if (q.isLoading) return <p className="mt-3 text-sm text-muted">Loading…</p>;
  if (q.isError) return <div className="mt-3"><Notice tone="error">{errorText(q.error)}</Notice></div>;
  if (!q.data?.length) return <p className="mt-3 text-sm text-muted">Nothing yet.</p>;
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Latest 100 events</caption>
        <thead className="text-xs text-muted"><tr><th className="py-1 pr-3 font-semibold">When</th><th className="py-1 pr-3 font-semibold">Direction</th><th className="py-1 pr-3 font-semibold">Event</th><th className="py-1 pr-3 font-semibold">Purposes</th><th className="py-1 font-semibold">Result</th></tr></thead>
        <tbody className="divide-y divide-rule">
          {q.data.map((e) => {
            const [word, tone] = STATUS_WORD[e.status] ?? [e.status, "neutral" as const];
            return (
              <tr key={e.id} className="align-top">
                <td className="py-1.5 pr-3 whitespace-nowrap">{fmtDateTime(e.createdAt)}</td>
                <td className="py-1.5 pr-3">{e.direction === "IN" ? "From it" : "To it"}</td>
                <td className="py-1.5 pr-3"><span className="font-mono text-xs">{e.type}</span><br /><span className="text-xs text-muted">{e.externalId}</span></td>
                <td className="py-1.5 pr-3">{e.purposes.length ? e.purposes.map((p) => `${p.id}: ${p.status}`).join(", ") : "all granted"}</td>
                <td className="py-1.5"><Badge tone={tone}>{word}</Badge>{e.error && <p className="mt-1 text-xs text-danger">{e.error}</p>}{e.direction === "OUT" && e.attempts > 1 && <p className="text-xs text-muted">{e.attempts} tries</p>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
