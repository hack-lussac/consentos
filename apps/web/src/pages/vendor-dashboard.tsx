import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, Section } from "../components/ui";
import { Loading } from "../components/Loading";
import { api } from "../lib/api";
import { fmtDate } from "../lib/format";
import { downloadBlob } from "../lib/assessment";
import { useCan } from "../lib/hooks";
import { VendorApprovers } from "../components/VendorApprovers";

type Level = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
type Dash = {
  kpis: { total: number; active: number; pendingApprovals: number; approvalStepsWaiting: number; critical: number; high: number; assessmentsInProgress: number; openFindings: number; overdueFindings: number; contractsExpiringSoon: number; contractsExpired: number; subprocessorsPending: number };
  riskDistribution: { level: Level; count: number }[];
  heatmap: { criticality: Level; cells: { level: Level; count: number }[] }[];
  findingsBySeverity: { severity: string; open: number; closed: number }[];
  remediation: { status: string; count: number }[];
  lifecycle: { status: string; count: number }[];
  expiry: { id: string; vendorId: string; vendor: string; title: string; kind: string; expiresAt: string | null; daysLeft: number | null }[];
  topRisk: { id: string; name: string; criticality: string; level: Level; score: number; topFactor: string }[];
  overdue: { id: string; vendorId: string; vendor: string; title: string; severity: string; targetDate: string | null }[];
};
const LV: Level[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
const LVW: Record<string, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const cellColor = (l: Level, n: number) => n === 0 ? "bg-paper text-muted" : l === "CRITICAL" ? "bg-danger/80 text-white" : l === "HIGH" ? "bg-danger/40 text-ink" : l === "MEDIUM" ? "bg-caution/40 text-ink" : "bg-notary/15 text-ink";
const tone = (l: string) => (l === "CRITICAL" || l === "HIGH" ? "danger" : l === "MEDIUM" ? "caution" : "neutral") as "danger" | "caution" | "neutral";

function Kpi({ label, value, hint, bad }: { label: string; value: number; hint?: string; bad?: boolean }) {
  return (
    <div className={`rounded-xl border border-rule border-t-2 bg-surface p-4 shadow-sm ${bad && value > 0 ? "border-t-danger" : "border-t-rule"}`}>
      <div className="text-xs font-semibold text-muted">{label}</div>
      <div className="text-2xl font-bold tabular-nums">{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </div>
  );
}
function Bars({ rows, label }: { rows: { name: string; n: number }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <ul aria-label={label} className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r.name} className="flex items-center gap-3 text-sm">
          <span className="w-24 shrink-0 text-muted">{r.name}</span>
          <span className="h-3 flex-1 overflow-hidden rounded bg-paper"><span className="block h-full rounded bg-notary" style={{ width: `${(r.n / max) * 100}%` }} /></span>
          <span className="w-8 text-right font-semibold tabular-nums">{r.n}</span>
        </li>
      ))}
    </ul>
  );
}

