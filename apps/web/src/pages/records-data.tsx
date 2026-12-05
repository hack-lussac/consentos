import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Empty, Notice, SelectField, Table, TextField } from "../components/ui";
import { api } from "../lib/api";
import { errorText, Panel, TextArea } from "./dpdp-readiness";
import { BASIS, FLAG_LABEL, day, downloadReport, esc, fromIso, splitList, toIso, useCatalog, useMembers } from "./records";

type Vendor = { name: string; role: "PROCESSOR" | "RECIPIENT"; country: string; contract: boolean };
type Activity = {
  id: string; name: string; purpose: string; lawfulBasis: string; dataSubjects: string[]; personalData: string[]; recipients: string[]; transfers: string | null;
  retention: string | null; securityMeasures: string[]; owner: string | null; ownerName: string | null; status: string; systems: string[]; vendors: Vendor[];
  flags: Record<string, boolean>; source: string; version: number; reviewAt: string | null; reviewedAt: string | null; openRisks: number; dpiaStatus: string | null;
  dpiaNeed: { result: "REQUIRED" | "RECOMMENDED" | "NOT_NEEDED"; reasons: string[] };
};
type Form = Omit<Activity, "id" | "ownerName" | "source" | "version" | "reviewedAt" | "openRisks" | "dpiaStatus" | "dpiaNeed" | "dataSubjects" | "personalData" | "recipients" | "systems" | "securityMeasures"> & {
  id?: string; dataSubjects: string; personalData: string; recipients: string; systems: string; securityMeasures: string; note: string; reviewDate: string;
};
type Suggestion = { ref: string; name: string; purpose: string; why: string; personalData: string[] };
type DataMap = { systems: { name: string; activities: string[]; data: string[] }[]; vendors: { name: string; country: string; contract: boolean; activities: string[]; data: string[] }[];
  countries: { country: string; vendors: string[] }[]; withoutContract: string[] };

const STATUS: Record<string, [string, "notary" | "caution" | "neutral"]> = { ACTIVE: ["In use", "notary"], DRAFT: ["Draft", "caution"], UNDER_REVIEW: ["Being reviewed", "caution"], ARCHIVED: ["Stopped", "neutral"] };
const NEED: Record<string, [string, "danger" | "caution" | "neutral"]> = { REQUIRED: ["Deep review needed", "danger"], RECOMMENDED: ["Deep review advised", "caution"], NOT_NEEDED: ["No deep review needed", "neutral"] };
const empty = (): Form => ({ name: "", purpose: "", lawfulBasis: "CONSENT", dataSubjects: "", personalData: "", recipients: "", transfers: null, retention: "", securityMeasures: "",
  owner: null, status: "DRAFT", systems: "", vendors: [], flags: {}, reviewAt: null, note: "", reviewDate: "" });
const toForm = (a: Activity): Form => ({ ...a, dataSubjects: a.dataSubjects.join(", "), personalData: a.personalData.join(", "), recipients: a.recipients.join(", "),
  systems: a.systems.join(", "), securityMeasures: a.securityMeasures.join(", "), note: "", reviewDate: fromIso(a.reviewAt), retention: a.retention ?? "" });

