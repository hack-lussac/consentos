import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useSearchParams } from "react-router-dom";
import { clsx } from "clsx";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, Table, TextField } from "../components/ui";
import { useCan } from "../lib/hooks";
import {
  dsrApi, errorText, fmtDate, label, REQUEST_TYPES, remaining, saveBlob, slaTone, STAGES, SLA_STATUSES,
  type RegisterRow, type SlaPolicy,
} from "../features/dsr/api";
import { RequestWorkspace } from "../features/dsr/RequestWorkspace";

type View = "requests" | "work" | "policies" | "reports";
const PAGE = 25;

export function DsrPage() {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const [params, setParams] = useSearchParams();
  const view = (params.get("view") as View) || "requests";
  const selected = params.get("request");
  const setView = (v: View) => setParams((p) => { p.set("view", v); p.delete("request"); return p; });
  const open = (id: string | null) => setParams((p) => { if (id) { p.set("request", id); p.set("view", "requests"); } else p.delete("request"); return p; });

  if (!can("dsr:read"))
    return (
      <>
        <PageHeader title="Request workflow" />
        <Notice tone="warning">This page requires the dsr:read permission. Ask your organization administrator to assign it to your role.</Notice>
      </>
    );

  return (
    <>
      <PageHeader title="Request workflow">Stages, approvals and evidence for privacy requests, so each one is finished before its deadline. Requests themselves arrive under Privacy requests.</PageHeader>
      <div role="tablist" aria-label="Request workflow views" className="mb-6 flex gap-1 overflow-x-auto border-b border-rule pb-2">
        {([["requests", "Workflows"], ["work", "My work"], ["policies", "Deadlines"], ["reports", "Reports"]] as const).map(([id, l]) => (
          <button key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)}
            className={clsx("shrink-0 rounded-md px-3 py-1.5 text-sm", view === id ? "bg-notary/10 font-semibold text-notary" : "text-muted hover:bg-rule/40")}>{l}</button>
        ))}
      </div>
      {view === "requests" && <RequestsView orgId={orgId} can={can} selected={selected} open={open} />}
      {view === "work" && <MyWorkView orgId={orgId} open={open} can={can} />}
      {view === "policies" && <PoliciesView orgId={orgId} can={can} />}
      {view === "reports" && <ReportsView orgId={orgId} />}
    </>
  );
}