export function VendorRiskDashboardPage() {
  const { orgId = "" } = useParams();
  const q = useQuery({ queryKey: ["vendor-dashboard", orgId], queryFn: () => api.get<Dash>(`/organizations/${orgId}/vendor-risk/dashboard`) });
  const csv = async (what: string) => {
    const blob = await api.getBlob(`/organizations/${orgId}/vendor-risk/${what}.csv`);
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `vendor-${what}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const al = useQuery({ queryKey: ["vendor-alerts", orgId], queryFn: () => api.get<{ total: number; high: number; data: { kind: string; severity: "HIGH" | "MEDIUM" | "LOW"; vendorId: string; vendor: string; ref: string; title: string; detail: string }[] }>(`/organizations/${orgId}/vendor-risk/alerts`) });
  const [more, setMore] = useState(false);
  const can = useCan(orgId);
  const un = useQuery({ queryKey: ["vendor-unregistered", orgId], queryFn: () => api.get<{ data: { name: string; activities: string[] }[] }>(`/organizations/${orgId}/vendor-risk/unregistered`) });
  const pdf = async () => downloadBlob(await api.getBlob(`/organizations/${orgId}/vendor-risk/report.pdf`), "vendor-risk-report.pdf");
  const xlsx = async () => downloadBlob(await api.getBlob(`/organizations/${orgId}/vendor-risk/report.xlsx`), "vendor-risk-report.xlsx");
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Notice tone="error">The vendor dashboard could not be loaded. Try again.</Notice>;
  const d = q.data; const k = d.kpis;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Vendor risk">
        <p className="text-sm text-muted">Every number is counted from your vendor records. <Link to={`/o/${orgId}/vendors`} className="underline">Open the vendor list</Link> to see each vendor.</p>
      </PageHeader>
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button onClick={() => void xlsx()}>Full report (Excel)</Button>
        <Button variant="secondary" onClick={() => void pdf()}>Download PDF report</Button>
        {[["register", "Vendor register"], ["findings", "Findings"], ["contracts", "Contracts"], ["subprocessors", "Sub-processors"]].map(([w, t]) => <Button key={w} variant="secondary" onClick={() => void csv(w!)}>{t} (CSV)</Button>)}
      </div>
      {!!al.data?.total && (
        <Section title={`Needs attention (${al.data.total})`} description="Worked out from live records. High-priority items are also emailed weekly to people who manage compliance.">
          <ul className="flex flex-col divide-y divide-rule">
            {al.data.data.slice(0, more ? 100 : 6).map((x) => (
              <li key={`${x.kind}-${x.ref}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div className="flex flex-wrap items-center gap-2"><Badge tone={x.severity === "HIGH" ? "danger" : x.severity === "MEDIUM" ? "caution" : "neutral"}>{x.severity === "HIGH" ? "high" : x.severity === "MEDIUM" ? "medium" : "low"}</Badge><Link className="font-semibold underline" to={`/o/${orgId}/vendors/${x.vendorId}`}>{x.vendor}</Link><span>{x.title}</span>{x.detail && <span className="text-muted">{x.detail}</span>}</div>
              </li>
            ))}
          </ul>
          {al.data.total > 6 && <div><Button variant="quiet" onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show all ${al.data.total}`}</Button></div>}
        </Section>
      )}
      {!!un.data?.data.length && (
        <Section title="Named in your records but not in the register" description="These companies receive personal data according to your records of processing. Add them as vendors so they are assessed.">
          <ul className="flex flex-col divide-y divide-rule">{un.data.data.slice(0, 8).map((u) => <li key={u.name} className="py-2 text-sm"><b>{u.name}</b> <span className="text-muted">in {u.activities.slice(0, 3).join(", ")}</span></li>)}</ul>
          <div><Link to={`/o/${orgId}/vendors`}><Button variant="secondary">Open the vendor list</Button></Link></div>
        </Section>
      )}
      {k.total === 0 ? <Empty title="No vendors yet">Add vendors on the Vendors page. Their risk, findings and contracts will be counted here.</Empty> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Total vendors" value={k.total} hint={`${k.active} active`} />
            <Kpi label="Critical-risk vendors" value={k.critical} bad />
            <Kpi label="High-risk vendors" value={k.high} bad />
            <Kpi label="Waiting for approval" value={k.pendingApprovals} hint={`${k.approvalStepsWaiting} steps open`} />
            <Kpi label="Questionnaires out" value={k.assessmentsInProgress} hint="Sent, not yet answered" />
            <Kpi label="Open findings" value={k.openFindings} bad />
            <Kpi label="Fixes past target date" value={k.overdueFindings} bad />
            <Kpi label="Contracts ending in 60 days" value={k.contractsExpiringSoon} hint={k.contractsExpired ? `${k.contractsExpired} already expired` : undefined} bad={k.contractsExpired > 0} />
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="Risk by criticality" description="How risky each vendor is today, against how much you depend on them. The top right is where to look first.">
              <div role="table" aria-label="Risk heatmap" className="overflow-x-auto">
                <div className="grid min-w-[22rem] grid-cols-[6rem_repeat(4,1fr)] gap-1 text-center text-xs">
                  <div />{LV.map((l) => <div key={l} className="font-semibold text-muted">{LVW[l]} risk</div>)}
                  {d.heatmap.map((row) => (
                    <div key={row.criticality} className="contents">
                      <div className="self-center text-left font-semibold text-muted">{LVW[row.criticality]} vendor</div>
                      {row.cells.map((c) => <div key={c.level} className={`grid h-12 place-items-center rounded-lg text-base font-bold tabular-nums ${cellColor(c.level, c.count)}`} title={`${c.count} ${LVW[row.criticality]!.toLowerCase()} vendors at ${LVW[c.level]!.toLowerCase()} risk`}>{c.count}</div>)}
                    </div>
                  ))}
                </div>
              </div>
            </Section>
            <Section title="Vendors by risk level"><Bars label="Vendors by risk level" rows={d.riskDistribution.map((r) => ({ name: LVW[r.level]!, n: r.count }))} /></Section>
            <Section title="Findings by severity" description="Open findings, with how many have been closed.">
              <Bars label="Open findings by severity" rows={d.findingsBySeverity.map((r) => ({ name: r.severity[0] + r.severity.slice(1).toLowerCase(), n: r.open }))} />
              <p className="text-xs text-muted">Closed or accepted so far: {d.findingsBySeverity.reduce((s, r) => s + r.closed, 0)}</p>
            </Section>
            <Section title="Fix progress"><Bars label="Findings by status" rows={d.remediation.map((r) => ({ name: r.status.toLowerCase().replace("_", " "), n: r.count }))} /></Section>
            <Section title="Where vendors are in approval"><Bars label="Vendor approval status" rows={d.lifecycle.map((r) => ({ name: r.status === "OFFBOARDED" ? "Stopped" : r.status.toLowerCase().replace("_", " "), n: r.count }))} /></Section>
            <Section title="Contracts ending soon" description="Within 180 days, or already expired.">
              {!d.expiry.length ? <p className="text-sm text-muted">No contract ends in the next 180 days.</p> : (
                <ul className="flex flex-col divide-y divide-rule text-sm">
                  {d.expiry.map((e) => <li key={e.id} className="flex items-center justify-between gap-3 py-2"><span><Link to={`/o/${orgId}/vendors/${e.vendorId}`} className="font-semibold underline">{e.vendor}</Link> · {e.title.toUpperCase().startsWith(e.kind) ? e.title : `${e.kind} ${e.title}`}</span><Badge tone={(e.daysLeft ?? 0) < 0 ? "danger" : (e.daysLeft ?? 0) <= 60 ? "caution" : "neutral"}>{(e.daysLeft ?? 0) < 0 ? "expired" : `${e.daysLeft} days`} · {fmtDate(e.expiresAt)}</Badge></li>)}
                </ul>
              )}
            </Section>
          </div>
          <Section title="Vendors to look at first" description="Highest score first, with the single biggest reason.">
            <ul className="flex flex-col divide-y divide-rule text-sm">
              {d.topRisk.map((t) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><Link to={`/o/${orgId}/vendors/${t.id}`} className="font-semibold underline">{t.name}</Link> <span className="text-muted">· {t.topFactor}</span></span><Badge tone={tone(t.level)}>{LVW[t.level]} · {t.score}</Badge></li>)}
            </ul>
          </Section>
          <div className="print:hidden"><VendorApprovers orgId={orgId} canEdit={can("role:manage")} /></div>
          {d.overdue.length > 0 && (
            <Section title="Fixes past their target date">
              <ul className="flex flex-col divide-y divide-rule text-sm">
                {d.overdue.map((o) => <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><Link to={`/o/${orgId}/vendors/${o.vendorId}`} className="font-semibold underline">{o.vendor}</Link> · {o.title}</span><Badge tone="danger">{o.severity.toLowerCase()} · due {fmtDate(o.targetDate)}</Badge></li>)}
              </ul>
            </Section>
          )}
        </>
      )}
    </div>
  );
}
