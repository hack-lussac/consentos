import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField, Table, TextField } from "../components/ui";
import { api } from "../lib/api";
import { useCan } from "../lib/hooks";
import { errorText, Panel, TextArea } from "./dpdp-readiness";
import { day, fromIso, toIso, useMembers } from "./records";

type Plan = { id: string; title: string; scope: string; auditor: string; plannedFor: string | null; status: string; summary: string; findings: number; openFindings: number };
type Finding = {
  id: string; planId: string | null; planTitle: string | null; title: string; detail: string; area: string; severity: string; owner: string | null; ownerName: string | null; dueAt: string | null;
  status: string; correctiveAction: string; fixedAt: string | null; fixedByName: string | null; verifiedAt: string | null; verifiedByName: string | null; verificationNote: string; selfVerified: boolean;
};
type Summary = { total: number; open: number; inProgress: number; fixed: number; verified: number; waived: number; overdue: number; awaitingCheck: number; highOpen: number };
type PlanForm = { id?: string; title: string; scope: string; auditor: string; plannedFor: string; status: string; summary: string };
type FindingForm = Omit<Finding, "id" | "planTitle" | "ownerName" | "fixedAt" | "fixedByName" | "verifiedAt" | "verifiedByName" | "selfVerified" | "dueAt"> & { id?: string; due: string };

const PLAN_STATUS: Record<string, string> = { PLANNED: "Planned", IN_PROGRESS: "In progress", DONE: "Done", CANCELLED: "Cancelled" };
const STATUS: Record<string, string> = { OPEN: "Open", IN_PROGRESS: "Being fixed", FIXED: "Fixed, not checked", VERIFIED: "Fixed and checked", WAIVED: "Waived" };
const SEVERITY: Record<string, string> = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const blankPlan = (): PlanForm => ({ title: "", scope: "", auditor: "", plannedFor: "", status: "PLANNED", summary: "" });
const blankFinding = (planId: string | null): FindingForm => ({ planId, title: "", detail: "", area: "", severity: "MEDIUM", owner: null, due: "", status: "OPEN", correctiveAction: "", verificationNote: "" });

