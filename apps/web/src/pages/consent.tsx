import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, Table, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { fmtDateTime } from "../lib/format";

type Website = { id: string; name: string; status: string };
type Purpose = {
  key: string; name: string; description: string; legalBasis: string; isEssential: boolean; status: "active" | "archived";
  currentVersion: { version: number; text: string; noticeUrl: string | null; createdAt: string } | null;
};
type Kind = "user" | "visitor";
type Event = { id: string; seq: string; website: string; purpose: string; purposeName: string; version: number; action: "grant" | "deny" | "withdraw"; method: string; occurredAt: string; person?: string };
type Lookup =
  | { found: false }
  | { found: true; subjectId: string; consents: { purpose: string; purposeName: string; status: string; version: number; expiresAt: string | null; updatedAt: string }[]; history: Event[] };
type Analytics = { current: { granted: number; expired: number; denied: number; withdrawn: number }; events: { grant: number; deny: number; withdraw: number } };
type Chain = { valid: true; checked: number } | { valid: false; checked: number; brokenAtSeq: string; reason: string };

const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const ACTION: Record<string, [string, "notary" | "danger" | "caution" | "neutral"]> = {
  grant: ["Agreed", "notary"], granted: ["Agreed", "notary"], deny: ["Said no", "danger"], denied: ["Said no", "danger"],
  withdraw: ["Withdrew", "caution"], withdrawn: ["Withdrew", "caution"], expired: ["Expired", "neutral"],
};
const METHOD: Record<string, string> = { banner: "Banner", preference_center: "Preference centre", api: "Your systems (API)", import: "Import", consent_manager: "Consent Manager" };
const BASIS: Record<string, string> = {
  consent: "Consent", dpdp_legitimate_use: "Legitimate use (DPDP s.7)", contract: "Contract", legal_obligation: "Legal obligation",
  vital_interests: "Vital interests", public_task: "Public task", legitimate_interests: "Legitimate interests (GDPR)",
};
const when = (d: string) => fmtDateTime(d);
function Status({ s }: { s: string }) {
  const [w, t] = ACTION[s] ?? [s, "neutral" as const];
  return <Badge tone={t}>{w}</Badge>;
}
/** Inputs for a person's ID: stop the browser filling in the signed-in user's email. */
const noFill = { autoComplete: "off", spellCheck: false, "data-lpignore": "true", "data-1p-ignore": "true" } as const;

