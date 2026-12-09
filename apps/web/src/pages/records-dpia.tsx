import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Empty, Notice, SelectField, Table, TextField } from "../components/ui";
import { api } from "../lib/api";
import { errorText, Panel, TextArea } from "./dpdp-readiness";
import { day, downloadReport, esc, useCatalog } from "./records";
import { IMPACT, LIKELIHOOD } from "./records-risks";
import { fmtDateTime } from "../lib/format";

type Row = { id: string; title: string; status: string; activityName: string | null; reviewDueAt: string | null; approvedAt: string | null; author: string | null; risks: number; updatedAt: string };
type DRisk = { description: string; likelihood: number; impact: number; mitigation: string; residualLikelihood?: number | null; residualImpact?: number | null; riskId?: string | null };
type Detail = {
  dpia: { id: string; title: string; status: string; activity_id: string | null; activity_name: string | null; screening: Record<string, boolean>; answers: Record<string, string>; risks: DRisk[];
    submitted_by_name: string | null; approved_by_name: string | null; author_name: string | null; approved_at: string | null; review_due_at: string | null; decision_comment: string };
  screeningResult: { result: string; reasons: string[] };
  history: { action: string; at: string; by: string | null; data: Record<string, unknown> }[];
};
const STATUS: Record<string, [string, "notary" | "caution" | "danger" | "neutral"]> = {
  DRAFT: ["Draft", "neutral"], IN_REVIEW: ["Waiting for approval", "caution"], APPROVED: ["Approved", "notary"], REQUIRES_ACTION: ["Sent back", "danger"], CLOSED: ["Closed", "neutral"],
};
const RESULT: Record<string, [string, "danger" | "caution" | "notary"]> = { REQUIRED: ["Needed", "danger"], RECOMMENDED: ["Advised", "caution"], NOT_NEEDED: ["Not needed", "notary"] };

