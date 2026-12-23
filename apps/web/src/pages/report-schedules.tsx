import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField, Table, TextField } from "../components/ui";
import { api } from "../lib/api";
import { downloadBlob } from "../lib/assessment";
import { useCan } from "../lib/hooks";
import { errorText, Panel, TextArea } from "./dpdp-readiness";
import { day, useMembers } from "./records";

type Schedule = {
  id: string; name: string; frequency: "WEEKLY" | "MONTHLY" | "QUARTERLY"; runDay: number; period: string; recipientUsers: string[]; recipientNames: string[]; extraEmails: string[];
  enabled: boolean; nextRunAt: string | null; lastRunAt: string | null; lastStatus: string | null; lastError: string | null;
};
type Run = { id: string; scheduleId: string; scheduleName: string; ranAt: string; trigger: string; status: string; period: string; sent: number; failed: number; detail: string; fileName: string | null; bytes: number | null; hasPdf: boolean };
type Form = { id: string | null; name: string; frequency: Schedule["frequency"]; runDay: number; period: string; recipientUsers: string[]; extra: string; enabled: boolean };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const FREQ: Record<string, string> = { WEEKLY: "Every week", MONTHLY: "Every month", QUARTERLY: "Every quarter" };
const PERIOD: Record<string, string> = { "3m": "the last 3 months", "6m": "the last 6 months", "12m": "the last 12 months" };
const empty: Form = { id: null, name: "Board pack", frequency: "MONTHLY", runDay: 1, period: "3m", recipientUsers: [], extra: "", enabled: true };
const when = (s: string) => new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const kb = (n: number | null) => (n ? `${Math.max(1, Math.round(n / 1024))} KB` : "");
const tone = (s: string | null) => (s === "OK" ? "good" : s === "PARTIAL" ? "caution" : "danger");
const label = (s: string) => (s === "OK" ? "Sent" : s === "PARTIAL" ? "Partly sent" : "Not sent");
const emails = (t: string) => [...new Set(t.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];

function Editor({ f, set, members, onSave, onCancel, busy }: { f: Form; set: (p: Partial<Form>) => void; members: { userId: string; displayName: string }[]; onSave: () => void; onCancel: () => void; busy: boolean }) {
  const toggle = (id: string) => set({ recipientUsers: f.recipientUsers.includes(id) ? f.recipientUsers.filter((x) => x !== id) : [...f.recipientUsers, id] });
  return (
    <div className="grid gap-3 rounded-lg border border-rule p-4 md:grid-cols-2">
      <TextField label="Name" value={f.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
      <SelectField label="How the report covers time" value={f.period} onChange={(e) => set({ period: e.target.value })}>{Object.entries(PERIOD).map(([k, v]) => <option key={k} value={k}>{`Shows ${v}`}</option>)}</SelectField>
      <SelectField label="How often" value={f.frequency} onChange={(e) => set({ frequency: e.target.value as Form["frequency"], runDay: e.target.value === "WEEKLY" ? 1 : 1 })}>{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
      {f.frequency === "WEEKLY"
        ? <SelectField label="On" value={String(f.runDay)} onChange={(e) => set({ runDay: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</SelectField>
        : <SelectField label={f.frequency === "QUARTERLY" ? "On this day of January, April, July and October" : "On this day of the month"} value={String(f.runDay)} onChange={(e) => set({ runDay: Number(e.target.value) })}>{Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}</SelectField>}
      <fieldset className="md:col-span-2">
        <legend className="mb-1 text-sm font-medium">Send to these people</legend>
        <div className="grid gap-1 sm:grid-cols-2">
          {members.map((m) => <label key={m.userId} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.recipientUsers.includes(m.userId)} onChange={() => toggle(m.userId)} />{m.displayName}</label>)}
        </div>
      </fieldset>
      <div className="md:col-span-2"><TextArea label="Other email addresses (up to 5, for example a board member outside the team)" value={f.extra} rows={2} maxLength={600} onChange={(v) => set({ extra: v })} /></div>
      <label className="flex items-center gap-2 text-sm md:col-span-2"><input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} />Send automatically on this schedule</label>
      <p className="text-sm text-muted md:col-span-2">Reports go out at 09:30 India time (04:00 UTC). The PDF is attached to the email and also kept here.</p>
      <div className="flex gap-2 md:col-span-2"><Button disabled={busy} onClick={onSave}>Save schedule</Button><Button variant="quiet" onClick={onCancel}>Cancel</Button></div>
    </div>
  );
}

export function ReportSchedulesPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const qc = useQueryClient();
  const base = `/organizations/${orgId}`;
  const members = useMembers(orgId);
  const q = useQuery({ queryKey: ["report-schedules", orgId], queryFn: () => api.get<{ data: Schedule[] }>(`${base}/report-schedules`).then((r) => r.data) });
  const runs = useQuery({ queryKey: ["report-runs", orgId], queryFn: () => api.get<{ data: Run[] }>(`${base}/report-runs`).then((r) => r.data) });
  const [edit, setEdit] = useState<Form | null>(null);
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = async () => { await Promise.all([qc.invalidateQueries({ queryKey: ["report-schedules", orgId] }), qc.invalidateQueries({ queryKey: ["report-runs", orgId] })]); };
  const fail = (e: unknown) => setFlash({ tone: "error", text: errorText(e) });
  const save = useMutation({
    mutationFn: (f: Form) => {
      const body = { name: f.name, frequency: f.frequency, runDay: f.runDay, period: f.period, recipientUsers: f.recipientUsers, extraEmails: emails(f.extra), enabled: f.enabled };
      return f.id ? api.put(`${base}/report-schedules/${f.id}`, body) : api.post(`${base}/report-schedules`, body);
    },
    onSuccess: async () => { await refresh(); setEdit(null); setFlash({ tone: "success", text: "Schedule saved." }); }, onError: fail,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`${base}/report-schedules/${id}`), onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Schedule deleted. Reports already sent are kept in the history." }); }, onError: fail });
  const send = useMutation({
    mutationFn: (id: string) => api.post<{ status: string; sent: number; failed: number; detail: string }>(`${base}/report-schedules/${id}/run`, {}),
    onSuccess: async (r) => { await refresh(); setFlash({ tone: r.status === "OK" ? "success" : "error", text: r.detail }); }, onError: fail,
  });
  const list = q.data ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Scheduled reports">Send the board pack as a PDF by email on a regular day, so the people who need it do not have to ask. Every report that goes out is kept here.</PageHeader>
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {(q.isError || runs.isError) && <Notice tone="error">Could not load the scheduled reports.</Notice>}
      <Panel title="Schedules" description="The report is the same as the board pack on the Audit report page."
        actions={manage && !edit ? <Button onClick={() => { setFlash(null); setEdit(empty); }}>Add a schedule</Button> : undefined}>
        {edit && <Editor f={edit} set={(p) => setEdit({ ...edit, ...p })} members={members.data ?? []} busy={save.isPending} onSave={() => save.mutate(edit)} onCancel={() => setEdit(null)} />}
        {q.data && list.length === 0 && !edit && <Empty title="No scheduled reports">{manage ? "Add a schedule to email the board pack every week, month or quarter." : "Nobody has set up a scheduled report yet."}</Empty>}
        {list.length > 0 && (
          <Table caption="Report schedules" head={["Name", "When", "Goes to", "Next", "Last", ""]}>
            {list.map((s) => (
              <tr key={s.id} className="border-t border-rule align-top">
                <td className="p-3"><div className="font-medium">{s.name}</div><div className="text-xs text-muted">Covers {PERIOD[s.period]}</div></td>
                <td className="p-3 text-sm">{s.frequency === "WEEKLY" ? `Every ${DAYS[s.runDay]}` : s.frequency === "MONTHLY" ? `Day ${s.runDay} of every month` : `Day ${s.runDay} every quarter`}</td>
                <td className="p-3 text-sm">{[...s.recipientNames, ...s.extraEmails].join(", ") || "–"}</td>
                <td className="p-3 text-sm">{s.enabled ? (s.nextRunAt ? when(s.nextRunAt) : "–") : <Badge tone="neutral">Paused</Badge>}</td>
                <td className="p-3 text-sm">{s.lastRunAt ? <><Badge tone={tone(s.lastStatus)}>{label(s.lastStatus ?? "")}</Badge><div className="mt-1 text-xs text-muted">{day(s.lastRunAt)}</div>{s.lastError && <div className="mt-1 max-w-xs text-xs text-danger">{s.lastError}</div>}</> : <span className="text-muted">Not sent yet</span>}</td>
                <td className="whitespace-nowrap p-3 text-right">
                  {manage && <>
                    <Button variant="quiet" disabled={send.isPending} onClick={() => { setFlash(null); send.mutate(s.id); }}>{send.isPending && send.variables === s.id ? "Sending…" : "Send now"}</Button>
                    <Button variant="quiet" onClick={() => { setFlash(null); setEdit({ id: s.id, name: s.name, frequency: s.frequency, runDay: s.runDay, period: s.period, recipientUsers: s.recipientUsers, extra: s.extraEmails.join("\n"), enabled: s.enabled }); }}>Edit</Button>
                    <Button variant="quiet" disabled={remove.isPending} onClick={() => { if (window.confirm(`Delete the schedule "${s.name}"? Reports already sent stay in the history.`)) remove.mutate(s.id); }}>Delete</Button>
                  </>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      <Panel title="Sent reports" description="The newest 12 reports of each schedule keep their PDF. Older ones keep only the record.">
        {runs.data && runs.data.length === 0 && <Empty title="Nothing sent yet">Reports appear here after they are sent, with who received them.</Empty>}
        {(runs.data?.length ?? 0) > 0 && (
          <Table caption="Sent reports" head={["When", "Schedule", "Result", "Report", ""]}>
            {runs.data!.map((r) => (
              <tr key={r.id} className="border-t border-rule align-top">
                <td className="p-3 text-sm">{when(r.ranAt)}<div className="text-xs text-muted">{r.trigger === "MANUAL" ? "Sent by hand" : "Scheduled"}</div></td>
                <td className="p-3 text-sm">{r.scheduleName}</td>
                <td className="p-3 text-sm"><Badge tone={tone(r.status)}>{label(r.status)}</Badge><div className="mt-1 max-w-sm text-xs text-muted">{r.detail}</div></td>
                <td className="p-3 text-sm">{r.fileName ? `${r.fileName} (${kb(r.bytes)})` : "–"}</td>
                <td className="p-3 text-right">{r.hasPdf ? <Button variant="quiet" onClick={() => { setFlash(null); void api.getBlob(`${base}/report-runs/${r.id}/pdf`).then((b) => downloadBlob(b, r.fileName ?? "board-pack.pdf")).catch(fail); }}>Download</Button> : <span className="text-xs text-muted">PDF not kept</span>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      <p className="text-sm text-muted">Need the report right now instead? Use <Link className="underline" to={`/o/${orgId}/audit-pack`}>Download board pack</Link> on the Audit report page.</p>
    </div>
  );
}