export function ConsentCenterPage() {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const write = can("consent:write");
  const managePurposes = can("consent_purpose:manage");
  const base = `/organizations/${orgId}`;
  const qc = useQueryClient();
  const [site, setSite] = useState("");

  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: Website[] }>(`${base}/websites`).then((r) => r.data) });
  const purposes = useQuery({ queryKey: ["consent-purposes", orgId], queryFn: () => api.get<{ data: Purpose[] }>(`${base}/consent-purposes`).then((r) => r.data) });
  const stats = useQuery({ queryKey: ["consent-analytics", orgId, site], queryFn: () => api.get<Analytics>(`${base}/consent-analytics${site ? `?websiteId=${site}` : ""}`) });
  const recent = useQuery({ queryKey: ["consent-recent", orgId, site], queryFn: () => api.get<{ data: Event[] }>(`${base}/consents/recent?limit=50${site ? `&websiteId=${site}` : ""}`).then((r) => r.data) });
  const active = purposes.data?.filter((p) => p.status === "active") ?? [];
  const refresh = () => Promise.all(["consent-recent", "consent-analytics", "consent-purposes"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] })));

  // ----- check the chain
  const [chain, setChain] = useState<Record<string, Chain | string>>({});
  const verify = useMutation({
    mutationFn: (w: Website) => api.get<Chain>(`${base}/websites/${w.id}/consent-chain/verify`).then((v) => ({ w, v })),
    onSuccess: ({ w, v }) => setChain((c) => ({ ...c, [w.id]: v })),
    onError: (e, w) => setChain((c) => ({ ...c, [w.id]: errText(e) })),
  });

  const n = (x?: number) => (x ?? 0).toLocaleString();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Consent records">
        <p className="max-w-prose text-muted">
          Proof of every choice people make: what they agreed or said no to, when, on which wording, and how. Records can’t be changed
          afterwards; each one is linked to the one before it, so any change would show when the chain is checked.
        </p>
      </PageHeader>

      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Website" value={site} onChange={(e) => setSite(e.target.value)} className="min-w-56">
          <option value="">All websites</option>
          {sites.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </SelectField>
      </div>

      {stats.isError ? <Notice tone="error">{errText(stats.error)}</Notice> : (
        <dl className="grid gap-px overflow-hidden rounded-xl border border-rule bg-rule sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Agreed now", stats.data?.current.granted, "Consents in force, all purposes"],
            ["Said no", stats.data?.current.denied, "Current refusals"],
            ["Withdrawn", stats.data?.current.withdrawn, "People who took consent back"],
            ["Choices, last 30 days", (stats.data?.events.grant ?? 0) + (stats.data?.events.deny ?? 0) + (stats.data?.events.withdraw ?? 0), "Every decision recorded"],
          ].map(([label, value, hint]) => (
            <div key={label as string} className="bg-surface p-4">
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="mt-1 text-2xl font-bold">{stats.isLoading ? "…" : n(value as number)}</dd>
              <dd className="text-xs text-muted">{hint}</dd>
            </div>
          ))}
        </dl>
      )}

      <FindPerson base={base} sites={sites.data ?? []} write={write} onChange={refresh} />

      <Section title="Latest choices" description="The 50 most recent decisions. People are shown only by a short pseudonymous id; search above with their ID to see everything for one person.">
        {recent.isLoading ? <p className="text-sm text-muted">Loading…</p> : recent.isError ? <Notice tone="error">{errText(recent.error)}</Notice> : !recent.data?.length ? (
          <Empty title="No choices recorded yet">Once the banner is on your website, or your systems send consent by API, every choice appears here.</Empty>
        ) : (
          <Table caption="Latest consent choices" head={["When", "Person", "Purpose", "Choice", "How", "Website"]}>
            {recent.data.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap">{when(e.occurredAt)}</td>
                <td className="font-mono text-xs">{e.person}</td>
                <td>{e.purposeName} <span className="text-xs text-muted">v{e.version}</span></td>
                <td><Status s={e.action} /></td>
                <td>{METHOD[e.method] ?? e.method}</td>
                <td>{e.website}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title="Check the consent chain" description="Recalculates every record’s link to the one before it. A break means a record was changed or removed outside ANTIMORA.">
        <ul className="divide-y divide-rule">
          {sites.data?.map((w) => {
            const v = chain[w.id];
            return (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{w.name}</p>
                  {typeof v === "string" && <p className="text-sm text-danger">{v}</p>}
                  {v && typeof v !== "string" && (v.valid
                    ? <p className="text-sm text-notary">Intact: {v.checked.toLocaleString()} records checked.</p>
                    : <p className="text-sm text-danger">Broken at record {v.brokenAtSeq} ({v.reason.replaceAll("_", " ")}), after {v.checked.toLocaleString()} records.</p>)}
                </div>
                <Button variant="secondary" disabled={verify.isPending && verify.variables?.id === w.id} onClick={() => verify.mutate(w)}>
                  {verify.isPending && verify.variables?.id === w.id ? "Checking…" : "Check"}
                </Button>
              </li>
            );
          })}
        </ul>
      </Section>

      {write && <RecordDecision base={base} sites={sites.data ?? []} purposes={active} onDone={refresh} />}

      <Purposes base={base} orgId={orgId} purposes={purposes} manage={managePurposes} />
    </div>
  );
}

function FindPerson({ base, sites, write, onChange }: { base: string; sites: Website[]; write: boolean; onChange: () => void }) {
  const [kind, setKind] = useState<Kind>("user");
  const [ref, setRef] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const look = useMutation({ mutationFn: () => api.post<Lookup>(`${base}/consents/lookup`, { subjectKind: kind, subjectRef: ref.trim() }), onError: (e) => setMsg({ tone: "error", text: errText(e) }), onSuccess: () => setMsg(null) });
  const receipt = useMutation({
    mutationFn: () => api.post<{ receipt: string }>(`${base}/consents/receipt`, { subjectKind: kind, subjectRef: ref.trim() }),
    onSuccess: (r) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([r.receipt], { type: "text/plain" }));
      a.download = "consent-receipt.jws.txt"; a.click(); URL.revokeObjectURL(a.href);
    },
    onError: (e) => setMsg({ tone: "error", text: errText(e) }),
  });
  const [wsite, setWsite] = useState("");
  const withdraw = useMutation({
    mutationFn: () => api.post(`${base}/consents/withdraw`, { websiteId: wsite || sites[0]?.id, subjectKind: kind, subjectRef: ref.trim() }),
    onSuccess: () => { setMsg({ tone: "success", text: "Consent withdrawn for every purpose this person had agreed to." }); look.mutate(); onChange(); },
    onError: (e) => setMsg({ tone: "error", text: errText(e) }),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (ref.trim()) look.mutate(); };
  const r = look.data;
  return (
    <Section title="Find a person" description="Use the ID your systems give the person (for a signed-in user) or the banner’s visitor ID. Don’t type email addresses unless that is the ID you use.">
      <form onSubmit={submit} className="grid items-end gap-3 md:grid-cols-[200px_1fr_auto]" autoComplete="off">
        <SelectField label="Kind of ID" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          <option value="user">Signed-in user ID</option>
          <option value="visitor">Visitor ID (from the banner)</option>
        </SelectField>
        <TextField label="Person’s ID" name="consent-subject-ref" placeholder="e.g. cust-10442" value={ref} maxLength={200} onChange={(e) => setRef(e.target.value)} {...noFill} />
        <Button type="submit" disabled={!ref.trim() || look.isPending}>{look.isPending ? "Searching…" : "Search"}</Button>
      </form>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {r && !r.found && <Notice tone="info">No consent records for this ID. Check the kind of ID and the spelling.</Notice>}
      {r?.found && (
        <div className="flex flex-col gap-4">
          <Table caption="This person’s current consent" head={["Purpose", "Now", "Wording", "Since"]}>
            {r.consents.map((c) => (
              <tr key={c.purpose}><td>{c.purposeName}</td><td><Status s={c.status} /></td><td>v{c.version}</td><td>{when(c.updatedAt)}{c.expiresAt && <span className="block text-xs text-muted">Expires {when(c.expiresAt)}</span>}</td></tr>
            ))}
          </Table>
          <div className="flex flex-wrap items-end gap-2">
            <Button variant="secondary" disabled={receipt.isPending} onClick={() => receipt.mutate()}>Download signed receipt</Button>
            {write && r.consents.some((c) => c.status === "granted") && <>
              {sites.length > 1 && (
                <SelectField label="Withdraw on" hideLabel value={wsite} onChange={(e) => setWsite(e.target.value)}>
                  {sites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </SelectField>
              )}
              <Button variant="danger" disabled={withdraw.isPending} onClick={() => { if (window.confirm("Withdraw this person’s consent for every purpose? This is recorded and can’t be undone; they can agree again later.")) withdraw.mutate(); }}>Withdraw all consent</Button>
            </>}
          </div>
          <details className="rounded-lg border border-rule p-3">
            <summary className="cursor-pointer text-sm font-semibold">Full history ({r.history.length})</summary>
            <div className="mt-3">
              <Table caption="Every decision this person made" head={["When", "Purpose", "Choice", "How", "Website", "Record"]}>
                {r.history.map((h) => (
                  <tr key={h.id}><td className="whitespace-nowrap">{when(h.occurredAt)}</td><td>{h.purposeName} <span className="text-xs text-muted">v{h.version}</span></td><td><Status s={h.action} /></td><td>{METHOD[h.method] ?? h.method}</td><td>{h.website}</td><td className="font-mono text-xs">#{h.seq}</td></tr>
                ))}
              </Table>
            </div>
          </details>
        </div>
      )}
    </Section>
  );
}

function RecordDecision({ base, sites, purposes, onDone }: { base: string; sites: Website[]; purposes: Purpose[]; onDone: () => void }) {
  const [websiteId, setWebsiteId] = useState("");
  const [kind, setKind] = useState<Kind>("user");
  const [ref, setRef] = useState("");
  const [choice, setChoice] = useState<Record<string, "" | "grant" | "deny">>({});
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const decisions = Object.entries(choice).filter(([, a]) => a).map(([purpose, action]) => ({ purpose, action }));
  const save = useMutation({
    mutationFn: () => api.post<{ recorded: unknown[] }>(`${base}/consents`, { websiteId: websiteId || sites[0]?.id, subjectKind: kind, subjectRef: ref.trim(), decisions }),
    onSuccess: (r) => { setMsg({ tone: "success", text: `Recorded ${r.recorded.length} decision${r.recorded.length === 1 ? "" : "s"}.` }); setChoice({}); onDone(); },
    onError: (e) => setMsg({ tone: "error", text: errText(e) }),
  });
  return (
    <Section title="Record a decision by hand" description="For consent given outside the website, for example on a signed form or over the phone. It’s recorded as coming from your team, with your name in the activity log.">
      <form className="flex flex-col gap-4" autoComplete="off" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="grid gap-3 md:grid-cols-3">
          <SelectField label="Website" value={websiteId} onChange={(e) => setWebsiteId(e.target.value)}>
            {sites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </SelectField>
          <SelectField label="Kind of ID" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="user">Signed-in user ID</option>
            <option value="visitor">Visitor ID</option>
          </SelectField>
          <TextField label="Person’s ID" name="consent-record-ref" value={ref} maxLength={200} onChange={(e) => setRef(e.target.value)} {...noFill} />
        </div>
        {purposes.length === 0 ? <Notice tone="info">Add a purpose below first.</Notice> : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold">Decision for each purpose</legend>
            {purposes.map((p) => (
              <div key={p.key} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule px-3 py-2">
                <span className="text-sm"><strong>{p.name}</strong>{p.isEssential && <span className="text-muted"> · needed for the service</span>}</span>
                <div className="flex gap-4 text-sm" role="radiogroup" aria-label={p.name}>
                  {([["", "No change"], ["grant", "Agreed"], ["deny", "Said no"]] as const).map(([v, l]) => (
                    <label key={v} className="flex items-center gap-1.5">
                      <input type="radio" name={`d-${p.key}`} checked={(choice[p.key] ?? "") === v} disabled={p.isEssential && v === "deny"} onChange={() => setChoice({ ...choice, [p.key]: v })} />{l}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </fieldset>
        )}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <div><Button type="submit" disabled={save.isPending || !ref.trim() || !decisions.length || !sites.length}>{save.isPending ? "Saving…" : "Record decision"}</Button></div>
      </form>
    </Section>
  );
}

const emptyPurpose = { key: "", name: "", description: "", legalBasis: "consent", isEssential: false, text: "", noticeUrl: "" };

function Purposes({ base, orgId, purposes, manage }: { base: string; orgId: string; purposes: ReturnType<typeof useQuery<Purpose[]>>; manage: boolean }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState(emptyPurpose);
  const [wording, setWording] = useState<{ key: string; text: string; noticeUrl: string } | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const done = (text: string) => { setMsg({ tone: "success", text }); void qc.invalidateQueries({ queryKey: ["consent-purposes", orgId] }); };
  const create = useMutation({
    mutationFn: () => api.post(`${base}/consent-purposes`, { ...f, key: f.key.trim(), name: f.name.trim(), description: f.description.trim(), text: f.text.trim(), noticeUrl: f.noticeUrl.trim() || null }),
    onSuccess: () => { setAdding(false); setF(emptyPurpose); done("Purpose added. The banner shows it from the next page load."); },
    onError: (e) => setMsg({ tone: "error", text: errText(e) }),
  });
  const status = useMutation({
    mutationFn: (p: Purpose) => api.patch(`${base}/consent-purposes/${p.key}`, { status: p.status === "active" ? "archived" : "active" }),
    onSuccess: () => done("Saved."), onError: (e) => setMsg({ tone: "error", text: errText(e) }),
  });
  const publish = useMutation({
    mutationFn: () => api.post(`${base}/consent-purposes/${wording!.key}/versions`, { text: wording!.text.trim(), noticeUrl: wording!.noticeUrl.trim() || null }),
    onSuccess: () => { setWording(null); done("New wording published. People who agreed to the old wording keep that record; the banner can ask them again."); },
    onError: (e) => setMsg({ tone: "error", text: errText(e) }),
  });
  const area = "rounded-lg border border-rule bg-surface px-3 py-2 text-sm";
  return (
    <Section title="Purposes" description="What you ask consent for. Each purpose has versioned wording, so every record shows exactly what the person saw."
      actions={manage && !adding ? <Button variant="secondary" onClick={() => { setAdding(true); setMsg(null); }}>Add purpose</Button> : undefined}>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {purposes.isLoading ? <p className="text-sm text-muted">Loading…</p> : purposes.isError ? <Notice tone="error">{errText(purposes.error)}</Notice> : (
        <ul className="divide-y divide-rule">
          {purposes.data?.map((p) => (
            <li key={p.key} className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{p.name} <span className="font-mono text-xs font-normal text-muted">{p.key}</span></p>
                  <p className="text-sm text-muted">{BASIS[p.legalBasis] ?? p.legalBasis}{p.isEssential ? " · needed for the service" : ""}{p.currentVersion ? ` · wording v${p.currentVersion.version}` : ""}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={p.status === "active" ? "notary" : "neutral"}>{p.status === "active" ? "Active" : "Archived"}</Badge>
                  {manage && <>
                    <Button variant="quiet" onClick={() => setWording({ key: p.key, text: p.currentVersion?.text ?? "", noticeUrl: p.currentVersion?.noticeUrl ?? "" })}>Change wording</Button>
                    <Button variant="quiet" disabled={status.isPending} onClick={() => status.mutate(p)}>{p.status === "active" ? "Archive" : "Restore"}</Button>
                  </>}
                </div>
              </div>
              {wording?.key === p.key && (
                <form className="flex flex-col gap-3 rounded-lg border border-rule bg-paper p-3" onSubmit={(e) => { e.preventDefault(); publish.mutate(); }}>
                  <label className="flex flex-col gap-1.5 text-sm font-semibold">What people see
                    <textarea className={area} rows={3} value={wording.text} maxLength={10000} onChange={(e) => setWording({ ...wording, text: e.target.value })} />
                  </label>
                  <TextField label="Link to more detail (optional)" placeholder="https://" value={wording.noticeUrl} onChange={(e) => setWording({ ...wording, noticeUrl: e.target.value })} />
                  <div className="flex gap-2"><Button type="submit" disabled={publish.isPending || wording.text.trim().length < 10}>Publish new wording</Button><Button variant="quiet" onClick={() => setWording(null)}>Cancel</Button></div>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
      {manage && adding && (
        <form className="flex flex-col gap-3 rounded-lg border border-rule bg-paper p-4" autoComplete="off" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <div className="grid gap-3 md:grid-cols-2">
            <TextField label="Name" placeholder="Email offers" value={f.name} maxLength={80} required onChange={(e) => setF({ ...f, name: e.target.value, key: f.key || "" })} {...noFill} />
            <TextField label="Short code" placeholder="email_offers" value={f.key} maxLength={40} required pattern="[a-z][a-z0-9_]{1,39}"
              hint="Lowercase letters, digits and _ ; used by your systems and can’t be changed later" onChange={(e) => setF({ ...f, key: e.target.value.toLowerCase() })} {...noFill} />
            <SelectField label="Legal basis" value={f.legalBasis} onChange={(e) => setF({ ...f, legalBasis: e.target.value })}>
              {Object.entries(BASIS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </SelectField>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={f.isEssential} onChange={(e) => setF({ ...f, isEssential: e.target.checked })} />Needed for the service (people can’t refuse it)</label>
          </div>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Description for your team
            <textarea className={area} rows={2} value={f.description} maxLength={1000} required onChange={(e) => setF({ ...f, description: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">What people see when asked
            <textarea className={area} rows={3} value={f.text} maxLength={10000} required minLength={10} onChange={(e) => setF({ ...f, text: e.target.value })} />
          </label>
          <TextField label="Link to more detail (optional)" placeholder="https://" value={f.noticeUrl} onChange={(e) => setF({ ...f, noticeUrl: e.target.value })} />
          <div className="flex gap-2"><Button type="submit" disabled={create.isPending}>{create.isPending ? "Adding…" : "Add purpose"}</Button><Button variant="quiet" onClick={() => setAdding(false)}>Cancel</Button></div>
        </form>
      )}
    </Section>
  );
}
