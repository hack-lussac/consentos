import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Empty, Notice, SelectField, Table, TextField } from "../components/ui";
import { api } from "../lib/api";
import { errorText, Panel, TextArea } from "./dpdp-readiness";
import { CATEGORY, day, downloadReport, esc, fromIso, toIso, useMembers } from "./records";

type Action = { title: string; owner: string | null; dueAt: string | null; done: boolean };
type Risk = {
  id: string; title: string; description: string; category: string; likelihood: number; impact: number; score: number; treatment: string; mitigation: string;
  owner: string | null; ownerName: string | null; status: string; activityId: string | null; activityName: string | null; residualLikelihood: number | null; residualImpact: number | null;
  dueAt: string | null; reviewAt: string | null; source: string; actions: Action[];
  acceptanceNote: string | null; acceptedAt: string | null; acceptedByName: string | null;
};
type Form = Omit<Risk, "id" | "score" | "ownerName" | "activityName" | "source" | "acceptedAt" | "acceptedByName"> & { id?: string; due: string; review: string };
type Suggestion = { ref: string; title: string; description: string; likelihood: number; impact: number; why: string };

export const LIKELIHOOD = ["", "Rare", "Unlikely", "Possible", "Likely", "Almost certain"];
export const IMPACT = ["", "Minor", "Limited", "Significant", "Serious", "Severe"];
const LEVEL = (s: number): [string, "danger" | "caution" | "notary"] => (s >= 15 ? ["High", "danger"] : s >= 8 ? ["Medium", "caution"] : ["Low", "notary"]);
const TREAT: Record<string, string> = { MITIGATE: "Reduce it", ACCEPT: "Accept it", TRANSFER: "Pass it on (insurance, contract)", AVOID: "Stop doing it" };
const STATUS: Record<string, string> = { OPEN: "Open", IN_TREATMENT: "Being handled", ACCEPTED: "Accepted", CLOSED: "Closed" };
const blank = (): Form => ({ title: "", description: "", category: "DATA_BREACH", likelihood: 3, impact: 3, treatment: "MITIGATE", mitigation: "", owner: null, status: "OPEN",
  activityId: null, residualLikelihood: null, residualImpact: null, dueAt: null, reviewAt: null, actions: [], acceptanceNote: null, due: "", review: "" });
const cellTone = (s: number) => (s >= 15 ? "bg-danger/25" : s >= 8 ? "bg-caution/25" : "bg-notary/15");

