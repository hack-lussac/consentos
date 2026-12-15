import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { Badge, Button, Empty, Notice, SelectField, Table, TextField } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { api } from "../../lib/api";
import {
  dsrApi, errorText, EVIDENCE_CATEGORIES, fmtDate, fmtDateTime, label, remaining, saveBlob, slaTone,
  type Approval, type Member, type RegisterRow, type Workspace,
} from "./api";

type Tab = "overview" | "tasks" | "approvals" | "fulfillment" | "communication" | "evidence" | "audit";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "overview", label: "Overview & SLA" }, { id: "tasks", label: "Tasks & discovery" }, { id: "approvals", label: "Approvals" },
  { id: "fulfillment", label: "Fulfillment" }, { id: "communication", label: "Communication" }, { id: "evidence", label: "Evidence & release" },
  { id: "audit", label: "Audit trail" },
];
const area = "w-full rounded-md border border-rule bg-surface px-3 py-2 text-sm";
const card = "rounded-md border border-rule bg-surface p-4";

function Area({ label: l, value, onChange, rows = 3, hint }: { label: string; value: string; onChange: (v: string) => void; rows?: number; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-semibold">
      {l}
      <textarea className={area} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="text-xs font-normal text-muted">{hint}</span>}
    </label>
  );
}

function MemberSelect({ label: l, members, value, onChange, filter, allowEmpty = "Unassigned" }: {
  label: string; members: Member[]; value: string; onChange: (v: string) => void; filter?: (m: Member) => boolean; allowEmpty?: string;
}) {
  const list = filter ? members.filter(filter) : members;
  return (
    <SelectField label={l} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{allowEmpty}</option>
      {list.map((m) => <option key={m.userId} value={m.userId}>{m.displayName} ({m.roleName})</option>)}
    </SelectField>
  );
}

export function RequestWorkspace({ orgId, request, can, onClose }: { orgId: string; request: RegisterRow; can: (p: string) => boolean; onClose: () => void }) {
  const client = useMemo(() => dsrApi(orgId), [orgId]);
  const qc = useQueryClient();
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const rid = request.id;
  const key = ["dsr-ws", orgId, rid];

  const ws = useQuery({ queryKey: key, queryFn: () => client.workspace(rid), retry: false });
  const members = useQuery({ queryKey: ["dsr-members", orgId], queryFn: client.members, staleTime: 60_000 });
  const memberList = members.data ?? [];
  const who = (id: string | null | undefined) => (id ? memberList.find((m) => m.userId === id)?.displayName ?? (id === user?.id ? "You" : "Former member") : "—");

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["dsr-ws", orgId, rid] });
    await qc.invalidateQueries({ queryKey: ["dsr-tab", orgId, rid] });
    await qc.invalidateQueries({ queryKey: ["dsr-register", orgId] });
    await qc.invalidateQueries({ queryKey: ["dsr-dashboard", orgId] });
  };
  const action = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: async () => { await refresh(); },
    onError: (e) => setNotice({ tone: "error", text: errorText(e) }),
  });
  const run = (fn: () => Promise<unknown>, ok: string, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    setNotice(null);
    action.mutate(fn, { onSuccess: () => setNotice({ tone: "success", text: ok }) });
  };
  const busy = action.isPending;

  return (
    <section aria-labelledby="ws-title" className="flex flex-col gap-4 border-t border-rule pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="ws-title" className="text-lg font-semibold">{request.subjectName} · {label(request.type)}</h2>
          <p className="text-sm text-muted">{request.subjectEmail} · received {fmtDate(request.createdAt)} · <span className="tabular">{rid.slice(0, 8)}</span></p>
        </div>
        <Button variant="secondary" onClick={onClose}>Close request</Button>
      </div>
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      {ws.isLoading && <p className="text-sm text-muted">Loading workspace…</p>}
      {ws.isError && <Notice tone="error">{errorText(ws.error)}</Notice>}
      {ws.data && (
        <>
          <Summary ws={ws.data} />
          <div role="tablist" aria-label="Request sections" className="flex gap-1 overflow-x-auto border-b border-rule pb-2">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                className={clsx("shrink-0 rounded-md px-3 py-1.5 text-sm", tab === t.id ? "bg-notary/10 font-semibold text-notary" : "text-muted hover:bg-rule/40")}>
                {t.label}
              </button>
            ))}
          </div>
          <div role="tabpanel">
            {tab === "overview" && <OverviewTab ws={ws.data} client={client} rid={rid} can={can} run={run} busy={busy} members={memberList} />}
            {tab === "tasks" && <TasksTab ws={ws.data} client={client} rid={rid} can={can} run={run} busy={busy} members={memberList} who={who} userId={user?.id} />}
            {tab === "approvals" && <ApprovalsTab ws={ws.data} client={client} rid={rid} orgId={orgId} can={can} run={run} busy={busy} members={memberList} who={who} userId={user?.id} />}
            {tab === "fulfillment" && <FulfillmentTab ws={ws.data} client={client} rid={rid} orgId={orgId} can={can} run={run} busy={busy} who={who} requestType={request.type} />}
            {tab === "communication" && <CommunicationTab client={client} rid={rid} orgId={orgId} can={can} run={run} busy={busy} who={who} stage={ws.data.workflow.stage} />}
            {tab === "evidence" && <EvidenceTab client={client} rid={rid} orgId={orgId} can={can} run={run} busy={busy} who={who} stage={ws.data.workflow.stage} setNotice={setNotice} refresh={refresh} />}
            {tab === "audit" && <AuditTab client={client} rid={rid} orgId={orgId} can={can} who={who} />}
          </div>
        </>
      )}
    </section>
  );
}

