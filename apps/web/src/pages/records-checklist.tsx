import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Empty, Notice, SelectField, TextField } from "../components/ui";
import { api } from "../lib/api";
import { errorText, Panel, TextArea } from "./dpdp-readiness";
import { day, downloadReport, esc, fromIso, toIso, useMembers } from "./records";

type Status = "NOT_ASSESSED" | "NOT_APPLICABLE" | "NOT_IMPLEMENTED" | "PARTIALLY_IMPLEMENTED" | "IMPLEMENTED";
type Control = {
  code: string; domain: string; title: string; guidance: string; reference: string; plainTitle: string; howToShow: string; autoChecks: string[]; appliesWhen: string | null;
  status: Status; notes: string | null; owner: string | null; ownerName: string | null; dueAt: string | null; auto: boolean;
  files: { id: string; fileName: string; size: number; createdAt: string; by: string | null }[]; tasks: { id: string; title: string; status: string; dueAt: string | null; ownerName: string | null }[];
};
type Checklist = { assessment: { id: string; name: string; framework: string; scope: string; status: string }; score: number | null; counts: Record<Status, number>; trend: { score: number | null; takenAt: string; reason: string }[]; controls: Control[] };
type ListRow = { id: string; name: string; framework: string; status: string; score: number | null; dueAt: string | null; updatedAt: string };

export const STATUS: Record<Status, [string, "notary" | "caution" | "danger" | "neutral"]> = {
  IMPLEMENTED: ["Done", "notary"], PARTIALLY_IMPLEMENTED: ["Partly done", "caution"], NOT_IMPLEMENTED: ["Missing", "danger"], NOT_ASSESSED: ["Not checked yet", "neutral"], NOT_APPLICABLE: ["Doesn't apply", "neutral"],
};
const FRAMEWORK: Record<string, string> = { DPDP_INDIA: "India DPDP Act and Rules", GDPR: "GDPR (Europe)", ISO_27701: "ISO 27701" };