export function RecordsRisksTab({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/records`;
  const risks = useQuery({ queryKey: ["records-risks", orgId], queryFn: () => api.get<{ data: Risk[] }>(`${base}/risks`).then((r) => r.data) });
  const sugg = useQuery({ queryKey: ["records-risk-suggestions", orgId], queryFn: () => api.get<{ data: Suggestion[] }>(`${base}/risks/suggestions`).then((r) => r.data) });
  const acts = useQuery({ queryKey: ["records-activities", orgId], queryFn: () => api.get<{ data: { id: string; name: string }[] }>(`${base}/activities`).then((r) => r.data) });
  const members = useMembers(orgId);
  const [form, setForm] = useState<Form | null>(null);
  const [view, setView] = useState<"before" | "after">("before");
  const [cell, setCell] = useState<[number, number] | null>(null);
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = () => Promise.all(["records-risks", "records-risk-suggestions", "records-overview", "records-activities"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] })));
  const fail = (e: unknown) => setFlash({ tone: "error", text: errorText(e) });
  const save = useMutation({
    mutationFn: (f: Form) => {
      const body = { title: f.title, description: f.description, category: f.category, likelihood: f.likelihood, impact: f.impact, treatment: f.treatment, mitigation: f.mitigation,
        owner: f.owner, status: f.status, activityId: f.activityId, residualLikelihood: f.residualLikelihood, residualImpact: f.residualImpact,
        dueAt: toIso(f.due), reviewAt: toIso(f.review), actions: f.actions.filter((a) => a.title.trim()),
        acceptanceNote: f.status === "ACCEPTED" ? f.acceptanceNote : null };
      return f.id ? api.request("PUT", `${base}/risks/${f.id}`, body) : api.post(`${base}/risks`, body);
    },
    onSuccess: async () => { await refresh(); setForm(null); setFlash({ tone: "success", text: "Risk saved." }); },
    onError: fail,
  });
  const accept = useMutation({ mutationFn: (ref: string) => api.post(`${base}/risks/suggestions`, { ref }), onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Added to the register." }); }, onError: fail });
  const open = (risks.data ?? []).filter((r) => r.status === "OPEN" || r.status === "IN_TREATMENT");
  const pos = (r: Risk): [number, number] => (view === "after" && r.residualLikelihood && r.residualImpact ? [r.residualLikelihood, r.residualImpact] : [r.likelihood, r.impact]);
  const shown = (risks.data ?? []).filter((r) => !cell || (pos(r)[0] === cell[0] && pos(r)[1] === cell[1] && (r.status === "OPEN" || r.status === "IN_TREATMENT")));
  const f = form;
  const setF = (p: Partial<Form>) => f && setForm({ ...f, ...p });
  const report = () => downloadReport("Privacy risk register", `<table><tr><th>Risk</th><th>Type</th><th>Before</th><th>After measures</th><th>What we do</th><th>Owner</th><th>Status</th><th>Due</th></tr>${
    (risks.data ?? []).map((r) => `<tr><td><strong>${esc(r.title)}</strong><br>${esc(r.description)}</td><td>${esc(CATEGORY[r.category] ?? r.category)}</td><td>${LEVEL(r.score)[0]} (${r.score})</td><td>${
      r.residualLikelihood && r.residualImpact ? `${LEVEL(r.residualLikelihood * r.residualImpact)[0]} (${r.residualLikelihood * r.residualImpact})` : "–"}</td><td>${esc(TREAT[r.treatment])}: ${esc(r.mitigation)}${
      r.actions.length ? `<br>${r.actions.map((a) => `${a.done ? "✓" : "☐"} ${esc(a.title)}`).join("<br>")}` : ""}</td><td>${esc(r.ownerName ?? "–")}</td><td>${esc(STATUS[r.status])}</td><td>${esc(day(r.dueAt))}</td></tr>`).join("")}</table>`, "risk-register.html");

  return (
    <div className="flex flex-col gap-5">
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {manage && <div className="flex flex-wrap gap-2"><Button onClick={() => setForm(blank())}>Add a risk</Button><Button variant="secondary" onClick={report}>Download report</Button></div>}

      <Panel title="Risk map" description="Each square counts open risks. Darker means more serious. Click a square to list its risks."
        actions={<SelectField label="Show" hideLabel value={view} onChange={(e) => setView(e.target.value as "before" | "after")}><option value="before">Before measures</option><option value="after">After measures</option></SelectField>}>
        <div className="overflow-x-auto">
          <table className="border-separate border-spacing-1 text-center text-xs" aria-label="Risk map: likelihood by impact">
            <tbody>
              {[5, 4, 3, 2, 1].map((l) => (
                <tr key={l}>
                  <th scope="row" className="pr-2 text-right font-normal text-muted">{LIKELIHOOD[l]}</th>
                  {[1, 2, 3, 4, 5].map((i) => {
                    const n = open.filter((r) => pos(r)[0] === l && pos(r)[1] === i).length;
                    const active = cell?.[0] === l && cell?.[1] === i;
                    return (
                      <td key={i}>
                        <button type="button" aria-label={`${LIKELIHOOD[l]}, ${IMPACT[i]}: ${n} risks`} onClick={() => setCell(active ? null : [l, i])}
                          className={`h-12 w-16 rounded-md text-sm font-semibold ${cellTone(l * i)} ${active ? "ring-2 ring-ink" : ""}`}>{n || ""}</button>
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr><td />{[1, 2, 3, 4, 5].map((i) => <td key={i} className="text-muted">{IMPACT[i]}</td>)}</tr>
            </tbody>
          </table>
          <p className="mt-1 text-xs text-muted">Up: more likely. Right: more serious for people.{cell && <> Showing {LIKELIHOOD[cell[0]]} × {IMPACT[cell[1]]}. <button type="button" className="underline" onClick={() => setCell(null)}>Show all</button></>}</p>
        </div>
      </Panel>

      {manage && !!sugg.data?.length && (
        <Panel title="Risks ANTIMORA spotted" description="From your scans, data list, deep reviews and breaches.">
          <ul className="flex flex-col divide-y divide-rule">
            {sugg.data.map((s) => (
              <li key={s.ref} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <span><strong>{s.title}</strong> <Badge tone={LEVEL(s.likelihood * s.impact)[1]}>{LEVEL(s.likelihood * s.impact)[0]}</Badge><span className="block text-muted">{s.description}</span><span className="block text-xs text-muted">{s.why}</span></span>
                <Button variant="secondary" disabled={accept.isPending} onClick={() => accept.mutate(s.ref)}>Add</Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {f && (
        <Panel title={f.id ? `Edit “${f.title}”` : "New risk"} description="Describe the harm to people, not to the company.">
          <div className="grid gap-4 md:grid-cols-2">
            <TextField label="Risk" value={f.title} maxLength={180} onChange={(e) => setF({ title: e.target.value })} hint="e.g. Customer data leaks from the order database" />
            <SelectField label="Type" value={f.category} onChange={(e) => setF({ category: e.target.value })}>{Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
            <div className="md:col-span-2"><TextArea label="What could happen to people" value={f.description} maxLength={3000} rows={2} onChange={(v) => setF({ description: v })} /></div>
            <SelectField label="How likely" value={f.likelihood} onChange={(e) => setF({ likelihood: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {LIKELIHOOD[n]}</option>)}</SelectField>
            <SelectField label="How serious" value={f.impact} onChange={(e) => setF({ impact: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {IMPACT[n]}</option>)}</SelectField>
            <SelectField label="What you do about it" value={f.treatment} onChange={(e) => setF({ treatment: e.target.value })}>{Object.entries(TREAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
            <SelectField label="Which use of data" value={f.activityId ?? ""} onChange={(e) => setF({ activityId: e.target.value || null })}>
              <option value="">Not linked</option>{acts.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </SelectField>
            <div className="md:col-span-2"><TextArea label="Measures" value={f.mitigation} maxLength={3000} rows={2} onChange={(v) => setF({ mitigation: v })} /></div>
            <SelectField label="Likely after measures" value={f.residualLikelihood ?? ""} onChange={(e) => setF({ residualLikelihood: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Not assessed</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {LIKELIHOOD[n]}</option>)}
            </SelectField>
            <SelectField label="Serious after measures" value={f.residualImpact ?? ""} onChange={(e) => setF({ residualImpact: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Not assessed</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {IMPACT[n]}</option>)}
            </SelectField>
            <SelectField label="Owner" value={f.owner ?? ""} onChange={(e) => setF({ owner: e.target.value || null })}>
              <option value="">Nobody yet</option>{members.data?.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
            </SelectField>
            <SelectField label="Status" value={f.status} onChange={(e) => setF({ status: e.target.value })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
            {f.status === "ACCEPTED" && (
              <div className="md:col-span-2"><TextArea label="Why is this risk accepted?" value={f.acceptanceNote ?? ""} maxLength={2000} rows={2} onChange={(v) => setF({ acceptanceNote: v })} /></div>
            )}
            <TextField label="Measures done by" type="date" value={f.due} onChange={(e) => setF({ due: e.target.value })} />
            <TextField label="Look at it again on" type="date" value={f.review} onChange={(e) => setF({ review: e.target.value })} hint="Default: 3 months for high risks, 6 otherwise" />
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Action plan</legend>
            {f.actions.map((a, i) => (
              <div key={i} className="mb-2 grid items-end gap-2 md:grid-cols-[auto_1.6fr_1fr_1fr_auto]">
                <label className="flex items-center gap-1 pb-2 text-sm"><input type="checkbox" checked={a.done} onChange={(e) => setF({ actions: f.actions.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)) })} />Done</label>
                <TextField label="Action" value={a.title} maxLength={200} onChange={(e) => setF({ actions: f.actions.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
                <SelectField label="Who" value={a.owner ?? ""} onChange={(e) => setF({ actions: f.actions.map((x, j) => (j === i ? { ...x, owner: e.target.value || null } : x)) })}>
                  <option value="">–</option>{members.data?.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
                </SelectField>
                <TextField label="By" type="date" value={fromIso(a.dueAt)} onChange={(e) => setF({ actions: f.actions.map((x, j) => (j === i ? { ...x, dueAt: toIso(e.target.value) } : x)) })} />
                <Button variant="quiet" onClick={() => setF({ actions: f.actions.filter((_, j) => j !== i) })}>Remove</Button>
              </div>
            ))}
            <Button variant="secondary" onClick={() => setF({ actions: [...f.actions, { title: "", owner: null, dueAt: null, done: false }] })}>Add action</Button>
          </fieldset>
          <div className="flex gap-2"><Button onClick={() => save.mutate(f)} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save risk"}</Button><Button variant="quiet" onClick={() => setForm(null)}>Cancel</Button></div>
        </Panel>
      )}

      {risks.isError && <Notice tone="error">{errorText(risks.error)}</Notice>}
      {risks.data && !risks.data.length ? <Empty title="No risks written down yet">Add the ones ANTIMORA spotted above, or your own.</Empty> : risks.data && (
        <Table caption="Risk register" head={["Risk", "Before", "After", "Owner", "Status", "Due", ""]}>
          {shown.map((r) => {
            const after = r.residualLikelihood && r.residualImpact ? r.residualLikelihood * r.residualImpact : null;
            const done = r.actions.filter((a) => a.done).length;
            const late = r.dueAt && new Date(r.dueAt) < new Date() && r.status !== "CLOSED";
            return (
              <tr key={r.id}>
                <td><p className="font-semibold">{r.title}</p><p className="text-xs text-muted">{CATEGORY[r.category] ?? r.category}{r.activityName ? ` · ${r.activityName}` : ""}{r.actions.length ? ` · ${done}/${r.actions.length} actions done` : ""}</p></td>
                <td><Badge tone={LEVEL(r.score)[1]}>{LEVEL(r.score)[0]} {r.score}</Badge></td>
                <td>{after ? <Badge tone={LEVEL(after)[1]}>{LEVEL(after)[0]} {after}</Badge> : <span className="text-xs text-muted">–</span>}</td>
                <td className="text-sm">{r.ownerName ?? "–"}</td>
                <td className="text-sm">{STATUS[r.status] ?? r.status}{r.status === "ACCEPTED" && r.acceptedByName && <div className="text-xs text-ink-soft">Accepted by {r.acceptedByName}{r.acceptedAt ? ` on ${day(r.acceptedAt)}` : ""}</div>}</td>
                <td className={`text-sm ${late ? "font-semibold text-danger" : ""}`}>{day(r.dueAt)}</td>
                <td>{manage && <Button variant="quiet" onClick={() => setForm({ ...r, due: fromIso(r.dueAt), review: fromIso(r.reviewAt) })}>Edit</Button>}</td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
}
