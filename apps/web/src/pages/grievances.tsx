import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField, Table, TextField } from "../components/ui";
import { api } from "../lib/api";
import { useCan } from "../lib/hooks";
import { errorText, Panel, TextArea } from "./dpdp-readiness";
import { day } from "./records";

type Row = {
  id: string; status: string; name: string; email: string; description: string; createdAt: string; dueAt: string | null; completedAt: string | null; assignee: string | null;
  category: string; acknowledgedAt: string | null; acknowledgedBy: string | null; outcome: string; outcomeNote: string; boardEscalatedAt: string | null; boardReference: string;
  band: "OVERDUE" | "DUE_SOON" | "ON_TRACK" | "NO_DEADLINE" | "CLOSED"; daysLeft: number | null;
};
type Summary = { open: number; overdue: number; dueSoon: number; notAcknowledged: number; closed: number; avgDaysToClose: number | null; upheldPercent: number | null; escalated: number };
type Form = { id: string; category: string; outcome: string; outcomeNote: string; boardEscalatedAt: string; boardReference: string; closed: boolean };

const CATEGORIES = ["Consent", "Access or correction", "Erasure", "Marketing messages", "Security or breach", "Children's data", "Staff conduct", "Other"];
const OUTCOME: Record<string, string> = { NONE: "Not decided", UPHELD: "Upheld", PARTLY_UPHELD: "Partly upheld", NOT_UPHELD: "Not upheld" };
const STATUS: Record<string, string> = {
  SUBMITTED: "Received", IDENTITY_VERIFICATION: "Checking identity", UNDER_REVIEW: "Under review", IN_PROGRESS: "In progress", AWAITING_INFORMATION: "Waiting for the person",
  APPROVAL_PENDING: "Waiting for approval", COMPLETED: "Resolved", REJECTED: "Declined", CANCELLED: "Cancelled",
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function Due({ r }: { r: Row }) {
  if (r.band === "CLOSED") return <span className="text-sm text-muted">{r.completedAt ? `Closed ${day(r.completedAt)}` : "Closed"}</span>;
  if (r.band === "NO_DEADLINE") return <span className="text-sm text-muted">No deadline set</span>;
  const n = r.daysLeft ?? 0;
  if (r.band === "OVERDUE") return <Badge tone="danger">{plural(-n, "day")} late</Badge>;
  return <span className={`text-sm ${r.band === "DUE_SOON" ? "font-semibold text-warning" : ""}`}>{n === 0 ? "Due today" : `${plural(n, "day")} left`} <span className="text-muted">({day(r.dueAt)})</span></span>;
}

function Editor({ f, set, onSave, onCancel, busy }: { f: Form; set: (p: Partial<Form>) => void; onSave: () => void; onCancel: () => void; busy: boolean }) {
  const needsReason = f.outcome === "PARTLY_UPHELD" || f.outcome === "NOT_UPHELD";
  return (
    <div className="grid gap-3 rounded-lg border border-rule p-4 md:grid-cols-2">
      <SelectField label="What it is about" value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="">Not sorted yet</option>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</SelectField>
      <SelectField label="How it was decided" value={f.outcome} disabled={!f.closed} onChange={(e) => set({ outcome: e.target.value })}>{Object.entries(OUTCOME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
      {!f.closed && <p className="text-sm text-muted md:col-span-2">Resolve or decline the request first. Then you can record how it was decided.</p>}
      {needsReason && <div className="md:col-span-2"><TextArea label="Why it was not fully upheld (the person is entitled to the reason)" value={f.outcomeNote} maxLength={3000} rows={3} onChange={(v) => set({ outcomeNote: v })} /></div>}
      {f.outcome === "UPHELD" && <div className="md:col-span-2"><TextArea label="What you changed (optional)" value={f.outcomeNote} maxLength={3000} rows={2} onChange={(v) => set({ outcomeNote: v })} /></div>}
      <TextField label="Referred to the Data Protection Board on" type="date" value={f.boardEscalatedAt} onChange={(e) => set({ boardEscalatedAt: e.target.value })} />
      <TextField label="Board reference" value={f.boardReference} maxLength={120} onChange={(e) => set({ boardReference: e.target.value })} />
      <div className="flex gap-2 md:col-span-2"><Button disabled={busy} onClick={onSave}>Save</Button><Button variant="quiet" onClick={onCancel}>Cancel</Button></div>
    </div>
  );
}

export function GrievancesPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("privacy_ops:manage");
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/privacy/grievances`;
  const q = useQuery({ queryKey: ["grievances", orgId], queryFn: () => api.get<{ summary: Summary; data: Row[] }>(base) });
  const [edit, setEdit] = useState<Form | null>(null);
  const [show, setShow] = useState<"open" | "closed" | "all">("open");
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["grievances", orgId] });
  const ack = useMutation({
    mutationFn: (id: string) => api.post(`${base}/${id}/acknowledge`, {}),
    onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Marked as acknowledged." }); }, onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const save = useMutation({
    mutationFn: (f: Form) => api.request("PUT", `${base}/${f.id}`, { category: f.category, outcome: f.outcome, outcomeNote: f.outcomeNote, boardEscalatedAt: f.boardEscalatedAt || null, boardReference: f.boardReference }),
    onSuccess: async () => { await refresh(); setEdit(null); setFlash({ tone: "success", text: "Saved." }); }, onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const s = q.data?.summary;
  const rows = (q.data?.data ?? []).filter((r) => (show === "all" ? true : show === "open" ? r.band !== "CLOSED" : r.band === "CLOSED"));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Grievances">Complaints from people about how you handle their data, most urgent first. Reply to the person and change the stage on the request itself. Here you track the deadline, acknowledgement, decision and any referral to the Board.</PageHeader>
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {q.isError && <Notice tone="error">Could not load the grievances.</Notice>}
      {s && s.open + s.closed > 0 && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          {([["Open", s.open, false], ["Past the deadline", s.overdue, s.overdue > 0], ["Due within a week", s.dueSoon, false], ["Not acknowledged", s.notAcknowledged, s.notAcknowledged > 0],
            ["Resolved", s.closed, false], ["Average days to close", s.avgDaysToClose ?? "–", false], ["Upheld", s.upheldPercent === null ? "–" : `${s.upheldPercent}%`, false], ["Sent to the Board", s.escalated, false]] as [string, string | number, boolean][]).map(([l, v, bad]) => (
            <div key={l}><dd className={`text-xl font-semibold ${bad ? "text-danger" : ""}`}>{v}</dd><dt className="text-sm text-muted">{l}</dt></div>
          ))}
        </dl>
      )}
      <Panel title="Queue" description="People can raise a grievance on your public privacy page. You can also add one on the Requests page by choosing the type Grievance."
        actions={<div className="w-44"><SelectField label="Show" value={show} onChange={(e) => setShow(e.target.value as typeof show)}><option value="open">Open</option><option value="closed">Resolved</option><option value="all">All</option></SelectField></div>}>
        {edit && <Editor f={edit} set={(p) => setEdit({ ...edit, ...p })} busy={save.isPending} onSave={() => save.mutate(edit)} onCancel={() => setEdit(null)} />}
        {q.data && rows.length === 0 && !edit && <Empty title={show === "open" ? "No open grievances" : "Nothing here"}>{show === "open" ? "When someone raises a grievance it appears here with its deadline." : "Nothing matches this view."}</Empty>}
        {rows.length > 0 && (
          <Table caption="Grievances" head={["Person", "What it is about", "Stage", "Deadline", "Acknowledged", "Decision", ""]}>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-rule align-top">
                <td className="p-3"><div className="font-medium">{r.name}</div><div className="text-xs text-muted">{r.email}</div><div className="mt-1 max-w-xs text-xs text-muted">{r.description.slice(0, 120)}{r.description.length > 120 ? "…" : ""}</div></td>
                <td className="p-3 text-sm">{r.category || <span className="text-muted">Not sorted</span>}</td>
                <td className="p-3 text-sm">{STATUS[r.status] ?? r.status}{r.assignee && <div className="text-xs text-muted">{r.assignee}</div>}</td>
                <td className="p-3"><Due r={r} /></td>
                <td className="p-3 text-sm">{r.acknowledgedAt ? day(r.acknowledgedAt) : r.band === "CLOSED" ? "–" : manage ? <Button variant="quiet" disabled={ack.isPending} onClick={() => ack.mutate(r.id)}>Mark acknowledged</Button> : <span className="text-muted">Not yet</span>}</td>
                <td className="p-3 text-sm">{OUTCOME[r.outcome]}{r.boardEscalatedAt && <div className="text-xs text-muted">Board, {day(r.boardEscalatedAt)}{r.boardReference ? `, ${r.boardReference}` : ""}</div>}</td>
                <td className="whitespace-nowrap p-3 text-right">
                  <Link className="text-sm underline" to={`/o/${orgId}/privacy-record/${r.id}`}>Record</Link>
                  {manage && <Button variant="quiet" onClick={() => { setFlash(null); setEdit({ id: r.id, category: r.category, outcome: r.outcome, outcomeNote: r.outcomeNote, boardEscalatedAt: r.boardEscalatedAt ?? "", boardReference: r.boardReference, closed: r.band === "CLOSED" }); }}>Update</Button>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
}