function Summary({ ws }: { ws: Workspace }) {
  const pct = Math.min(100, Math.max(0, ws.sla.elapsedPct));
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat k="Stage" v={<Badge tone="notary">{label(ws.workflow.stage)}</Badge>} />
      <Stat k="SLA" v={<Badge tone={slaTone(ws.sla.status)}>{label(ws.sla.status)}</Badge>} sub={ws.workflow.completedAt ? `Responded ${fmtDate(ws.workflow.completedAt)}` : ws.workflow.pausedAt ? "Clock paused" : remaining(ws.sla.remainingMs)} />
      <Stat k="Due" v={fmtDate(ws.workflow.dueAt)} sub={ws.workflow.dueAt !== ws.workflow.originalDueAt ? `Originally ${fmtDate(ws.workflow.originalDueAt)}` : ws.sla.policy.name} />
      <Stat k="Escalation" v={ws.workflow.escalationLevel ? `Level ${ws.workflow.escalationLevel}` : "None"} sub={`${ws.evidenceCount} evidence file(s)`} />
      <div className="sm:col-span-2 lg:col-span-4" aria-label={`SLA time elapsed ${pct}%`}>
        <div className="h-2 w-full overflow-hidden rounded bg-rule/60">
          <div className={clsx("h-2", pct >= 100 ? "bg-danger" : pct >= 80 ? "bg-caution" : "bg-notary")} style={{ width: `${pct}%` }} />
        </div>
      </div>
    </div>
  );
}
const Stat = ({ k, v, sub }: { k: string; v: ReactNode; sub?: string }) => (
  <div className={card}><p className="text-xs text-muted">{k}</p><div className="mt-1 font-semibold">{v}</div>{sub && <p className="mt-1 text-xs text-muted">{sub}</p>}</div>
);

interface TabProps { client: ReturnType<typeof dsrApi>; rid: string; can: (p: string) => boolean; run: (fn: () => Promise<unknown>, ok: string, confirm?: string) => void; busy: boolean }

function OverviewTab({ ws, client, rid, can, run, busy, members }: TabProps & { ws: Workspace; members: Member[] }) {
  const [to, setTo] = useState(ws.allowedNextStages[0] ?? "");
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("14");
  const [just, setJust] = useState("");
  const [approver, setApprover] = useState("");
  const r = ws.readiness;
  const checks: Array<[string, boolean]> = [
    ["At least one system search recorded", r.discoveryRecordCount > 0],
    ["No open discovery tasks", r.openDiscoveryTasks === 0],
    ["No open fulfillment tasks", r.openFulfillmentTasks === 0],
    ["Fulfillment reviewer-verified", r.fulfillmentStatus === "VERIFIED" || r.fulfillmentStatus === "EXCEPTION" || r.fulfillmentStatus === "COMPLETED"],
    ["Final response approved", r.approvedFinalResponse],
    ["Outcome sent to the person", r.subjectNotifiedOfOutcome],
  ];
  const canExtend = ws.sla.policy.maxExtensions > 0 && ws.sla.policy.maxExtensionDays > 0 && !ws.workflow.completedAt;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className={card}>
        <h3 className="font-semibold">Readiness</h3>
        <ul className="mt-2 space-y-1 text-sm">
          {checks.map(([t, ok]) => <li key={t} className="flex gap-2"><span aria-hidden className={ok ? "text-notary" : "text-muted"}>{ok ? "✓" : "○"}</span><span className={ok ? "" : "text-muted"}>{t}</span></li>)}
        </ul>
        <p className="mt-3 text-xs text-muted">Policy: {ws.sla.policy.name} — {ws.sla.policy.responseDays} {ws.sla.policy.dayType.toLowerCase()} days{ws.sla.policy.allowClockPause ? ", clock pauses while awaiting the subject" : ""}. Separation of duties {ws.workflow.separationOfDutiesRequired ? "enforced" : "not required"}.</p>
      </div>
      <div className={card}>
        <h3 className="font-semibold">Move stage</h3>
        {ws.allowedNextStages.length === 0 ? <p className="mt-2 text-sm text-muted">No manual transition is available. Approval stages are entered from the Approvals tab.</p> : (
          <form className="mt-2 grid gap-3" onSubmit={(e) => { e.preventDefault(); run(() => client.transition(rid, { to, reason: reason.trim() || undefined, expectedVersion: ws.workflow.version }), `Moved to ${label(to)}.`); }}>
            <SelectField label="Next stage" value={to} onChange={(e) => setTo(e.target.value)}>
              {ws.allowedNextStages.map((s) => <option key={s} value={s}>{label(s)}</option>)}
            </SelectField>
            <TextField label="Reason" hint="Required when closing a request that is awaiting subject information." value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button disabled={!can("dsr:manage") || busy}>Apply transition</Button>
          </form>
        )}
      </div>
      <div className={card}>
        <h3 className="font-semibold">Deadline extension</h3>
        {ws.extensions.length > 0 && <ul className="mt-2 space-y-1 text-sm">{ws.extensions.map((x) => <li key={x.id}><Badge tone={x.status === "APPROVED" ? "notary" : x.status === "REJECTED" ? "danger" : "caution"}>{label(x.status)}</Badge> {x.extensionDays} days{x.newDueAt ? ` → ${fmtDate(x.newDueAt)}` : ""}</li>)}</ul>}
        {canExtend ? (
          <form className="mt-2 grid gap-3" onSubmit={(e) => { e.preventDefault(); run(() => client.requestExtension(rid, { extensionDays: Number(days), justification: just, assignedApproverId: approver || null }), "Extension requested for approval."); }}>
            <TextField label="Extra days" type="number" min={1} max={ws.sla.policy.maxExtensionDays} value={days} onChange={(e) => setDays(e.target.value)} hint={`Policy allows ${ws.sla.policy.maxExtensions} extension(s), up to ${ws.sla.policy.maxExtensionDays} days in total.`} />
            <Area label="Justification" value={just} onChange={setJust} hint="At least 20 characters. Internal only; the subject receives a generic notice." />
            <MemberSelect label="Approver (optional)" members={members} value={approver} onChange={setApprover} filter={(m) => m.approvalStages.includes("DEADLINE_EXTENSION")} allowEmpty="Any eligible approver" />
            <Button variant="secondary" disabled={!can("dsr:extension_request") || busy}>Request extension</Button>
          </form>
        ) : <p className="mt-2 text-sm text-muted">The SLA policy does not allow extensions{ws.workflow.completedAt ? ", or the response was already delivered" : ""}.</p>}
      </div>
      <div className={card}>
        <h3 className="font-semibold">Escalations</h3>
        {ws.escalations.length === 0 ? <p className="mt-2 text-sm text-muted">No escalations. The SLA worker escalates at risk, overdue and 7-days-overdue requests.</p> : (
          <ul className="mt-2 space-y-1 text-sm">{ws.escalations.map((e) => <li key={e.id}><Badge tone={e.level >= 2 ? "danger" : "caution"}>Level {e.level}</Badge> {e.reason} · {fmtDateTime(e.createdAt)}</li>)}</ul>
        )}
      </div>
    </div>
  );
}