export function RecordsDpiaTab({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/records`;
  const catalog = useCatalog(orgId);
  const list = useQuery({ queryKey: ["records-dpias", orgId], queryFn: () => api.get<{ data: Row[] }>(`${base}/dpias`).then((r) => r.data) });
  const acts = useQuery({ queryKey: ["records-activities", orgId], queryFn: () => api.get<{ data: { id: string; name: string; dpiaNeed: { result: string }; dpiaStatus: string | null }[] }>(`${base}/activities`).then((r) => r.data) });
  const [openId, setOpenId] = useState<string | null>(null);
  const detail = useQuery({ queryKey: ["records-dpia", orgId, openId], enabled: !!openId, queryFn: () => api.get<Detail>(`${base}/dpias/${openId}`) });
  const [draft, setDraft] = useState<{ title: string; screening: Record<string, boolean>; answers: Record<string, string>; risks: DRisk[] } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [newOne, setNewOne] = useState<{ title: string; activityId: string } | null>(null);
  const [comment, setComment] = useState("");
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  useEffect(() => {
    if (detail.data) { const d = detail.data.dpia; setDraft({ title: d.title, screening: d.screening ?? {}, answers: d.answers ?? {}, risks: d.risks ?? [] }); setDirty(false); }
  }, [detail.data]);
  const refresh = async () => { await Promise.all(["records-dpias", "records-dpia", "records-overview", "records-activities", "records-risks", "records-risk-suggestions"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] }))); };
  const fail = (e: unknown) => setFlash({ tone: "error", text: errorText(e) });
  const create = useMutation({
    mutationFn: () => api.post<{ id: string }>(`${base}/dpias`, { title: newOne!.title, activityId: newOne!.activityId || null }),
    onSuccess: async (r) => { await refresh(); setNewOne(null); setOpenId(r.id); setFlash({ tone: "success", text: "Started. Answers from the data list are filled in; check and complete them." }); },
    onError: fail,
  });
  const save = useMutation({ mutationFn: () => api.request("PUT", `${base}/dpias/${openId}`, draft), onSuccess: async () => { setDirty(false); await refresh(); setFlash({ tone: "success", text: "Draft saved." }); }, onError: fail });
  const act = useMutation({
    mutationFn: async (what: "submit" | "approve" | "return" | "reopen") => {
      if (what === "submit" && dirty) await api.request("PUT", `${base}/dpias/${openId}`, draft);
      return what === "submit" ? api.post(`${base}/dpias/${openId}/submit`) : what === "reopen" ? api.post(`${base}/dpias/${openId}/reopen`)
        : api.post(`${base}/dpias/${openId}/decision`, { approve: what === "approve", comment });
    },
    onSuccess: async (_r, what) => { setComment(""); await refresh(); setFlash({ tone: "success", text: { submit: "Sent for approval. Someone else must approve it.", approve: "Approved. It will come up for review in a year.", return: "Sent back to the author.", reopen: "Reopened as a draft for review." }[what] }); },
    onError: fail,
  });
  const toRegister = useMutation({ mutationFn: (i: number) => api.post(`${base}/dpias/${openId}/risks/${i}/register`), onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Added to the risk register." }); }, onError: fail });
  const d = detail.data?.dpia;
  const editable = manage && !!d && (d.status === "DRAFT" || d.status === "REQUIRES_ACTION");
  const set = (p: Partial<NonNullable<typeof draft>>) => { if (draft) { setDraft({ ...draft, ...p }); setDirty(true); } };
  const sections = catalog.data?.dpiaSections ?? [];
  const report = () => {
    if (!d || !draft) return;
    downloadReport(`DPIA: ${d.title}`, `<p>Use of data: ${esc(d.activity_name ?? "–")} · Status: ${esc(STATUS[d.status]?.[0])} · Author: ${esc(d.author_name)} · Approved by: ${esc(d.approved_by_name ?? "–")} ${d.approved_at ? `on ${esc(day(d.approved_at))}` : ""}</p>
      <h2>Screening: ${esc(RESULT[detail.data!.screeningResult.result]?.[0])}</h2><ul>${detail.data!.screeningResult.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
      ${sections.filter((s) => s.questions.length).map((s) => `<h2>${esc(s.title)}</h2>${s.questions.map((q) => `<p><strong>${esc(q.label)}</strong><br>${esc(draft.answers[q.key] ?? "").replace(/\n/g, "<br>")}</p>`).join("")}`).join("")}
      <h2>Risks and measures</h2><table><tr><th>Risk to people</th><th>Before</th><th>Measures</th><th>After</th></tr>${draft.risks.map((r) => `<tr><td>${esc(r.description)}</td><td>${LIKELIHOOD[r.likelihood]} × ${IMPACT[r.impact]}</td><td>${esc(r.mitigation)}</td><td>${r.residualLikelihood && r.residualImpact ? `${LIKELIHOOD[r.residualLikelihood]} × ${IMPACT[r.residualImpact]}` : "–"}</td></tr>`).join("")}</table>
      ${d.decision_comment ? `<h2>Decision</h2><p>${esc(d.decision_comment)}</p>` : ""}`, `dpia-${d.title.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}.html`);
  };
  const needed = (acts.data ?? []).filter((a) => a.dpiaNeed.result !== "NOT_NEEDED" && a.dpiaStatus !== "APPROVED");

  return (
    <div className="flex flex-col gap-5">
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {needed.length > 0 && (
        <Notice tone="warning">
          <p className="font-semibold">These uses of data show signs of high risk:</p>
          <ul className="list-disc pl-5">{needed.map((a) => <li key={a.id}>{a.name} ({RESULT[a.dpiaNeed.result]?.[0]}) {manage && <button type="button" className="underline" onClick={() => setNewOne({ title: `DPIA: ${a.name}`, activityId: a.id })}>Start a deep review</button>}</li>)}</ul>
        </Notice>
      )}
      {manage && !newOne && <div><Button onClick={() => setNewOne({ title: "", activityId: "" })}>Start a deep review</Button></div>}
      {newOne && (
        <Panel title="Start a deep review (DPIA)">
          <div className="grid gap-4 md:grid-cols-2">
            <TextField label="Title" value={newOne.title} maxLength={180} onChange={(e) => setNewOne({ ...newOne, title: e.target.value })} />
            <SelectField label="Which use of data" value={newOne.activityId} onChange={(e) => setNewOne({ ...newOne, activityId: e.target.value })}>
              <option value="">Not linked</option>{acts.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </SelectField>
          </div>
          <div className="flex gap-2"><Button disabled={newOne.title.trim().length < 2 || create.isPending} onClick={() => create.mutate()}>Start</Button><Button variant="quiet" onClick={() => setNewOne(null)}>Cancel</Button></div>
        </Panel>
      )}

      {list.data && !list.data.length ? <Empty title="No deep reviews yet">Start one for each use of data marked “Deep review needed”.</Empty> : list.data && (
        <Table caption="Deep reviews" head={["Review", "Use of data", "Status", "Risks", "Next review", ""]}>
          {list.data.map((r) => (
            <tr key={r.id} className={openId === r.id ? "bg-paper" : undefined}>
              <td className="font-semibold">{r.title}<span className="block text-xs font-normal text-muted">by {r.author ?? "–"}</span></td>
              <td className="text-sm">{r.activityName ?? "–"}</td>
              <td><Badge tone={STATUS[r.status]?.[1] ?? "neutral"}>{STATUS[r.status]?.[0] ?? r.status}</Badge></td>
              <td className="text-sm">{r.risks}</td>
              <td className={`text-sm ${r.reviewDueAt && new Date(r.reviewDueAt) < new Date() ? "font-semibold text-danger" : ""}`}>{day(r.reviewDueAt)}</td>
              <td><Button variant="quiet" onClick={() => setOpenId(openId === r.id ? null : r.id)}>{openId === r.id ? "Close" : "Open"}</Button></td>
            </tr>
          ))}
        </Table>
      )}

      {openId && d && draft && (
        <Panel title={d.title} description={`${STATUS[d.status]?.[0]}${d.activity_name ? ` · ${d.activity_name}` : ""}${d.decision_comment ? ` · Decision note: ${d.decision_comment}` : ""}`}
          actions={<Button variant="secondary" onClick={report}>Download report</Button>}>
          <fieldset disabled={!editable} className="flex flex-col gap-5">
            {editable && <TextField label="Title" value={draft.title} maxLength={180} onChange={(e) => set({ title: e.target.value })} />}
            <section className="rounded-lg border border-rule p-4">
              <h3 className="font-semibold">Is a deep review needed? <Badge tone={RESULT[detail.data!.screeningResult.result]?.[1] ?? "notary"}>{RESULT[detail.data!.screeningResult.result]?.[0]}</Badge></h3>
              <p className="mb-2 text-sm text-muted">Tick every sign that applies. Two or more, or any children's data, means a deep review is needed.</p>
              <div className="grid gap-1 md:grid-cols-2">
                {catalog.data?.screening.map((q) => (
                  <label key={q.key} className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={!!draft.screening[q.key]} onChange={(e) => set({ screening: { ...draft.screening, [q.key]: e.target.checked } })} />{q.question}</label>
                ))}
              </div>
              {detail.data!.screeningResult.reasons.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm text-muted">{detail.data!.screeningResult.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
              {dirty && <p className="mt-1 text-xs text-muted">Save to update the result.</p>}
            </section>
            {sections.map((s) => (
              <section key={s.key} className="flex flex-col gap-3">
                <div><h3 className="font-semibold">{s.title}</h3><p className="text-sm text-muted">{s.intro}</p></div>
                {s.questions.map((q) => q.long
                  ? <TextArea key={q.key} label={q.label} hint={q.help} value={draft.answers[q.key] ?? ""} maxLength={5000} onChange={(v) => set({ answers: { ...draft.answers, [q.key]: v } })} />
                  : <TextField key={q.key} label={q.label} hint={q.help || undefined} value={draft.answers[q.key] ?? ""} maxLength={5000} onChange={(e) => set({ answers: { ...draft.answers, [q.key]: e.target.value } })} />)}
                {s.key === "risks" && (
                  <div className="flex flex-col gap-3">
                    {draft.risks.map((r, i) => (
                      <div key={i} className="grid gap-2 rounded-lg border border-rule p-3 md:grid-cols-2">
                        <div className="md:col-span-2"><TextArea label={`Risk ${i + 1} to people`} value={r.description} maxLength={1000} rows={2} onChange={(v) => set({ risks: draft.risks.map((x, j) => (j === i ? { ...x, description: v } : x)) })} /></div>
                        <SelectField label="How likely" value={r.likelihood} onChange={(e) => set({ risks: draft.risks.map((x, j) => (j === i ? { ...x, likelihood: Number(e.target.value) } : x)) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{LIKELIHOOD[n]}</option>)}</SelectField>
                        <SelectField label="How serious" value={r.impact} onChange={(e) => set({ risks: draft.risks.map((x, j) => (j === i ? { ...x, impact: Number(e.target.value) } : x)) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{IMPACT[n]}</option>)}</SelectField>
                        <div className="md:col-span-2"><TextArea label="Measures" value={r.mitigation} maxLength={2000} rows={2} onChange={(v) => set({ risks: draft.risks.map((x, j) => (j === i ? { ...x, mitigation: v } : x)) })} /></div>
                        <SelectField label="Likely after measures" value={r.residualLikelihood ?? ""} onChange={(e) => set({ risks: draft.risks.map((x, j) => (j === i ? { ...x, residualLikelihood: e.target.value ? Number(e.target.value) : null } : x)) })}>
                          <option value="">–</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{LIKELIHOOD[n]}</option>)}
                        </SelectField>
                        <SelectField label="Serious after measures" value={r.residualImpact ?? ""} onChange={(e) => set({ risks: draft.risks.map((x, j) => (j === i ? { ...x, residualImpact: e.target.value ? Number(e.target.value) : null } : x)) })}>
                          <option value="">–</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{IMPACT[n]}</option>)}
                        </SelectField>
                        <div className="flex gap-2 md:col-span-2">
                          {editable && <Button variant="quiet" onClick={() => set({ risks: draft.risks.filter((_, j) => j !== i) })}>Remove</Button>}
                          {r.riskId ? <Badge tone="notary">In the risk register</Badge> : manage && !dirty && <Button variant="secondary" type="button" onClick={() => toRegister.mutate(i)}>Add to risk register</Button>}
                        </div>
                      </div>
                    ))}
                    {editable && <div><Button variant="secondary" onClick={() => set({ risks: [...draft.risks, { description: "", likelihood: 3, impact: 3, mitigation: "" }] })}>Add a risk</Button></div>}
                  </div>
                )}
              </section>
            ))}
          </fieldset>
          {manage && (
            <div className="flex flex-col gap-3 border-t border-rule pt-4">
              {editable && <div className="flex flex-wrap gap-2">
                <Button variant="secondary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{dirty ? "Save draft" : "Draft saved"}</Button>
                <Button disabled={act.isPending} onClick={() => act.mutate("submit")}>Send for approval</Button>
              </div>}
              {d.status === "IN_REVIEW" && <>
                <p className="text-sm text-muted">Sent by {d.submitted_by_name ?? "–"}. Someone other than the author approves (two-person rule).</p>
                <TextArea label="Comment" value={comment} onChange={setComment} rows={2} />
                <div className="flex gap-2"><Button disabled={act.isPending} onClick={() => act.mutate("approve")}>Approve</Button><Button variant="danger" disabled={act.isPending} onClick={() => act.mutate("return")}>Send back</Button></div>
              </>}
              {(d.status === "APPROVED" || d.status === "CLOSED") && <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>Approved by {d.approved_by_name ?? "–"} on {day(d.approved_at)}. Next review {day(d.review_due_at)}.</span>
                <Button variant="secondary" disabled={act.isPending} onClick={() => act.mutate("reopen")}>Start the yearly review</Button>
              </div>}
            </div>
          )}
          {detail.data!.history.length > 0 && (
            <details className="text-sm"><summary className="cursor-pointer font-semibold">History</summary>
              <ul className="mt-2 flex flex-col gap-1">{detail.data!.history.map((h, i) => <li key={i} className="text-muted">{fmtDateTime(h.at)} · {h.by ?? "ANTIMORA"} · {h.action.toLowerCase().replace(/_/g, " ")}</li>)}</ul>
            </details>
          )}
        </Panel>
      )}
    </div>
  );
}