function PlanEditor({ f, set, onSave, onCancel, busy }: { f: PlanForm; set: (p: Partial<PlanForm>) => void; onSave: () => void; onCancel: () => void; busy: boolean }) {
  return (
    <div className="grid gap-3 rounded-lg border border-rule p-4 md:grid-cols-2">
      <TextField label="Audit name" value={f.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
      <TextField label="Auditor (person or firm)" value={f.auditor} maxLength={200} onChange={(e) => set({ auditor: e.target.value })} />
      <TextField label="Planned for" type="date" value={f.plannedFor} onChange={(e) => set({ plannedFor: e.target.value })} />
      <SelectField label="Status" value={f.status} onChange={(e) => set({ status: e.target.value })}>{Object.entries(PLAN_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
      <div className="md:col-span-2"><TextArea label="What the audit covers" value={f.scope} maxLength={3000} rows={2} onChange={(v) => set({ scope: v })} /></div>
      <div className="md:col-span-2"><TextArea label="Result in a few lines" value={f.summary} maxLength={3000} rows={2} onChange={(v) => set({ summary: v })} /></div>
      <div className="flex gap-2 md:col-span-2"><Button disabled={busy || f.title.trim().length < 3} onClick={onSave}>Save audit</Button><Button variant="quiet" onClick={onCancel}>Cancel</Button></div>
    </div>
  );
}

function FindingEditor({ f, set, plans, members, onSave, onCancel, busy, was }: {
  f: FindingForm; set: (p: Partial<FindingForm>) => void; plans: Plan[]; members: { userId: string; displayName: string }[]; onSave: () => void; onCancel: () => void; busy: boolean; was: string | null;
}) {
  const locked = was === "VERIFIED";
  return (
    <div className="grid gap-3 rounded-lg border border-rule p-4 md:grid-cols-2">
      <div className="md:col-span-2"><TextField label="Finding" value={f.title} maxLength={200} disabled={locked} onChange={(e) => set({ title: e.target.value })} /></div>
      <div className="md:col-span-2"><TextArea label="What the auditor found" value={f.detail} maxLength={3000} rows={2} onChange={(v) => set({ detail: v })} /></div>
      <SelectField label="Audit" value={f.planId ?? ""} onChange={(e) => set({ planId: e.target.value || null })}><option value="">Not tied to an audit</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</SelectField>
      <TextField label="Area (for example Vendors)" value={f.area} maxLength={120} onChange={(e) => set({ area: e.target.value })} />
      <SelectField label="How serious" value={f.severity} onChange={(e) => set({ severity: e.target.value })}>{Object.entries(SEVERITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
      <SelectField label="Who fixes it" value={f.owner ?? ""} onChange={(e) => set({ owner: e.target.value || null })}><option value="">Nobody yet</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}</SelectField>
      <TextField label="Fix by" type="date" value={f.due} onChange={(e) => set({ due: e.target.value })} />
      <SelectField label="Status" value={f.status} disabled={locked} onChange={(e) => set({ status: e.target.value })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
      {(f.status === "FIXED" || f.status === "VERIFIED" || f.correctiveAction) && (
        <div className="md:col-span-2"><TextArea label="Corrective action taken" value={f.correctiveAction} maxLength={3000} rows={2} onChange={(v) => set({ correctiveAction: v })} /></div>
      )}
      {(f.status === "VERIFIED" || f.status === "WAIVED") && (
        <div className="md:col-span-2"><TextArea label={f.status === "WAIVED" ? "Why it is waived" : "How you checked the fix"} value={f.verificationNote} maxLength={2000} rows={2} onChange={(v) => set({ verificationNote: v })} /></div>
      )}
      {locked && <p className="text-sm text-muted md:col-span-2">This finding is closed. Raise a new finding if the problem comes back.</p>}
      <div className="flex gap-2 md:col-span-2"><Button disabled={busy || locked || f.title.trim().length < 3} onClick={onSave}>Save finding</Button><Button variant="quiet" onClick={onCancel}>Cancel</Button></div>
    </div>
  );
}

export function AuditProgrammePage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/audit-programme`;
  const plans = useQuery({ queryKey: ["audit-plans", orgId], queryFn: () => api.get<{ data: Plan[] }>(`${base}/plans`).then((r) => r.data) });
  const findings = useQuery({ queryKey: ["audit-findings", orgId], queryFn: () => api.get<{ summary: Summary; data: Finding[] }>(`${base}/findings`) });
  const members = useMembers(orgId);
  const [plan, setPlan] = useState<PlanForm | null>(null);
  const [fin, setFin] = useState<FindingForm | null>(null);
  const [filter, setFilter] = useState("");
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = () => Promise.all(["audit-plans", "audit-findings"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] })));
  const savePlan = useMutation({
    mutationFn: (f: PlanForm) => { const body = { title: f.title, scope: f.scope, auditor: f.auditor, plannedFor: f.plannedFor || null, status: f.status, summary: f.summary }; return f.id ? api.request("PUT", `${base}/plans/${f.id}`, body) : api.post(`${base}/plans`, body); },
    onSuccess: async () => { await refresh(); setPlan(null); setFlash({ tone: "success", text: "Audit saved." }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const saveFinding = useMutation({
    mutationFn: (f: FindingForm) => {
      const body = { planId: f.planId, title: f.title, detail: f.detail, area: f.area, severity: f.severity, owner: f.owner, dueAt: toIso(f.due), status: f.status, correctiveAction: f.correctiveAction, verificationNote: f.verificationNote };
      return f.id ? api.request("PUT", `${base}/findings/${f.id}`, body) : api.post(`${base}/findings`, body);
    },
    onSuccess: async () => { await refresh(); setFin(null); setFlash({ tone: "success", text: "Finding saved." }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const s = findings.data?.summary;
  const rows = (findings.data?.data ?? []).filter((f) => !filter || (filter === "none" ? !f.planId : f.planId === filter));
  const planList = plans.data ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Audits and findings">Plan your audits, write down what each one finds, and track the fix until someone checks it. Overdue findings also show up under Tasks.</PageHeader>
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {s && s.total > 0 && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-5">
          {([["Findings", s.total, false], ["Still to fix", s.open + s.inProgress, false], ["Past the due date", s.overdue, s.overdue > 0], ["Fixed, not checked", s.fixed, s.awaitingCheck > 0], ["Fixed and checked", s.verified, false]] as const).map(([l, v, bad]) => (
            <div key={l}><dd className={`text-xl font-semibold ${bad ? "text-danger" : ""}`}>{v}</dd><dt className="text-sm text-muted">{l}</dt></div>
          ))}
        </dl>
      )}
      <Panel title="Audits" description="Internal reviews, customer security reviews and external audits." actions={manage && !plan ? <Button onClick={() => setPlan(blankPlan())}>Plan an audit</Button> : undefined}>
        {plan && <PlanEditor f={plan} set={(p) => setPlan({ ...plan, ...p })} busy={savePlan.isPending} onSave={() => savePlan.mutate(plan)} onCancel={() => setPlan(null)} />}
        {plans.data && planList.length === 0 && !plan && <Empty title="No audits yet">Plan your first audit, or add findings without one.</Empty>}
        {planList.length > 0 && (
          <Table caption="Audits" head={["Audit", "Auditor", "Planned for", "Status", "Findings", ""]}>
            {planList.map((p) => (
              <tr key={p.id} className="border-t border-rule">
                <td className="p-3 font-medium">{p.title}</td><td className="p-3 text-sm">{p.auditor || "–"}</td><td className="p-3 text-sm">{day(p.plannedFor)}</td>
                <td className="p-3 text-sm">{PLAN_STATUS[p.status] ?? p.status}</td><td className="p-3 text-sm">{p.findings} ({p.openFindings} open)</td>
                <td className="p-3">{manage && <Button variant="quiet" onClick={() => setPlan({ id: p.id, title: p.title, scope: p.scope, auditor: p.auditor, plannedFor: p.plannedFor ?? "", status: p.status, summary: p.summary })}>Edit</Button>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      <Panel title="Findings and corrective actions" description="A finding is closed only after the fix is written down and then checked."
        actions={<div className="flex items-end gap-2">
          <SelectField label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">All findings</option><option value="none">Not tied to an audit</option>{planList.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</SelectField>
          {manage && !fin && <Button onClick={() => setFin(blankFinding(filter && filter !== "none" ? filter : null))}>Add a finding</Button>}
        </div>}>
        {fin && <FindingEditor f={fin} set={(p) => setFin({ ...fin, ...p })} plans={planList} members={members.data ?? []} busy={saveFinding.isPending} was={fin.id ? (findings.data?.data.find((x) => x.id === fin.id)?.status ?? null) : null}
          onSave={() => saveFinding.mutate(fin)} onCancel={() => setFin(null)} />}
        {findings.isError && <Notice tone="error">{errorText(findings.error)}</Notice>}
        {findings.data && rows.length === 0 && !fin && <Empty title="No findings">Nothing recorded here yet.</Empty>}
        {rows.length > 0 && (
          <Table caption="Audit findings" head={["Finding", "How serious", "Who", "Fix by", "Status", ""]}>
            {rows.map((f) => {
              const late = (f.status === "OPEN" || f.status === "IN_PROGRESS") && f.dueAt && new Date(f.dueAt) < new Date();
              return (
                <tr key={f.id} className="border-t border-rule align-top">
                  <td className="p-3"><div className="font-medium">{f.title}</div><div className="text-xs text-muted">{[f.planTitle, f.area].filter(Boolean).join(" · ") || "No audit"}</div></td>
                  <td className="p-3"><Badge tone={f.severity === "HIGH" ? "danger" : f.severity === "MEDIUM" ? "caution" : "notary"}>{SEVERITY[f.severity]}</Badge></td>
                  <td className="p-3 text-sm">{f.ownerName ?? "–"}</td>
                  <td className={`p-3 text-sm ${late ? "font-semibold text-danger" : ""}`}>{day(f.dueAt)}{late ? " (late)" : ""}</td>
                  <td className="p-3 text-sm">{STATUS[f.status] ?? f.status}
                    {f.fixedByName && <div className="text-xs text-muted">Fixed by {f.fixedByName} on {day(f.fixedAt)}</div>}
                    {f.verifiedByName && <div className="text-xs text-muted">Checked by {f.verifiedByName} on {day(f.verifiedAt)}{f.selfVerified ? ". Same person who fixed it." : ""}</div>}
                  </td>
                  <td className="p-3">{manage && <Button variant="quiet" onClick={() => setFin({ id: f.id, planId: f.planId, title: f.title, detail: f.detail, area: f.area, severity: f.severity, owner: f.owner, due: fromIso(f.dueAt), status: f.status, correctiveAction: f.correctiveAction, verificationNote: f.verificationNote })}>Edit</Button>}</td>
                </tr>
              );
            })}
          </Table>
        )}
      </Panel>
    </div>
  );
}