function RequestsView({ orgId, can, selected, open }: { orgId: string; can: (p: string) => boolean; selected: string | null; open: (id: string | null) => void }) {
  const client = useMemo(() => dsrApi(orgId), [orgId]);
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [offset, setOffset] = useState(0);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const register = useQuery({ queryKey: ["dsr-register", orgId, q, type, offset], queryFn: () => client.register({ q, type, limit: PAGE, offset }) });
  const dashboard = useQuery({ queryKey: ["dsr-dashboard", orgId], queryFn: () => client.dashboard({ limit: 200 }) });
  const inPage = register.data?.data.some((r) => r.id === selected);
  const deep = useQuery({
    queryKey: ["dsr-register", orgId, "selected", selected],
    queryFn: () => client.register({ q: selected ?? "", limit: 1 }),
    enabled: !!selected && register.isFetched && !inPage,
  });
  const row: RegisterRow | undefined = register.data?.data.find((r) => r.id === selected) ?? deep.data?.data.find((r) => r.id === selected);
  const start = useMutation({
    mutationFn: (id: string) => client.initialize(id),
    onSuccess: async (_d, id) => {
      setNotice({ tone: "success", text: "Workflow started. The deadline is calculated from the date the request was received." });
      await qc.invalidateQueries({ queryKey: ["dsr-register", orgId] });
      await qc.invalidateQueries({ queryKey: ["dsr-dashboard", orgId] });
      open(id);
    },
    onError: (e) => setNotice({ tone: "error", text: errorText(e) }),
  });
  const s = dashboard.data?.summary;
  const total = register.data?.total ?? 0;
  const openCount = Object.entries(s?.bySlaStatus ?? {}).filter(([k]) => k !== "MET" && k !== "BREACHED").reduce((a, [, n]) => a + n, 0);
  const kpis: Array<[string, number, "danger" | "caution" | null]> = [
    ["Open workflows", openCount, null],
    ["At risk", s?.bySlaStatus.AT_RISK ?? 0, "caution"],
    ["Overdue", s?.bySlaStatus.OVERDUE ?? 0, "danger"],
    ["Pending approvals", s?.pendingApprovals ?? 0, null],
  ];

  if (selected && row) return <RequestWorkspace orgId={orgId} request={row} can={can} onClose={() => open(null)} />;

  return (
    <div className="flex flex-col gap-8">
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      {selected && deep.isFetched && !row && <Notice tone="error">That request was not found in this organization.</Notice>}
      {!dashboard.isLoading && kpis.every(([, v]) => v === 0) ? (
        <p className="text-sm text-muted">No workflows are running. To track stages, approvals and evidence for a request, start its workflow in the list below.</p>
      ) : <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map(([k, v, tone]) => (
          <div key={k} className="rounded-md border border-rule bg-surface p-4">
            <p className="text-xs text-muted">{k}</p>
            <p className={clsx("mt-1 text-2xl font-semibold tabular", tone === "danger" && v > 0 && "text-danger", tone === "caution" && v > 0 && "text-caution")}>{dashboard.isLoading ? "…" : v}</p>
          </div>
        ))}
      </div>}
      {dashboard.isError && <Notice tone="error">Could not load the dashboard: {errorText(dashboard.error)}</Notice>}
      <Section title="Request list" description="Requests to see, correct or delete data, which can have a workflow. Nominations and other requests are handled under Privacy requests only.">
        <div className="grid gap-3 md:grid-cols-3">
          <TextField label="Search" placeholder="Subject name, email or request ID" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
          <SelectField label="Type" value={type} onChange={(e) => { setType(e.target.value); setOffset(0); }}>
            <option value="">All types</option>
            {REQUEST_TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}
          </SelectField>
        </div>
        {register.isError && <Notice tone="error">{errorText(register.error)}</Notice>}
        {register.isLoading ? <p className="text-sm text-muted">Loading requests…</p> : !register.data?.data.length ? <Empty title="No matching requests">Requests are created in Privacy Operations.</Empty> : (
          <Table caption="Request list" head={["Person", "Type", "Identity", "Workflow", "Deadline", ""]}>
            {register.data.data.map((r) => {
              const identity = !r.identityVerificationRequired ? "Not required" : r.identityDecision === "VERIFIED" ? "Verified" : r.identityDecision === "REJECTED" ? "Rejected" : "Pending";
              const blocked = r.identityVerificationRequired && identity !== "Verified";
              return (
                <tr key={r.id}>
                  <td className="px-3 py-2"><p className="font-medium">{r.subjectName}</p><p className="text-xs text-muted">{r.subjectEmail} · {fmtDate(r.createdAt)}</p></td>
                  <td className="px-3 py-2">{label(r.type)}{r.jurisdiction ? <span className="text-xs text-muted"> · {r.jurisdiction}</span> : null}</td>
                  <td className="px-3 py-2"><Badge tone={identity === "Verified" ? "notary" : identity === "Rejected" ? "danger" : identity === "Pending" ? "caution" : "neutral"}>{identity}</Badge></td>
                  <td className="px-3 py-2">{r.workflowStage ? <><Badge tone="notary">{label(r.workflowStage)}</Badge> <Badge tone={slaTone(r.slaStatus)}>{label(r.slaStatus)}</Badge></> : <span className="text-xs text-muted">Not started</span>}</td>
                  <td className="px-3 py-2">{fmtDate(r.workflowDueAt ?? r.dueAt)}</td>
                  <td className="px-3 py-2 text-right">
                    {r.workflowStage ? <Button variant="secondary" onClick={() => open(r.id)}>Open</Button> : can("dsr:manage") ? (
                      <Button disabled={start.isPending || blocked} title={blocked ? "Verify the person's identity under Privacy requests first" : undefined} onClick={() => { setNotice(null); start.mutate(r.id); }}>
                        {start.isPending && start.variables === r.id ? "Starting…" : "Start workflow"}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
        {total > PAGE && (
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted">{offset + 1}–{Math.min(offset + PAGE, total)} of {total}</span>
            <div className="flex gap-2">
              <Button variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</Button>
              <Button variant="secondary" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>Next</Button>
            </div>
          </div>
        )}
        <p className="text-xs text-muted">A workflow starts once the person's identity is verified (when needed) and there is a deadline rule for that kind of request (see Deadlines).</p>
      </Section>
      <Section title="Deadlines coming up" description="Open workflows, soonest deadline first.">
        {!dashboard.data?.items.length ? <Empty title="No workflows yet" /> : (
          <Table caption="Deadlines coming up" head={["Request", "Stage", "On time?", "Deadline", "Escalation"]}>
            {dashboard.data.items.filter((i) => i.stage !== "CLOSED").slice(0, 50).map((i) => (
              <tr key={i.requestId}>
                <td className="px-3 py-2"><button className="font-medium text-notary underline tabular" onClick={() => open(i.requestId)}>{i.requestId.slice(0, 8)}</button><p className="text-xs text-muted">{i.policyName}</p></td>
                <td className="px-3 py-2">{label(i.stage)}</td>
                <td className="px-3 py-2"><Badge tone={slaTone(i.slaStatus)}>{label(i.slaStatus)}</Badge> <span className="text-xs text-muted">{i.slaStatus === "PAUSED" || i.slaStatus === "MET" || i.slaStatus === "BREACHED" ? "" : remaining(i.remainingMs)}</span></td>
                <td className="px-3 py-2">{fmtDate(i.dueAt)}</td>
                <td className="px-3 py-2">{i.escalationLevel ? `Level ${i.escalationLevel}` : "—"}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}

function MyWorkView({ orgId, open, can }: { orgId: string; open: (id: string) => void; can: (p: string) => boolean }) {
  const client = useMemo(() => dsrApi(orgId), [orgId]);
  const tasks = useQuery({ queryKey: ["dsr-my-tasks", orgId], queryFn: client.myTasks });
  const approvals = useQuery({ queryKey: ["dsr-my-approvals", orgId], queryFn: client.myApprovals, enabled: can("dsr:approve") });
  return (
    <div className="flex flex-col gap-8">
      <Section title="My open tasks">
        {tasks.isError ? <Notice tone="error">{errorText(tasks.error)}</Notice> : !tasks.data?.length ? <Empty title="Nothing assigned to you" /> : (
          <Table caption="My tasks" head={["Task", "Status", "Due", ""]}>
            {tasks.data.map((t) => (
              <tr key={t.id}>
                <td className="px-3 py-2"><p className="font-medium">{t.title}</p><p className="text-xs text-muted">{label(t.type)}{t.systemName ? ` · ${t.systemName}` : ""}</p></td>
                <td className="px-3 py-2"><Badge>{label(t.status)}</Badge></td>
                <td className="px-3 py-2">{fmtDate(t.dueAt)}</td>
                <td className="px-3 py-2 text-right"><Button variant="secondary" onClick={() => open(t.requestId)}>Open request</Button></td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      <Section title="Approvals waiting for me" description="Approvals assigned to you or open to any eligible approver, excluding ones you requested.">
        {!can("dsr:approve") ? <p className="text-sm text-muted">Your role can't approve steps on privacy requests.</p> : approvals.isError ? <Notice tone="error">{errorText(approvals.error)}</Notice> : !approvals.data?.length ? <Empty title="No pending approvals" /> : (
          <Table caption="My approvals" head={["Approval", "Requested", ""]}>
            {approvals.data.map((a) => (
              <tr key={a.id}>
                <td className="px-3 py-2 font-medium">{label(a.stage)}{a.assignedApproverId ? <span className="ml-2"><Badge tone="caution">Assigned to you</Badge></span> : null}</td>
                <td className="px-3 py-2">{fmtDate(a.requestedAt)}</td>
                <td className="px-3 py-2 text-right"><Button variant="secondary" onClick={() => open(a.requestId)}>Review</Button></td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}

const EMPTY_POLICY = { requestType: "ACCESS", jurisdiction: "", name: "", responseDays: "30", dayType: "CALENDAR", atRiskThresholdPct: "80", allowClockPause: true, maxExtensions: "1", maxExtensionDays: "60", reminderOffsetDays: "7,3,1", holidays: "", requireSeparationOfDuties: true };

function PoliciesView({ orgId, can }: { orgId: string; can: (p: string) => boolean }) {
  const client = useMemo(() => dsrApi(orgId), [orgId]);
  const qc = useQueryClient();
  const policies = useQuery({ queryKey: ["dsr-policies", orgId], queryFn: client.policies });
  const [p, setP] = useState(EMPTY_POLICY);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const save = useMutation({
    mutationFn: () => client.upsertPolicy({
      requestType: p.requestType, ...(p.jurisdiction.trim() ? { jurisdiction: p.jurisdiction.trim().toUpperCase() } : {}), name: p.name,
      responseDays: Number(p.responseDays), dayType: p.dayType, atRiskThresholdPct: Number(p.atRiskThresholdPct), allowClockPause: p.allowClockPause,
      maxExtensions: Number(p.maxExtensions), maxExtensionDays: Number(p.maxExtensionDays),
      reminderOffsetDays: p.reminderOffsetDays.split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0),
      holidays: p.holidays.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean), requireSeparationOfDuties: p.requireSeparationOfDuties,
    }),
    onSuccess: async () => { setNotice({ tone: "success", text: "Policy saved. It applies to workflows started from now on." }); await qc.invalidateQueries({ queryKey: ["dsr-policies", orgId] }); },
    onError: (e) => setNotice({ tone: "error", text: errorText(e) }),
  });
  const deactivate = useMutation({
    mutationFn: (id: string) => client.deactivatePolicy(id),
    onSuccess: async () => { setNotice({ tone: "success", text: "Policy deactivated." }); await qc.invalidateQueries({ queryKey: ["dsr-policies", orgId] }); },
    onError: (e) => setNotice({ tone: "error", text: errorText(e) }),
  });
  const edit = (x: SlaPolicy) => setP({
    requestType: x.requestType, jurisdiction: x.jurisdiction === "DEFAULT" ? "" : x.jurisdiction, name: x.name, responseDays: String(x.responseDays), dayType: x.dayType,
    atRiskThresholdPct: String(x.atRiskThresholdPct), allowClockPause: x.allowClockPause, maxExtensions: String(x.maxExtensions), maxExtensionDays: String(x.maxExtensionDays),
    reminderOffsetDays: x.reminderOffsetDays.join(","), holidays: x.holidays.join(", "), requireSeparationOfDuties: x.requireSeparationOfDuties,
  });
  const manage = can("dsr:sla_manage");
  return (
    <div className="flex flex-col gap-8">
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <Section title="Deadlines" description="How long you have for each kind of request, optionally per country or law. A rule for a specific law wins over the default one.">
        {policies.isError ? <Notice tone="error">{errorText(policies.error)}</Notice> : !policies.data?.length ? <Empty title="No deadline rules yet">Workflows can't start until there is a deadline rule for the kind of request.</Empty> : (
          <Table caption="Deadline rules" head={["Type", "Jurisdiction", "Policy", "Deadline", "Extensions", "Status", ""]}>
            {policies.data.map((x) => (
              <tr key={x.id}>
                <td className="px-3 py-2">{label(x.requestType)}</td>
                <td className="px-3 py-2">{x.jurisdiction}</td>
                <td className="px-3 py-2">{x.name}{!x.requireSeparationOfDuties && <span className="ml-1"><Badge tone="caution">No SoD</Badge></span>}</td>
                <td className="px-3 py-2">{x.responseDays} {x.dayType.toLowerCase()} days</td>
                <td className="px-3 py-2">{x.maxExtensions ? `${x.maxExtensions} × up to ${x.maxExtensionDays} days` : "None"}</td>
                <td className="px-3 py-2"><Badge tone={x.isActive ? "notary" : "neutral"}>{x.isActive ? "Active" : "Inactive"}</Badge></td>
                <td className="px-3 py-2 text-right">{manage && (
                  <div className="flex justify-end gap-1">
                    <Button variant="secondary" onClick={() => edit(x)}>Edit</Button>
                    {x.isActive && <Button variant="danger" disabled={deactivate.isPending} onClick={() => { if (window.confirm("Deactivate this policy? New workflows of this type will need another policy.")) deactivate.mutate(x.id); }}>Deactivate</Button>}
                  </div>
                )}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      {manage ? (
        <Section title="Create or update a policy">
          <form className="grid gap-3 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); setNotice(null); save.mutate(); }}>
            <SelectField label="Request type" value={p.requestType} onChange={(e) => setP({ ...p, requestType: e.target.value })}>{REQUEST_TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}</SelectField>
            <TextField label="Jurisdiction" hint="Empty = DEFAULT (e.g. IN, EU, US-CA)." value={p.jurisdiction} onChange={(e) => setP({ ...p, jurisdiction: e.target.value })} />
            <TextField label="Policy name" required minLength={3} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
            <TextField label="Response days" type="number" min={1} max={365} value={p.responseDays} onChange={(e) => setP({ ...p, responseDays: e.target.value })} />
            <SelectField label="Day counting" value={p.dayType} onChange={(e) => setP({ ...p, dayType: e.target.value })}><option value="CALENDAR">Calendar days</option><option value="BUSINESS">Business days (Mon–Fri, minus holidays)</option></SelectField>
            <TextField label="At-risk threshold (%)" type="number" min={1} max={99} value={p.atRiskThresholdPct} onChange={(e) => setP({ ...p, atRiskThresholdPct: e.target.value })} />
            <TextField label="Maximum extensions" type="number" min={0} max={5} value={p.maxExtensions} onChange={(e) => setP({ ...p, maxExtensions: e.target.value })} />
            <TextField label="Maximum extension days (total)" type="number" min={0} max={365} value={p.maxExtensionDays} onChange={(e) => setP({ ...p, maxExtensionDays: e.target.value })} />
            <TextField label="Reminder offsets (days before due)" hint="Comma-separated, e.g. 7,3,1" value={p.reminderOffsetDays} onChange={(e) => setP({ ...p, reminderOffsetDays: e.target.value })} />
            <div className="md:col-span-2"><TextField label="Holidays (YYYY-MM-DD)" hint="Comma or space separated; used for business-day counting." value={p.holidays} onChange={(e) => setP({ ...p, holidays: e.target.value })} /></div>
            <div className="flex flex-col justify-end gap-2 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={p.allowClockPause} onChange={(e) => setP({ ...p, allowClockPause: e.target.checked })} /> Pause clock while awaiting subject</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={p.requireSeparationOfDuties} onChange={(e) => setP({ ...p, requireSeparationOfDuties: e.target.checked })} /> Require separation of duties</label>
            </div>
            <div className="flex gap-2 md:col-span-3"><Button disabled={save.isPending}>Save policy</Button><Button type="button" variant="quiet" onClick={() => setP(EMPTY_POLICY)}>Reset</Button></div>
          </form>
        </Section>
      ) : <p className="text-sm text-muted">Changing policies requires the dsr:sla_manage permission.</p>}
    </div>
  );
}

function ReportsView({ orgId }: { orgId: string }) {
  const client = useMemo(() => dsrApi(orgId), [orgId]);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const [from, setFrom] = useState(() => new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10));
  const [to, setTo] = useState(today);
  const [err, setErr] = useState<string | null>(null);
  const range = { from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${to}T23:59:59`).toISOString() };
  const report = useQuery({ queryKey: ["dsr-report", orgId, from, to], queryFn: () => client.summary(range) });
  const r = report.data;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end gap-3">
        <TextField label="From" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        <TextField label="To" type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
        <Button variant="secondary" onClick={async () => { setErr(null); try { await saveBlob(await client.csv(range), `dsr-workflows-${from}-to-${to}.csv`); } catch (e) { setErr(errorText(e)); } }}>Export CSV</Button>
      </div>
      <p className="-mt-6 text-xs text-muted">Covers workflows started in the window. The CSV holds workflow metadata only (no subject names or emails); each export is recorded in the audit trail.</p>
      {err && <Notice tone="error">{err}</Notice>}
      {report.isError && <Notice tone="error">{errorText(report.error)}</Notice>}
      {report.isLoading && <p className="text-sm text-muted">Loading report…</p>}
      {r && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {([["Workflows", r.totals.workflows], ["Open", r.totals.open], ["Completed", r.totals.completed], ["On time", r.totals.slaComplianceRate === null ? "—" : `${r.totals.slaComplianceRate}%`], ["Avg. days to respond", r.totals.averageDaysToRespond ?? "—"]] as const).map(([k, v]) => (
              <div key={k} className="rounded-md border border-rule bg-surface p-4"><p className="text-xs text-muted">{k}</p><p className="mt-1 text-2xl font-semibold tabular">{v}</p></div>
            ))}
          </div>
          <Section title="By request type">
            {!Object.keys(r.byType).length ? <Empty title="No workflows in this window" /> : (
              <Table caption="By request type" head={["Type", "Total", "Open", "Met", "Breached"]}>
                {Object.entries(r.byType).map(([t, v]) => (
                  <tr key={t}><td className="px-3 py-2">{label(t)}</td><td className="px-3 py-2 tabular">{v.total}</td><td className="px-3 py-2 tabular">{v.open}</td><td className="px-3 py-2 tabular">{v.met}</td><td className={clsx("px-3 py-2 tabular", v.breached > 0 && "text-danger")}>{v.breached}</td></tr>
                ))}
              </Table>
            )}
          </Section>
          <div className="grid gap-6 lg:grid-cols-2">
            <Section title="By stage"><Counts data={r.byStage} order={STAGES} /></Section>
            <Section title="By deadline status"><Counts data={r.bySlaStatus} order={SLA_STATUSES} /></Section>
            <Section title="Extensions"><Counts data={r.extensions} /></Section>
            <Section title="Escalations"><Counts data={r.escalations} /></Section>
          </div>
        </>
      )}
    </div>
  );
}

function Counts({ data, order }: { data: Record<string, number>; order?: readonly string[] }) {
  const keys = order ? order.filter((k) => data[k]) : Object.keys(data);
  if (!keys.length) return <p className="text-sm text-muted">None.</p>;
  const max = Math.max(...keys.map((k) => data[k] ?? 0), 1);
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {keys.map((k) => (
        <li key={k} className="grid grid-cols-[10rem_1fr_3rem] items-center gap-2">
          <span>{label(k)}</span>
          <span className="h-2 rounded bg-rule/50"><span className="block h-2 rounded bg-notary" style={{ width: `${((data[k] ?? 0) / max) * 100}%` }} /></span>
          <span className="text-right tabular">{data[k]}</span>
        </li>
      ))}
    </ul>
  );
}