export function RecordsDataTab({ orgId, manage, onDpia }: { orgId: string; manage: boolean; onDpia: () => void }) {
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/records`;
  const list = useQuery({ queryKey: ["records-activities", orgId], queryFn: () => api.get<{ data: Activity[] }>(`${base}/activities`).then((r) => r.data) });
  const sugg = useQuery({ queryKey: ["records-suggestions", orgId], queryFn: () => api.get<{ data: Suggestion[] }>(`${base}/activities/suggestions`).then((r) => r.data) });
  const map = useQuery({ queryKey: ["records-map", orgId], queryFn: () => api.get<DataMap>(`${base}/data-map`) });
  const catalog = useCatalog(orgId);
  const members = useMembers(orgId);
  const [form, setForm] = useState<Form | null>(null);
  const [tpl, setTpl] = useState<{ industry: string; keys: string[] } | null>(null);
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = () => Promise.all(["records-activities", "records-suggestions", "records-map", "records-overview"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] })));
  const fail = (e: unknown) => setFlash({ tone: "error", text: errorText(e) });
  const save = useMutation({
    mutationFn: (f: Form) => {
      const body = { name: f.name, purpose: f.purpose, lawfulBasis: f.lawfulBasis, dataSubjects: splitList(f.dataSubjects), personalData: splitList(f.personalData), recipients: splitList(f.recipients),
        transfers: f.transfers || null, retention: f.retention || null, securityMeasures: splitList(f.securityMeasures), owner: f.owner || null, status: f.status, systems: splitList(f.systems),
        vendors: f.vendors.filter((v) => v.name.trim()), flags: f.flags, reviewAt: toIso(f.reviewDate), note: f.note };
      return f.id ? api.request("PUT", `${base}/activities/${f.id}`, body) : api.post(`${base}/activities`, body);
    },
    onSuccess: async () => { await refresh(); setForm(null); setFlash({ tone: "success", text: "Saved. Earlier versions are kept." }); },
    onError: fail,
  });
  const reviewed = useMutation({ mutationFn: (id: string) => api.post(`${base}/activities/${id}/reviewed`), onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Marked as reviewed. Next review in a year." }); }, onError: fail });
  const addSugg = useMutation({ mutationFn: (ref: string) => api.post(`${base}/activities/suggestions`, { ref }), onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Added as a draft. Open it to check the details." }); }, onError: fail });
  const applyTpl = useMutation({
    mutationFn: () => api.post<{ created: string[]; skipped: number }>(`${base}/activities/templates`, tpl),
    onSuccess: async (r) => { await refresh(); setTpl(null); setFlash({ tone: "success", text: `${r.created.length} entries added as drafts${r.skipped ? ` (${r.skipped} were already there)` : ""}. Check each one and mark it "In use".` }); },
    onError: fail,
  });
  const csv = async () => {
    try {
      const blob = await api.getBlob(`${base}/activities/export.csv`);
      const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "data-list.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { fail(e); }
  };
  const report = () => {
    const rows = (list.data ?? []).filter((a) => a.status !== "ARCHIVED");
    downloadReport("Records of processing (data list)", rows.map((a) => `<h2>${esc(a.name)}</h2><table>
      <tr><th>Purpose</th><td>${esc(a.purpose)}</td></tr><tr><th>Legal basis</th><td>${esc(BASIS[a.lawfulBasis] ?? a.lawfulBasis)}</td></tr>
      <tr><th>People</th><td>${esc(a.dataSubjects.join(", "))}</td></tr><tr><th>Personal data</th><td>${esc(a.personalData.join(", "))}</td></tr>
      <tr><th>Systems</th><td>${esc(a.systems.join(", "))}</td></tr><tr><th>Vendors</th><td>${esc(a.vendors.map((v) => `${v.name} (${v.country || "country not known"}${v.contract ? ", contract" : ", NO contract"})`).join("; "))}</td></tr>
      <tr><th>Kept for</th><td>${esc(a.retention)}</td></tr><tr><th>Security</th><td>${esc(a.securityMeasures.join(", "))}</td></tr>
      <tr><th>High-risk signs</th><td>${esc(Object.keys(a.flags).map((k) => FLAG_LABEL[k] ?? k).join(", ") || "None")}</td></tr>
      <tr><th>Owner / status</th><td>${esc(a.ownerName ?? "–")} / ${esc(STATUS[a.status]?.[0] ?? a.status)}, version ${a.version}, next review ${esc(day(a.reviewAt))}</td></tr></table>`).join(""), "data-list.html");
  };
  const f = form;
  const setF = (p: Partial<Form>) => f && setForm({ ...f, ...p });

  return (
    <div className="flex flex-col gap-5">
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {manage && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setForm(empty())}>Add an entry</Button>
          <Button variant="secondary" onClick={() => setTpl({ industry: catalog.data?.industries[0]?.key ?? "ECOMMERCE", keys: [] })}>Start from a template</Button>
          <Button variant="secondary" onClick={csv}>Download CSV</Button>
          <Button variant="secondary" onClick={report}>Download report</Button>
        </div>
      )}

      {tpl && catalog.data && (
        <Panel title="Start from a template" description="Typical entries for your kind of business. They are added as drafts for you to check.">
          <SelectField label="Your business" value={tpl.industry} onChange={(e) => setTpl({ industry: e.target.value, keys: [] })}>
            {catalog.data.industries.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}
          </SelectField>
          <div className="grid gap-2 md:grid-cols-2">
            {catalog.data.industries.find((i) => i.key === tpl.industry)?.activities.map((x) => (
              <label key={x.key} className="flex items-start gap-2 rounded-lg border border-rule p-3 text-sm">
                <input type="checkbox" className="mt-0.5" checked={tpl.keys.includes(x.key)} onChange={(e) => setTpl({ ...tpl, keys: e.target.checked ? [...tpl.keys, x.key] : tpl.keys.filter((k) => k !== x.key) })} />
                <span><strong>{x.name}</strong><span className="block text-muted">{x.purpose}</span><span className="block text-xs text-muted">{x.personalData.join(", ")}</span></span>
              </label>
            ))}
          </div>
          <div className="flex gap-2"><Button disabled={!tpl.keys.length || applyTpl.isPending} onClick={() => applyTpl.mutate()}>Add {tpl.keys.length || ""} entries</Button><Button variant="quiet" onClick={() => setTpl(null)}>Cancel</Button></div>
        </Panel>
      )}

      {manage && !!sugg.data?.length && (
        <Panel title="ConsentOS found these" description="Uses of personal data ConsentOS already sees on your websites and in your requests. Add them with one click.">
          <ul className="flex flex-col divide-y divide-rule">
            {sugg.data.map((s) => (
              <li key={s.ref} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <span><strong>{s.name}</strong><span className="block text-muted">{s.why}</span></span>
                <Button variant="secondary" disabled={addSugg.isPending} onClick={() => addSugg.mutate(s.ref)}>Add</Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {f && (
        <Panel title={f.id ? `Edit “${f.name}”` : "New entry"} description="One entry for each use of personal data. Separate list items with commas.">
          <div className="grid gap-4 md:grid-cols-2">
            <TextField label="Name" value={f.name} maxLength={180} onChange={(e) => setF({ name: e.target.value })} hint="e.g. Orders and delivery" />
            <SelectField label="Why you're allowed to (legal basis)" value={f.lawfulBasis} onChange={(e) => setF({ lawfulBasis: e.target.value })}>
              {Object.entries(BASIS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </SelectField>
            <div className="md:col-span-2"><TextArea label="What it is for" value={f.purpose} maxLength={3000} onChange={(v) => setF({ purpose: v })} rows={2} /></div>
            <TextField label="Whose data" value={f.dataSubjects} onChange={(e) => setF({ dataSubjects: e.target.value })} hint="e.g. Customers, Website visitors" />
            <TextField label="Which personal data" value={f.personalData} onChange={(e) => setF({ personalData: e.target.value })} hint="e.g. Name, Email address, Delivery address" />
            <TextField label="Where it is kept (systems)" value={f.systems} onChange={(e) => setF({ systems: e.target.value })} hint="e.g. Shopify, Order database" />
            <TextField label="Who else receives it" value={f.recipients} onChange={(e) => setF({ recipients: e.target.value })} />
            <TextField label="How long it is kept" value={f.retention ?? ""} maxLength={1000} onChange={(e) => setF({ retention: e.target.value })} hint="e.g. 8 years after the order (tax records)" />
            <TextField label="How it is protected" value={f.securityMeasures} onChange={(e) => setF({ securityMeasures: e.target.value })} hint="e.g. Encryption, Access limited to staff" />
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Vendors that handle it</legend>
            {f.vendors.map((v, i) => (
              <div key={i} className="mb-2 grid items-end gap-2 md:grid-cols-[1.4fr_1fr_1fr_auto_auto]">
                <TextField label="Vendor" value={v.name} maxLength={120} onChange={(e) => setF({ vendors: f.vendors.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <SelectField label="Role" value={v.role} onChange={(e) => setF({ vendors: f.vendors.map((x, j) => (j === i ? { ...x, role: e.target.value as Vendor["role"] } : x)) })}>
                  <option value="PROCESSOR">Works for you (processor)</option><option value="RECIPIENT">Uses it for itself</option>
                </SelectField>
                <TextField label="Country" value={v.country} maxLength={60} placeholder="IN" onChange={(e) => setF({ vendors: f.vendors.map((x, j) => (j === i ? { ...x, country: e.target.value } : x)) })} />
                <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={v.contract} onChange={(e) => setF({ vendors: f.vendors.map((x, j) => (j === i ? { ...x, contract: e.target.checked } : x)) })} />Contract signed</label>
                <Button variant="quiet" onClick={() => setF({ vendors: f.vendors.filter((_, j) => j !== i) })}>Remove</Button>
              </div>
            ))}
            <Button variant="secondary" onClick={() => setF({ vendors: [...f.vendors, { name: "", role: "PROCESSOR", country: "IN", contract: false }] })}>Add vendor</Button>
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-sm font-semibold">Signs of high risk (they decide whether a deep review is needed)</legend>
            <div className="grid gap-1 md:grid-cols-2">
              {catalog.data?.screening.map((q) => (
                <label key={q.key} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5" checked={!!f.flags[q.key]} onChange={(e) => setF({ flags: { ...f.flags, [q.key]: e.target.checked } })} />{q.question}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-4 md:grid-cols-3">
            <SelectField label="Owner" value={f.owner ?? ""} onChange={(e) => setF({ owner: e.target.value || null })}>
              <option value="">Nobody yet</option>{members.data?.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
            </SelectField>
            <SelectField label="Status" value={f.status} onChange={(e) => setF({ status: e.target.value })}>
              {Object.entries(STATUS).map(([k, [v]]) => <option key={k} value={k}>{v}</option>)}
            </SelectField>
            <TextField label="Next review" type="date" value={f.reviewDate} onChange={(e) => setF({ reviewDate: e.target.value })} hint="Default: in a year" />
          </div>
          {f.id && <TextField label="What changed (kept with this version)" value={f.note} maxLength={1000} onChange={(e) => setF({ note: e.target.value })} />}
          <div className="flex gap-2"><Button onClick={() => save.mutate(f)} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</Button><Button variant="quiet" onClick={() => setForm(null)}>Cancel</Button></div>
        </Panel>
      )}

      {list.isError && <Notice tone="error">{errorText(list.error)}</Notice>}
      {list.data && !list.data.length ? <Empty title="Your data list is empty">Start from a template or add the uses ConsentOS found above.</Empty> : list.data && (
        <Table caption="Data list" head={["Use of data", "Personal data", "Legal basis", "Owner", "Status", "Deep review", ""]}>
          {list.data.map((a) => (
            <tr key={a.id}>
              <td><p className="font-semibold">{a.name}</p><p className="text-xs text-muted">{a.vendors.length} vendors{a.vendors.some((v) => !v.contract) ? " · contract missing" : ""} · v{a.version}{a.openRisks ? ` · ${a.openRisks} open risks` : ""}</p></td>
              <td className="max-w-64 text-sm">{a.personalData.slice(0, 4).join(", ")}{a.personalData.length > 4 ? ` +${a.personalData.length - 4}` : ""}</td>
              <td className="text-sm">{BASIS[a.lawfulBasis] ?? a.lawfulBasis}</td>
              <td className="text-sm">{a.ownerName ?? "–"}<span className="block text-xs text-muted">review {day(a.reviewAt)}</span></td>
              <td><Badge tone={STATUS[a.status]?.[1] ?? "neutral"}>{STATUS[a.status]?.[0] ?? a.status}</Badge></td>
              <td>{a.dpiaStatus === "APPROVED" ? <Badge tone="notary">Approved</Badge> : <Badge tone={NEED[a.dpiaNeed.result]![1]}>{NEED[a.dpiaNeed.result]![0]}</Badge>}
                {a.dpiaNeed.result !== "NOT_NEEDED" && a.dpiaStatus !== "APPROVED" && manage && <button type="button" className="block text-xs text-notary underline" onClick={onDpia}>Start one</button>}</td>
              <td className="whitespace-nowrap">{manage && <><Button variant="quiet" onClick={() => setForm(toForm(a))}>Edit</Button><Button variant="quiet" onClick={() => reviewed.mutate(a.id)}>Reviewed</Button></>}</td>
            </tr>
          ))}
        </Table>
      )}

      {map.data && (map.data.systems.length > 0 || map.data.vendors.length > 0) && (
        <Panel title="Data map" description="Where personal data lives and who handles it, built from the list above.">
          {map.data.withoutContract.length > 0 && <Notice tone="warning">No contract recorded with: {map.data.withoutContract.join(", ")}. Indian law requires a contract with every vendor that processes data for you (s.8(2)).</Notice>}
          <div className="grid gap-4 lg:grid-cols-3">
            <div><h3 className="mb-2 text-sm font-semibold">Systems</h3><ul className="flex flex-col gap-2">{map.data.systems.map((s) => (
              <li key={s.name} className="rounded-lg border border-rule p-3 text-sm"><strong>{s.name}</strong><span className="block text-muted">{s.activities.join(", ")}</span><span className="block text-xs text-muted">{s.data.join(", ")}</span></li>))}</ul></div>
            <div><h3 className="mb-2 text-sm font-semibold">Vendors</h3><ul className="flex flex-col gap-2">{map.data.vendors.map((v) => (
              <li key={v.name} className="rounded-lg border border-rule p-3 text-sm"><strong>{v.name}</strong> {!v.contract && <Badge tone="danger">no contract</Badge>}<span className="block text-muted">{v.country || "Country not known"} · {v.activities.join(", ")}</span></li>))}</ul></div>
            <div><h3 className="mb-2 text-sm font-semibold">Countries</h3><ul className="flex flex-col gap-2">{map.data.countries.map((c) => (
              <li key={c.country} className="rounded-lg border border-rule p-3 text-sm"><strong>{/^(IN|India)$/i.test(c.country) ? "India" : c.country}</strong>{!/^(IN|India)$/i.test(c.country) && <Badge tone="caution">outside India or unknown</Badge>}<span className="block text-muted">{c.vendors.join(", ")}</span></li>))}</ul></div>
          </div>
        </Panel>
      )}
    </div>
  );
}