function Trend({ points }: { points: { score: number | null }[] }) {
  const pts = points.filter((p) => p.score !== null) as { score: number }[];
  if (pts.length < 2) return <p className="text-xs text-muted">The trend appears after a few changes.</p>;
  const w = 220, h = 48, step = w / (pts.length - 1);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${(h - (p.score / 100) * h).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label={`Score trend from ${pts[0]!.score}% to ${pts[pts.length - 1]!.score}%`} className="text-notary">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function RecordsChecklistTab({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/records`;
  const list = useQuery({ queryKey: ["records-checklists", orgId], queryFn: () => api.get<{ data: ListRow[] }>(`${base}/checklists`).then((r) => r.data) });
  const [id, setId] = useState("");
  useEffect(() => { if (!id && list.data?.[0]) setId(list.data[0].id); }, [list.data, id]);
  const cl = useQuery({ queryKey: ["records-checklist", orgId, id], enabled: !!id, queryFn: () => api.get<Checklist>(`${base}/checklists/${id}`) });
  const members = useMembers(orgId);
  const [creating, setCreating] = useState<{ name: string; framework: string; scope: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ status: Status; notes: string; owner: string; due: string } | null>(null);
  const [task, setTask] = useState<{ owner: string; due: string; severity: string }>({ owner: "", due: "", severity: "MEDIUM" });
  const [filter, setFilter] = useState<"all" | "todo">("all");
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = () => Promise.all(["records-checklists", "records-checklist", "records-overview"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] })));
  const fail = (e: unknown) => setFlash({ tone: "error", text: errorText(e) });
  const create = useMutation({
    mutationFn: () => api.post<{ id: string }>(`${base}/checklists`, { ...creating, dueAt: null }),
    onSuccess: async (r) => {
      setCreating(null); setId(r.id);
      await api.post(`${base}/checklists/${r.id}/auto-evaluate`).catch(() => undefined);
      await refresh(); setFlash({ tone: "success", text: "Checklist created and filled in from what ConsentOS already knows. Check the rest by hand." });
    },
    onError: fail,
  });
  const auto = useMutation({
    mutationFn: () => api.post<{ updated: string[]; skipped: { code: string; reason: string }[]; score: number | null }>(`${base}/checklists/${id}/auto-evaluate`),
    onSuccess: async (r) => { await refresh(); setFlash({ tone: "success", text: `${r.updated.length} items updated from live data. ${r.skipped.length} left for a person (anything you set by hand is never changed).` }); },
    onError: fail,
  });
  const saveControl = useMutation({
    mutationFn: (code: string) => api.request("PUT", `${base}/checklists/${id}/controls/${encodeURIComponent(code)}`, { status: edit!.status, notes: edit!.notes, owner: edit!.owner || null, dueAt: toIso(edit!.due) }),
    onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Saved." }); },
    onError: fail,
  });
  const makeTask = useMutation({
    mutationFn: (code: string) => api.post(`${base}/checklists/${id}/controls/${encodeURIComponent(code)}/task`, { owner: task.owner || null, dueAt: toIso(task.due), severity: task.severity }),
    onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Task created. It shows in Due soon when the date gets close." }); },
    onError: fail,
  });
  const taskStatus = useMutation({ mutationFn: (b: { id: string; status: string }) => api.request("PATCH", `${base}/tasks/${b.id}`, { status: b.status }), onSuccess: refresh, onError: fail });
  const upload = async (code: string, file: File | undefined) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setFlash({ tone: "error", text: "Files can be at most 10 MB." }); return; }
    const fd = new FormData(); fd.append("entityType", "CONTROL"); fd.append("entityId", id); fd.append("controlCode", code); fd.append("file", file);
    try { await api.request("POST", `${base}/files`, fd); await refresh(); setFlash({ tone: "success", text: `${file.name} added as proof.` }); } catch (e) { fail(e); }
  };
  const download = async (fileId: string, name: string) => {
    try { const blob = await api.getBlob(`${base}/files/${fileId}`); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
    catch (e) { fail(e); }
  };
  const removeFile = async (fileId: string) => { try { await api.del(`${base}/files/${fileId}`); await refresh(); } catch (e) { fail(e); } };
  const c = cl.data;
  const domains = c ? [...new Set(c.controls.map((x) => x.domain))] : [];
  const shown = (x: Control) => filter === "all" || ["NOT_ASSESSED", "NOT_IMPLEMENTED", "PARTIALLY_IMPLEMENTED"].includes(x.status);
  const report = () => {
    if (!c) return;
    downloadReport(`${c.assessment.name}: law checklist`, `<p>${esc(FRAMEWORK[c.assessment.framework] ?? c.assessment.framework)} · Scope: ${esc(c.assessment.scope)} · Score: ${c.score ?? "–"}%</p>
      ${domains.map((dm) => `<h2>${esc(dm)}</h2><table><tr><th>Requirement</th><th>Status</th><th>Notes and proof</th><th>Owner</th></tr>${c.controls.filter((x) => x.domain === dm).map((x) => `<tr><td><strong>${esc(x.plainTitle || x.title)}</strong><br><span class="muted">${esc(x.code)} · ${esc(x.reference)}</span></td><td>${esc(STATUS[x.status][0])}</td><td>${esc(x.notes ?? "").replace(/\n/g, "<br>")}${x.files.length ? `<br>Files: ${x.files.map((f) => esc(f.fileName)).join(", ")}` : ""}</td><td>${esc(x.ownerName ?? "–")}</td></tr>`).join("")}</table>`).join("")}`,
      "law-checklist.html");
  };

  return (
    <div className="flex flex-col gap-5">
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      <div className="flex flex-wrap items-end gap-2">
        {!!list.data?.length && <SelectField label="Checklist" value={id} onChange={(e) => { setId(e.target.value); setOpen(null); }}>
          {list.data.map((x) => <option key={x.id} value={x.id}>{x.name} ({FRAMEWORK[x.framework] ?? x.framework}{x.score != null ? `, ${x.score}%` : ""})</option>)}
        </SelectField>}
        {manage && <Button variant="secondary" onClick={() => setCreating({ name: "DPDP readiness 2027", framework: "DPDP_INDIA", scope: "All websites, apps and internal systems" })}>New checklist</Button>}
        {c && <Button variant="secondary" onClick={report}>Download report</Button>}
      </div>
      {creating && (
        <Panel title="New checklist">
          <div className="grid gap-4 md:grid-cols-2">
            <TextField label="Name" value={creating.name} maxLength={180} onChange={(e) => setCreating({ ...creating, name: e.target.value })} />
            <SelectField label="Law" value={creating.framework} onChange={(e) => setCreating({ ...creating, framework: e.target.value })}>{Object.entries(FRAMEWORK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
            <div className="md:col-span-2"><TextArea label="What it covers" value={creating.scope} maxLength={5000} rows={2} onChange={(v) => setCreating({ ...creating, scope: v })} /></div>
          </div>
          <div className="flex gap-2"><Button disabled={create.isPending} onClick={() => create.mutate()}>Create</Button><Button variant="quiet" onClick={() => setCreating(null)}>Cancel</Button></div>
        </Panel>
      )}
      {list.data && !list.data.length && !creating && <Empty title="No checklist yet">Create one: ConsentOS fills in much of it from your data.</Empty>}

      {c && (
        <>
          <div className="grid gap-4 md:grid-cols-[auto_1fr_auto]">
            <div className="rounded-xl border border-rule bg-surface p-5"><p className="text-sm text-muted">Score</p><p className="text-3xl font-semibold">{c.score ?? "–"}%</p></div>
            <div className="flex flex-col justify-center gap-2 rounded-xl border border-rule bg-surface p-5">
              <div className="flex flex-wrap gap-2 text-sm">{(Object.keys(STATUS) as Status[]).map((s) => <Badge key={s} tone={STATUS[s][1]}>{c.counts[s]} {STATUS[s][0].toLowerCase()}</Badge>)}</div>
              <Trend points={c.trend} />
            </div>
            {manage && <div className="flex flex-col justify-center gap-2"><Button disabled={auto.isPending} onClick={() => auto.mutate()}>{auto.isPending ? "Checking…" : "Fill in automatically"}</Button>
              <SelectField label="Show" hideLabel value={filter} onChange={(e) => setFilter(e.target.value as "all" | "todo")}><option value="all">All items</option><option value="todo">Only what's left</option></SelectField></div>}
          </div>
          {domains.map((dm) => {
            const items = c.controls.filter((x) => x.domain === dm && shown(x));
            if (!items.length) return null;
            return (
              <Panel key={dm} title={dm}>
                <ul className="flex flex-col divide-y divide-rule">
                  {items.map((x) => (
                    <li key={x.code} className="flex flex-col gap-2 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold">{x.plainTitle || x.title}</p>
                          <p className="text-xs text-muted">{x.code} · {x.reference}{x.auto ? " · filled in automatically" : ""}{x.files.length ? ` · ${x.files.length} file(s)` : ""}{x.tasks.some((t) => t.status === "OPEN" || t.status === "IN_PROGRESS") ? " · task open" : ""}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Badge tone={STATUS[x.status][1]}>{STATUS[x.status][0]}</Badge>
                          <Button variant="quiet" onClick={() => { if (open === x.code) { setOpen(null); return; } setOpen(x.code); setEdit({ status: x.status, notes: x.notes ?? "", owner: x.owner ?? "", due: fromIso(x.dueAt) }); }}>{open === x.code ? "Close" : "Open"}</Button>
                        </div>
                      </div>
                      {open === x.code && edit && (
                        <div className="flex flex-col gap-3 rounded-lg bg-paper p-4">
                          <p className="text-sm"><strong>The law:</strong> {x.guidance}</p>
                          <p className="text-sm"><strong>How to show it:</strong> {x.howToShow || "–"}</p>
                          <fieldset disabled={!manage} className="grid gap-3 md:grid-cols-3">
                            <SelectField label="Status" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value as Status })}>{(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s][0]}</option>)}</SelectField>
                            <SelectField label="Owner" value={edit.owner} onChange={(e) => setEdit({ ...edit, owner: e.target.value })}><option value="">Nobody yet</option>{members.data?.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}</SelectField>
                            <TextField label="Due" type="date" value={edit.due} onChange={(e) => setEdit({ ...edit, due: e.target.value })} />
                            <div className="md:col-span-3"><TextArea label="Notes" value={edit.notes} maxLength={3000} rows={4} onChange={(v) => setEdit({ ...edit, notes: v })} hint={x.auto ? "Saving here makes this your own answer: automatic filling won't change it again." : undefined} /></div>
                          </fieldset>
                          {manage && <div><Button disabled={saveControl.isPending} onClick={() => saveControl.mutate(x.code)}>Save</Button></div>}
                          <div className="flex flex-col gap-1 text-sm">
                            <strong>Proof</strong>
                            {x.files.map((f) => <span key={f.id} className="flex flex-wrap items-center gap-2"><Button variant="quiet" onClick={() => download(f.id, f.fileName)}>{f.fileName}</Button><span className="text-xs text-muted">{Math.ceil(f.size / 1024)} KB · {f.by ?? "–"} · {day(f.createdAt)}</span>{manage && <Button variant="quiet" onClick={() => removeFile(f.id)}>Remove</Button>}</span>)}
                            {manage && <label className="text-sm">Add a file (up to 10 MB): <input type="file" onChange={(e) => { void upload(x.code, e.target.files?.[0]); e.target.value = ""; }} /></label>}
                          </div>
                          <div className="flex flex-col gap-2 text-sm">
                            <strong>Tasks</strong>
                            {x.tasks.map((t) => (
                              <span key={t.id} className="flex flex-wrap items-center gap-2">{t.title} · {t.ownerName ?? "–"} · due {day(t.dueAt)} <Badge tone={t.status === "REMEDIATED" ? "notary" : "caution"}>{t.status === "REMEDIATED" ? "Done" : t.status === "ACCEPTED" ? "Accepted" : "Open"}</Badge>
                                {manage && t.status !== "REMEDIATED" && <Button variant="quiet" onClick={() => taskStatus.mutate({ id: t.id, status: "REMEDIATED" })}>Mark done</Button>}</span>
                            ))}
                            {manage && x.status !== "IMPLEMENTED" && x.status !== "NOT_APPLICABLE" && !x.tasks.some((t) => t.status === "OPEN" || t.status === "IN_PROGRESS") && (
                              <div className="flex flex-wrap items-end gap-2">
                                <SelectField label="Who" value={task.owner} onChange={(e) => setTask({ ...task, owner: e.target.value })}><option value="">Nobody yet</option>{members.data?.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}</SelectField>
                                <TextField label="By" type="date" value={task.due} onChange={(e) => setTask({ ...task, due: e.target.value })} />
                                <SelectField label="Priority" value={task.severity} onChange={(e) => setTask({ ...task, severity: e.target.value })}><option value="CRITICAL">Urgent</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></SelectField>
                                <Button variant="secondary" disabled={makeTask.isPending} onClick={() => makeTask.mutate(x.code)}>Make it a task</Button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </Panel>
            );
          })}
        </>
      )}
    </div>
  );
}