function TasksTab({ ws, client, rid, can, run, busy, members, who, userId }: TabProps & { ws: Workspace; members: Member[]; who: (id: string | null) => string; userId?: string }) {
  const [t, setT] = useState({ type: "DISCOVERY", title: "", systemName: "", department: "", assigneeId: "", dueAt: "", description: "" });
  const [d, setD] = useState({ taskId: "", systemName: "", systemIdentifier: "", searchCriteriaSummary: "", result: "DATA_FOUND", recordCountEstimate: "", notes: "" });
  const manage = can("dsr:manage");
  const discoveryTasks = ws.tasks.filter((x) => x.type === "DISCOVERY" && x.status !== "CANCELLED");
  return (
    <div className="flex flex-col gap-5">
      {ws.tasks.length === 0 ? <Empty title="No tasks yet">Create a discovery task for each system that may hold the subject’s data.</Empty> : (
        <Table caption="Tasks" head={["Task", "Assignee", "Due", "Status"]}>
          {ws.tasks.map((x) => {
            const mine = x.assigneeId === userId;
            return (
              <tr key={x.id}>
                <td className="px-3 py-2"><p className="font-medium">{x.title}</p><p className="text-xs text-muted">{label(x.type)}{x.systemName ? ` · ${x.systemName}` : ""}{x.department ? ` · ${x.department}` : ""}</p></td>
                <td className="px-3 py-2">{manage ? (
                  <select aria-label={`Assignee for ${x.title}`} className="rounded-md border border-rule bg-surface px-2 py-1 text-sm" value={x.assigneeId ?? ""} disabled={busy}
                    onChange={(e) => run(() => client.updateTask(x.id, { assigneeId: e.target.value || null }), "Task reassigned.")}>
                    <option value="">Unassigned</option>
                    {members.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
                  </select>) : who(x.assigneeId)}</td>
                <td className="px-3 py-2">{fmtDate(x.dueAt)}</td>
                <td className="px-3 py-2">{manage || mine ? (
                  <select aria-label={`Status for ${x.title}`} className="rounded-md border border-rule bg-surface px-2 py-1 text-sm" value={x.status} disabled={busy}
                    onChange={(e) => run(() => client.updateTask(x.id, { status: e.target.value }), "Task updated.")}>
                    {["OPEN", "IN_PROGRESS", "BLOCKED", "COMPLETED", "CANCELLED"].map((s) => <option key={s} value={s}>{label(s)}</option>)}
                  </select>) : <Badge>{label(x.status)}</Badge>}</td>
              </tr>
            );
          })}
        </Table>
      )}
      {manage && (
        <form className={clsx(card, "grid gap-3 md:grid-cols-2")} onSubmit={(e) => { e.preventDefault(); run(() => client.createTask(rid, { type: t.type, title: t.title, systemName: t.systemName || null, department: t.department || null, assigneeId: t.assigneeId || null, dueAt: t.dueAt ? new Date(`${t.dueAt}T23:59:59`).toISOString() : null, description: t.description || null }), "Task created."); setT({ ...t, title: "", systemName: "", description: "" }); }}>
          <h3 className="font-semibold md:col-span-2">Create task</h3>
          <SelectField label="Type" value={t.type} onChange={(e) => setT({ ...t, type: e.target.value })}>{["DISCOVERY", "FULFILLMENT", "REVIEW", "OTHER"].map((s) => <option key={s} value={s}>{label(s)}</option>)}</SelectField>
          <TextField label="Title" required minLength={3} value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} placeholder="Search records in CRM" />
          <TextField label="System" value={t.systemName} onChange={(e) => setT({ ...t, systemName: e.target.value })} />
          <TextField label="Department" value={t.department} onChange={(e) => setT({ ...t, department: e.target.value })} />
          <MemberSelect label="Assignee" members={members} value={t.assigneeId} onChange={(v) => setT({ ...t, assigneeId: v })} />
          <TextField label="Due date" type="date" value={t.dueAt} onChange={(e) => setT({ ...t, dueAt: e.target.value })} />
          <div className="md:col-span-2"><Area label="Description" value={t.description} onChange={(v) => setT({ ...t, description: v })} /></div>
          <div><Button disabled={busy}>Create task</Button></div>
        </form>
      )}
      <h3 className="font-semibold">System discovery</h3>
      {ws.discoveries.length === 0 ? <Empty title="No searches recorded">Record a search for every system, including systems where nothing was found.</Empty> : (
        <Table caption="Discovery records" head={["System", "Result", "Records", "Criteria", "By"]}>
          {ws.discoveries.map((x) => (
            <tr key={x.id}>
              <td className="px-3 py-2 font-medium">{x.systemName}</td>
              <td className="px-3 py-2"><Badge tone={x.result === "ERROR" ? "danger" : x.result === "NO_DATA_FOUND" ? "neutral" : "notary"}>{label(x.result)}</Badge></td>
              <td className="px-3 py-2 tabular">{x.recordCountEstimate ?? "—"}</td>
              <td className="px-3 py-2 text-muted">{x.searchCriteriaSummary}</td>
              <td className="px-3 py-2">{who(x.searchedById)} · {fmtDate(x.searchedAt)}</td>
            </tr>
          ))}
        </Table>
      )}
      {(manage || discoveryTasks.some((x) => x.assigneeId === userId)) && (
        <form className={clsx(card, "grid gap-3 md:grid-cols-2")} onSubmit={(e) => { e.preventDefault(); run(() => client.recordDiscovery(rid, { taskId: d.taskId || null, systemName: d.systemName, systemIdentifier: d.systemIdentifier || null, searchCriteriaSummary: d.searchCriteriaSummary, result: d.result, recordCountEstimate: d.recordCountEstimate ? Number(d.recordCountEstimate) : null, notes: d.notes || null }), "Search recorded."); setD({ ...d, systemName: "", searchCriteriaSummary: "", notes: "", recordCountEstimate: "" }); }}>
          <h3 className="font-semibold md:col-span-2">Record a system search</h3>
          <SelectField label="Related task" value={d.taskId} onChange={(e) => { const task = discoveryTasks.find((x) => x.id === e.target.value); setD({ ...d, taskId: e.target.value, systemName: task?.systemName ?? d.systemName }); }}>
            <option value="">No task</option>
            {discoveryTasks.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
          </SelectField>
          <TextField label="System" required value={d.systemName} onChange={(e) => setD({ ...d, systemName: e.target.value })} />
          <TextField label="Search criteria" required minLength={3} hint="Describe the criteria (e.g. “verified email address”). Never paste the actual value." value={d.searchCriteriaSummary} onChange={(e) => setD({ ...d, searchCriteriaSummary: e.target.value })} />
          <SelectField label="Result" value={d.result} onChange={(e) => setD({ ...d, result: e.target.value })}>{["DATA_FOUND", "NO_DATA_FOUND", "PARTIAL", "ERROR"].map((s) => <option key={s} value={s}>{label(s)}</option>)}</SelectField>
          <TextField label="Estimated records" type="number" min={0} value={d.recordCountEstimate} onChange={(e) => setD({ ...d, recordCountEstimate: e.target.value })} />
          <TextField label="System identifier" value={d.systemIdentifier} onChange={(e) => setD({ ...d, systemIdentifier: e.target.value })} />
          <div className="md:col-span-2"><Area label="Notes" value={d.notes} onChange={(v) => setD({ ...d, notes: v })} /></div>
          <div><Button disabled={busy}>Save search</Button></div>
        </form>
      )}
    </div>
  );
}

const APPROVAL_STAGES = ["FINAL_RESPONSE", "REQUEST_REJECTION", "ERASURE_EXECUTION", "EXPORT_RELEASE"] as const;

function ApprovalsTab({ ws, client, rid, orgId, can, run, busy, members, who, userId }: TabProps & { ws: Workspace; orgId: string; members: Member[]; who: (id: string | null) => string; userId?: string }) {
  const [stage, setStage] = useState<(typeof APPROVAL_STAGES)[number]>("FINAL_RESPONSE");
  const [approver, setApprover] = useState("");
  const [entity, setEntity] = useState("");
  const [reason, setReason] = useState("");
  const evidence = useQuery({ queryKey: ["dsr-tab", orgId, rid, "evidence"], queryFn: () => client.evidence(rid), enabled: can("evidence:read") });
  const deliverables = (evidence.data ?? []).filter((e) => e.isSubjectDeliverable);
  return (
    <div className="flex flex-col gap-5">
      {ws.approvals.length === 0 ? <Empty title="No approvals requested" /> : (
        <div className="flex flex-col gap-3">
          {ws.approvals.map((a) => <ApprovalCard key={a.id} a={a} client={client} rid={rid} can={can} run={run} busy={busy} who={who} userId={userId} />)}
        </div>
      )}
      {can("dsr:manage") && (
        <form className={clsx(card, "grid gap-3 md:grid-cols-2")} onSubmit={(e) => { e.preventDefault(); run(() => client.requestApproval(rid, { stage, assignedApproverId: approver || null, subjectEntityId: stage === "EXPORT_RELEASE" ? entity || null : null, reason: reason.trim() || undefined }), "Submitted for approval."); }}>
          <h3 className="font-semibold md:col-span-2">Request approval</h3>
          <SelectField label="What needs approval" value={stage} onChange={(e) => setStage(e.target.value as typeof stage)}>
            {APPROVAL_STAGES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </SelectField>
          <MemberSelect label="Approver (optional)" members={members} value={approver} onChange={setApprover} allowEmpty="Any eligible approver"
            filter={(m) => m.userId !== userId && m.approvalStages.includes(stage)} />
          {stage === "EXPORT_RELEASE" && (
            <SelectField label="Deliverable to release" value={entity} onChange={(e) => setEntity(e.target.value)}>
              <option value="">Select a subject deliverable…</option>
              {deliverables.map((e) => <option key={e.id} value={e.id}>{e.fileName}</option>)}
            </SelectField>
          )}
          {stage === "REQUEST_REJECTION" && <div className="md:col-span-2"><Area label="Grounds for rejection" value={reason} onChange={setReason} hint="At least 20 characters. Recorded as an internal reviewer note." /></div>}
          <p className="text-xs text-muted md:col-span-2">Approvers must hold the stage permission. With separation of duties, the requester, preparer and reviewer cannot approve.</p>
          <div><Button disabled={busy}>Submit for approval</Button></div>
        </form>
      )}
    </div>
  );
}

function ApprovalCard({ a, client, can, run, busy, who, userId }: TabProps & { a: Approval; who: (id: string | null) => string; userId?: string }) {
  const [note, setNote] = useState("");
  const [rejection, setRejection] = useState("");
  const pending = a.status === "PENDING";
  const mayDecide = pending && can("dsr:approve") && a.requestedById !== userId && (!a.assignedApproverId || a.assignedApproverId === userId);
  return (
    <div className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">{label(a.stage)}</p>
        <Badge tone={a.status === "APPROVED" ? "notary" : a.status === "REJECTED" ? "danger" : a.status === "PENDING" ? "caution" : "neutral"}>{label(a.status)}</Badge>
      </div>
      <p className="mt-1 text-xs text-muted">Requested by {who(a.requestedById)} · {fmtDateTime(a.requestedAt)} · Approver {a.assignedApproverId ? who(a.assignedApproverId) : "any eligible"}</p>
      {a.decidedAt && <p className="mt-1 text-sm">Decided by {who(a.decidedById)} on {fmtDateTime(a.decidedAt)}{a.decisionNote ? ` — ${a.decisionNote}` : ""}{a.rejectionReason ? ` — ${a.rejectionReason}` : ""}</p>}
      {mayDecide && (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <TextField label="Decision note" value={note} onChange={(e) => setNote(e.target.value)} />
          <TextField label="Rejection reason" hint="Required to reject (10+ characters)." value={rejection} onChange={(e) => setRejection(e.target.value)} />
          <div className="flex gap-2 md:col-span-2">
            <Button disabled={busy} onClick={() => run(() => client.decide(a.id, { decision: "APPROVE", note: note || undefined }), "Approved.", a.stage === "ERASURE_EXECUTION" ? "Approve erasure execution? Deletion will be carried out in external systems." : undefined)}>Approve</Button>
            <Button variant="danger" disabled={busy || rejection.trim().length < 10} onClick={() => run(() => client.decide(a.id, { decision: "REJECT", note: note || undefined, rejectionReason: rejection }), "Rejected.")}>Reject</Button>
          </div>
        </div>
      )}
      {pending && (a.requestedById === userId || can("dsr:manage")) && (
        <div className="mt-2"><Button variant="quiet" disabled={busy} onClick={() => run(() => client.cancelApproval(a.id), "Approval cancelled.", "Cancel this approval request?")}>Cancel request</Button></div>
      )}
    </div>
  );
}

function FulfillmentTab({ ws, client, rid, orgId, can, run, busy, who, requestType }: TabProps & { ws: Workspace; orgId: string; who: (id: string | null) => string; requestType: string }) {
  const f = ws.fulfillment;
  const [notes, setNotes] = useState("");
  const [review, setReview] = useState("");
  const [exc, setExc] = useState({ systemName: "", legalBasis: "", details: "", retainedUntil: "" });
  const [del, setDel] = useState({ systems: "", note: "", evidenceIds: [] as string[] });
  const evidence = useQuery({ queryKey: ["dsr-tab", orgId, rid, "evidence"], queryFn: () => client.evidence(rid), enabled: requestType === "ERASURE" && can("evidence:read") });
  if (!f) return <Empty title="Fulfillment record not found" />;
  const editable = ["DISCOVERY", "FULFILLMENT"].includes(ws.workflow.stage) && ["NOT_STARTED", "IN_PROGRESS", "EXCEPTION"].includes(f.status);
  const protectedKeys = new Set(["deletion_confirmed", "export_prepared"]);
  return (
    <div className="flex flex-col gap-5">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Checklist</h3><Badge tone={f.status === "VERIFIED" || f.status === "COMPLETED" ? "notary" : f.status === "EXCEPTION" ? "caution" : "neutral"}>{label(f.status)}</Badge></div>
        <ul className="mt-3 divide-y divide-rule">
          {f.checklist.map((i) => (
            <li key={i.key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={i.done} disabled={!editable || !can("dsr:manage") || busy || protectedKeys.has(i.key)}
                  onChange={(e) => run(() => client.checklist(rid, i.key, { done: e.target.checked }), "Checklist updated.")} />
                <span>{i.label}{i.required ? "" : " (optional)"}{protectedKeys.has(i.key) && <span className="block text-xs text-muted">Completed by its dedicated action ({i.key === "export_prepared" ? "upload a subject deliverable" : "confirm deletion"}).</span>}</span>
              </label>
              {i.done && <span className="text-xs text-muted">{who(i.doneById ?? null)} · {fmtDate(i.doneAt)}</span>}
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={card}>
          <h3 className="font-semibold">Submit for review</h3>
          <p className="text-xs text-muted">Prepared by {who(f.preparedById)}. The request must be in Fulfillment with every required item done.</p>
          <div className="mt-2"><Area label="Completion notes" value={notes} onChange={setNotes} /></div>
          <Button className="mt-2" disabled={!can("dsr:manage") || busy || ws.workflow.stage !== "FULFILLMENT"} onClick={() => run(() => client.submitForReview(rid, notes), "Submitted for review.")}>Submit for review</Button>
        </div>
        <div className={card}>
          <h3 className="font-semibold">Reviewer verification</h3>
          <p className="text-xs text-muted">{f.verifiedById ? `Verified by ${who(f.verifiedById)}.` : "The reviewer must be different from the preparer."}{f.verificationNote ? ` Last note: ${f.verificationNote}` : ""}</p>
          <div className="mt-2"><Area label="Review note" value={review} onChange={setReview} /></div>
          <div className="mt-2 flex gap-2">
            <Button disabled={!can("dsr:resolve") || busy || f.status !== "PENDING_REVIEW"} onClick={() => run(() => client.review(rid, { verified: true, note: review }), "Fulfillment verified.")}>Verify</Button>
            <Button variant="danger" disabled={!can("dsr:resolve") || busy || f.status !== "PENDING_REVIEW"} onClick={() => run(() => client.review(rid, { verified: false, note: review }), "Returned to preparer.")}>Return</Button>
          </div>
        </div>
      </div>
      <div className={card}>
        <h3 className="font-semibold">Exceptions</h3>
        {f.exceptions.length > 0 && <ul className="mt-2 space-y-1 text-sm">{f.exceptions.map((x, n) => <li key={n}><strong>{x.systemName}</strong> — {x.legalBasis}{x.retainedUntil ? ` (retained until ${x.retainedUntil})` : ""}</li>)}</ul>}
        {f.exceptionLegalBasis && <Notice tone="warning">Whole-request exception: {f.exceptionLegalBasis}</Notice>}
        {editable && can("dsr:manage") && (
          <form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => client.addException(rid, { systemName: exc.systemName, legalBasis: exc.legalBasis, details: exc.details, retainedUntil: exc.retainedUntil || null }), "Exception recorded."); }}>
            <TextField label="System" required value={exc.systemName} onChange={(e) => setExc({ ...exc, systemName: e.target.value })} />
            <TextField label="Legal basis" required value={exc.legalBasis} onChange={(e) => setExc({ ...exc, legalBasis: e.target.value })} />
            <TextField label="Retained until" type="date" value={exc.retainedUntil} onChange={(e) => setExc({ ...exc, retainedUntil: e.target.value })} />
            <div className="md:col-span-2"><Area label="Details" value={exc.details} onChange={(v) => setExc({ ...exc, details: v })} /></div>
            <div className="flex gap-2 md:col-span-2">
              <Button variant="secondary" disabled={busy}>Record per-system exception</Button>
              <Button type="button" variant="danger" disabled={busy || exc.details.trim().length < 20} onClick={() => run(() => client.wholeException(rid, { legalBasis: exc.legalBasis, details: exc.details }), "Request marked as an exception.", "Mark the whole request as an exception? Fulfillment will not proceed.")}>Mark whole request</Button>
            </div>
          </form>
        )}
      </div>
      {requestType === "ERASURE" && (
        <div className={card}>
          <h3 className="font-semibold">Deletion confirmation</h3>
          {f.deletionConfirmedAt ? <Notice tone="success">Deletion confirmed on {fmtDateTime(f.deletionConfirmedAt)}.</Notice> : (
            <form className="mt-2 grid gap-3" onSubmit={(e) => { e.preventDefault(); run(() => client.confirmDeletion(rid, { systems: del.systems.split(",").map((s) => s.trim()).filter(Boolean), evidenceIds: del.evidenceIds, note: del.note }), "Deletion confirmed.", "Confirm that deletion was executed in every listed system? This records an attestation in the audit trail."); }}>
              <p className="text-xs text-muted">Requires an approved Erasure execution approval. ANTIMORA records the attestation; it does not delete data in external systems.</p>
              <TextField label="Systems (comma-separated)" required value={del.systems} onChange={(e) => setDel({ ...del, systems: e.target.value })} />
              <fieldset className="text-sm"><legend className="font-semibold">Deletion evidence</legend>
                {(evidence.data ?? []).filter((x) => x.category === "DELETION").map((x) => (
                  <label key={x.id} className="mt-1 flex items-center gap-2"><input type="checkbox" checked={del.evidenceIds.includes(x.id)} onChange={(e) => setDel({ ...del, evidenceIds: e.target.checked ? [...del.evidenceIds, x.id] : del.evidenceIds.filter((i) => i !== x.id) })} /> {x.fileName}</label>
                ))}
                {!(evidence.data ?? []).some((x) => x.category === "DELETION") && <p className="text-xs text-muted">No DELETION evidence uploaded.</p>}
              </fieldset>
              <Area label="Confirmation note" value={del.note} onChange={(v) => setDel({ ...del, note: v })} />
              <div><Button disabled={!can("dsr:erasure_confirm") || busy}>Record deletion confirmation</Button></div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

const OUTBOUND = ["STATUS_UPDATE", "SUBJECT_MESSAGE", "INFO_REQUEST", "COMPLETION_NOTICE", "REJECTION_NOTICE"];

function CommunicationTab({ client, rid, orgId, can, run, busy, who, stage }: TabProps & { orgId: string; who: (id: string | null) => string; stage: string }) {
  const messages = useQuery({ queryKey: ["dsr-tab", orgId, rid, "messages"], queryFn: () => client.messages(rid) });
  const portal = useQuery({ queryKey: ["dsr-tab", orgId, rid, "portal"], queryFn: () => client.portalAccess(rid) });
  const [kind, setKind] = useState("STATUS_UPDATE");
  const [body, setBody] = useState("");
  const [pause, setPause] = useState(false);
  const internal = kind === "COMMENT" || kind === "REVIEWER_NOTE";
  const templates = useQuery({ queryKey: ["privacy-templates", orgId], queryFn: () => api.get<{ data: Array<{ key: string; label: string; kind: string }> }>(`/organizations/${orgId}/privacy-templates`), staleTime: 60_000 });
  const [tplError, setTplError] = useState<string | null>(null);
  const applyTemplate = async (key: string) => {
    if (!key) return;
    setTplError(null);
    try {
      const r = await api.post<{ kind: string; body: string }>(`/organizations/${orgId}/privacy-templates/${key}/render`, { requestId: rid });
      setBody(r.body);
      if (OUTBOUND.includes(r.kind)) setKind(r.kind);
    } catch { setTplError("Could not load that template."); }
  };
  const blanks = !internal && /\[\[[^\]]*\]\]/.test(body);
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (blanks) return;
    const fn = internal ? () => client.addNote(rid, { kind: kind as "COMMENT" | "REVIEWER_NOTE", body }) : () => client.sendSubject(rid, { kind, body, pauseForInfo: kind === "INFO_REQUEST" ? pause : undefined });
    run(fn, internal ? "Note saved." : "Message queued for delivery.", kind === "COMPLETION_NOTICE" || kind === "REJECTION_NOTICE" ? "Send the final outcome to the data subject? This stops the SLA clock." : undefined);
    setBody("");
  };
  const activeInvite = portal.data?.invites.find((i) => i.status === "ACTIVE");
  return (
    <div className="flex flex-col gap-5">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Subject portal</h3>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={!can("dsr:communicate") || busy || stage === "CLOSED"} onClick={() => run(() => client.invitePortal(rid), "Portal invitation emailed to the subject.", activeInvite ? "Send a new invitation? The previous link stops working." : undefined)}>{activeInvite ? "Resend invitation" : "Invite subject"}</Button>
            <Button variant="danger" disabled={!can("dsr:communicate") || busy || !portal.data?.invites.length} onClick={() => run(() => client.revokePortal(rid), "Portal access revoked.", "Revoke all portal links and sessions for this request?")}>Revoke access</Button>
          </div>
        </div>
        <p className="mt-1 text-sm text-muted">
          {activeInvite ? `Invitation active until ${fmtDate(activeInvite.expiresAt)}.` : "No active invitation."} {portal.data?.activeSessions ? `${portal.data.activeSessions} active session(s).` : ""} {portal.data?.lastSignInAt ? `Last sign-in ${fmtDateTime(portal.data.lastSignInAt)}.` : ""}
        </p>
        <p className="mt-1 text-xs text-muted">The subject signs in with the emailed link plus a one-time code sent to the address on the request. Sign-in does not replace identity verification.</p>
      </div>
      {messages.isLoading ? <p className="text-sm text-muted">Loading messages…</p> : messages.isError ? <Notice tone="error">{errorText(messages.error)}</Notice> : (messages.data ?? []).length === 0 ? <Empty title="No messages yet" /> : (
        <ol className="flex flex-col gap-2">
          {(messages.data ?? []).map((m) => (
            <li key={m.id} className={clsx("rounded-md border p-3 text-sm", m.visibility === "INTERNAL" ? "border-dashed border-rule bg-paper" : m.direction === "INBOUND" ? "border-notary/40 bg-notary/5" : "border-rule bg-surface")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{m.direction === "INBOUND" ? "The person" : m.authorType === "SYSTEM" ? "System" : who(m.authorId)} · {label(m.kind)}</span>
                <span className="flex items-center gap-2 text-xs text-muted">
                  {m.visibility === "INTERNAL" ? <Badge>Internal</Badge> : m.direction === "OUTBOUND" && <Badge tone={m.deliveryStatus === "SENT" ? "notary" : m.deliveryStatus === "QUEUED" ? "neutral" : "danger"}>{label(m.deliveryStatus)}</Badge>}
                  {fmtDateTime(m.createdAt)}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap">{m.body}</p>
              {m.direction === "OUTBOUND" && (m.deliveryStatus === "FAILED" || m.deliveryStatus === "NOT_CONFIGURED") && can("dsr:communicate") && (
                <Button variant="quiet" className="mt-1 px-0" disabled={busy} onClick={() => run(() => client.resend(m.id), "Delivery retried.")}>Retry delivery</Button>
              )}
            </li>
          ))}
        </ol>
      )}
      <form className={clsx(card, "grid gap-3")} onSubmit={send}>
        <h3 className="font-semibold">New message or note</h3>
        <SelectField label="Type" value={kind} onChange={(e) => setKind(e.target.value)}>
          <optgroup label="To the person">{OUTBOUND.map((k) => <option key={k} value={k} disabled={!can("dsr:communicate") || (k === "COMPLETION_NOTICE" && stage !== "APPROVED") || (k === "REJECTION_NOTICE" && stage !== "REJECTED")}>{label(k)}</option>)}</optgroup>
          <optgroup label="Internal only"><option value="COMMENT">Comment</option><option value="REVIEWER_NOTE" disabled={!can("dsr:resolve")}>Reviewer note</option></optgroup>
        </SelectField>
        {!internal && (templates.data?.data.length ?? 0) > 0 && (
          <SelectField label="Start from a template" value="" onChange={(e) => void applyTemplate(e.target.value)}>
            <option value="">Choose a ready-made reply…</option>
            {templates.data!.data.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </SelectField>
        )}
        {tplError && <Notice tone="error">{tplError}</Notice>}
        <Area label="Message" rows={8} value={body} onChange={setBody} hint={internal ? "Never shown to the data subject." : "Emailed to the subject and shown in their portal. Do not include other people’s data."} />
        {kind === "INFO_REQUEST" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pause} onChange={(e) => setPause(e.target.checked)} /> Pause the SLA clock while waiting (if the policy allows)</label>}
        {blanks && <Notice tone="warning">Fill in the parts in [[double brackets]] before you send. They are there because only you know the answer.</Notice>}
        <div><Button disabled={busy || !body.trim() || blanks}>{internal ? "Save note" : "Send to subject"}</Button></div>
      </form>
    </div>
  );
}

function EvidenceTab({ client, rid, orgId, can, run, busy, who, stage, setNotice, refresh }: TabProps & { orgId: string; who: (id: string | null) => string; stage: string; setNotice: (n: { tone: "success" | "error"; text: string } | null) => void; refresh: () => Promise<void> }) {
  const evidence = useQuery({ queryKey: ["dsr-tab", orgId, rid, "evidence"], queryFn: () => client.evidence(rid), enabled: can("evidence:read") });
  const grants = useQuery({ queryKey: ["dsr-tab", orgId, rid, "grants"], queryFn: () => client.grants(rid), enabled: can("evidence:read") });
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState("FULFILLMENT");
  const [description, setDescription] = useState("");
  const [deliverable, setDeliverable] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [issued, setIssued] = useState<{ token: string; expiresAt: string } | null>(null);
  const [ttl, setTtl] = useState("72");
  const [max, setMax] = useState("3");
  if (!can("evidence:read")) return <Notice tone="warning">Viewing evidence requires the evidence:read permission.</Notice>;
  const locked = ["APPROVED", "RESPONDED", "CLOSED", "REJECTED"].includes(stage);
  const upload = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setNotice(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("category", category);
      if (description.trim()) form.append("description", description.trim());
      form.append("isSubjectDeliverable", String(category === "EXPORT" && deliverable));
      await client.uploadEvidence(rid, form);
      setFile(null); setDescription(""); setDeliverable(false);
      (e.target as HTMLFormElement).reset();
      setNotice({ tone: "success", text: "Evidence uploaded and encrypted." });
      await refresh();
    } catch (err) {
      setNotice({ tone: "error", text: errorText(err) });
    } finally {
      setUploading(false);
    }
  };
  const fileName = (id: string) => evidence.data?.find((x) => x.id === id)?.fileName ?? "Removed file";
  return (
    <div className="flex flex-col gap-5">
      {issued && (
        <Notice tone="warning">
          <p className="font-semibold">Export released. The subject was notified to download it from their portal.</p>
          <p className="mt-1">One-time token for an out-of-band channel (shown once, never stored): </p>
          <code className="mt-1 block break-all rounded bg-paper px-2 py-1 text-xs">{issued.token}</code>
          <div className="mt-2 flex gap-2"><Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(`${location.origin}/public/v1/dsr-exports/${issued.token}`)}>Copy download link</Button><Button variant="quiet" onClick={() => setIssued(null)}>Dismiss</Button></div>
        </Notice>
      )}
      {evidence.isLoading ? <p className="text-sm text-muted">Loading evidence…</p> : (evidence.data ?? []).length === 0 ? <Empty title="No evidence uploaded" /> : (
        <Table caption="Evidence" head={["File", "Category", "Uploaded", "Actions"]}>
          {(evidence.data ?? []).map((x) => (
            <tr key={x.id}>
              <td className="px-3 py-2"><p className="font-medium">{x.fileName}</p><p className="text-xs text-muted">{(x.sizeBytes / 1024).toFixed(1)} KB · sha256 {x.sha256.slice(0, 12)}…{x.description ? ` · ${x.description}` : ""}</p></td>
              <td className="px-3 py-2">{label(x.category)}{x.isSubjectDeliverable && <> <Badge tone="notary">Deliverable</Badge></>}</td>
              <td className="px-3 py-2">{who(x.uploadedById)} · {fmtDate(x.createdAt)}</td>
              <td className="px-3 py-2">
                <div className="flex flex-wrap gap-1">
                  <Button variant="secondary" onClick={async () => { try { await saveBlob(await client.downloadEvidence(x.id), x.fileName); } catch (err) { setNotice({ tone: "error", text: errorText(err) }); } }}>Download</Button>
                  {x.isSubjectDeliverable && can("dsr:manage") && ["APPROVED", "RESPONDED"].includes(stage) && (
                    <Button disabled={busy} onClick={() => run(async () => { const g = await client.createGrant(x.id, { ttlHours: Number(ttl), maxDownloads: Number(max), notifySubject: true }); setIssued({ token: g.token, expiresAt: g.expiresAt }); }, "Export released to the subject.", "Release this file to the data subject? Requires an approved Export release.")}>Release</Button>
                  )}
                  {can("evidence:delete") && !locked && <Button variant="danger" disabled={busy} onClick={() => run(() => client.deleteEvidence(x.id), "Evidence removed.", `Remove ${x.fileName}? The encrypted file is retained for audit.`)}>Remove</Button>}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      )}
      {can("dsr:manage") && ["APPROVED", "RESPONDED"].includes(stage) && (
        <div className="grid max-w-md gap-3 sm:grid-cols-2">
          <TextField label="Release valid for (hours)" type="number" min={1} max={336} value={ttl} onChange={(e) => setTtl(e.target.value)} />
          <TextField label="Maximum downloads" type="number" min={1} max={10} value={max} onChange={(e) => setMax(e.target.value)} />
        </div>
      )}
      {(grants.data ?? []).length > 0 && (
        <Table caption="Export releases" head={["File", "Expires", "Downloads", "Status", ""]}>
          {(grants.data ?? []).map((g) => {
            const active = !g.revokedAt && new Date(g.expiresAt) > new Date() && g.downloadCount < g.maxDownloads;
            return (
              <tr key={g.id}>
                <td className="px-3 py-2">{fileName(g.evidenceId)}</td>
                <td className="px-3 py-2">{fmtDateTime(g.expiresAt)}</td>
                <td className="px-3 py-2 tabular">{g.downloadCount} / {g.maxDownloads}</td>
                <td className="px-3 py-2"><Badge tone={active ? "notary" : "neutral"}>{g.revokedAt ? "Revoked" : active ? "Active" : "Ended"}</Badge></td>
                <td className="px-3 py-2">{active && can("dsr:manage") && <Button variant="danger" disabled={busy} onClick={() => run(() => client.revokeGrant(g.id), "Release revoked.", "Revoke this release?")}>Revoke</Button>}</td>
              </tr>
            );
          })}
        </Table>
      )}
      {can("evidence:upload") && !locked && (
        <form className={clsx(card, "grid gap-3 md:grid-cols-2")} onSubmit={upload}>
          <h3 className="font-semibold md:col-span-2">Upload evidence</h3>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">File<input type="file" required accept=".pdf,.png,.jpg,.jpeg,.zip,.json,.csv,.txt" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm font-normal" /><span className="text-xs font-normal text-muted">PDF, PNG, JPEG, ZIP, JSON, CSV or TXT up to 25 MB. Encrypted at rest.</span></label>
          <SelectField label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>{EVIDENCE_CATEGORIES.map((c) => <option key={c} value={c}>{label(c)}</option>)}</SelectField>
          <TextField label="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
          {category === "EXPORT" && <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={deliverable} onChange={(e) => setDeliverable(e.target.checked)} /> This is the package for the data subject</label>}
          <div className="md:col-span-2"><Button disabled={!file || uploading}>{uploading ? "Uploading…" : "Upload"}</Button></div>
        </form>
      )}
    </div>
  );
}

function AuditTab({ client, rid, orgId, can, who }: { client: ReturnType<typeof dsrApi>; rid: string; orgId: string; can: (p: string) => boolean; who: (id: string | null) => string }) {
  const audit = useQuery({ queryKey: ["dsr-tab", orgId, rid, "audit"], queryFn: () => client.audit(rid), enabled: can("audit:read") });
  const [verify, setVerify] = useState<string | null>(null);
  if (!can("audit:read")) return <Notice tone="warning">Viewing the audit trail requires the audit:read permission.</Notice>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">Append-only, hash-chained events. Personal data is redacted from metadata.</p>
        <Button variant="secondary" onClick={async () => { try { const r = await client.verifyAudit(); setVerify(r.valid ? `Chain intact (${r.eventsChecked} events checked).` : `Chain broken at event ${r.brokenAtId}.`); } catch (e) { setVerify(errorText(e)); } }}>Verify organization chain</Button>
      </div>
      {verify && <Notice tone={verify.startsWith("Chain intact") ? "success" : "error"}>{verify}</Notice>}
      {audit.isLoading ? <p className="text-sm text-muted">Loading…</p> : (
        <Table caption="Audit events" head={["When", "Action", "Actor", "Details"]}>
          {(audit.data?.items ?? []).map((e) => (
            <tr key={e.id}>
              <td className="whitespace-nowrap px-3 py-2">{fmtDateTime(e.createdAt)}</td>
              <td className="px-3 py-2 font-medium">{e.action.replace(/^dsr\./, "")}</td>
              <td className="px-3 py-2">{e.actorType === "USER" ? who(e.actorId) : label(e.actorType)}</td>
              <td className="px-3 py-2 text-xs text-muted">{Object.entries(e.metadata ?? {}).slice(0, 4).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ")}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
