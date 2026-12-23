import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { fmtDate } from "../lib/format";
import { useCan } from "../lib/hooks";

interface Task {
  kind: "FINDING" | "ASSESSMENT" | "CONTROL" | "EVIDENCE" | "RISK" | "DPIA" | "VENDOR_FINDING" | "VENDOR_APPROVAL" | "BREACH_ACTION" | "PRIVACY_REQUEST";
  id: string; title: string; detail: string; dueAt: string | null; overdue: boolean; severity: string | null;
  ownerName: string | null; auto: boolean; fixSeen: boolean; assessmentId: string | null; path?: string;
}
interface Data { data: Task[]; counts: { overdue: number; thisWeek: number; total: number } }
const KIND: Record<Task["kind"], string> = { FINDING: "Finding", ASSESSMENT: "Assessment", CONTROL: "Control", EVIDENCE: "Evidence", RISK: "Risk", DPIA: "Impact assessment", VENDOR_FINDING: "Vendor finding", VENDOR_APPROVAL: "Vendor approval", BREACH_ACTION: "Breach action", PRIVACY_REQUEST: "Privacy request" };
const WHERE: Record<Task["kind"], string> = { FINDING: "compliance/manage", ASSESSMENT: "compliance/manage", CONTROL: "compliance/manage", EVIDENCE: "compliance/manage", RISK: "compliance", DPIA: "compliance", VENDOR_FINDING: "vendor-risk", VENDOR_APPROVAL: "vendor-risk", BREACH_ACTION: "breaches", PRIVACY_REQUEST: "privacy" };

/** Everything that needs doing in Compliance, in one list: overdue first, then by date. */
export function ComplianceTasksPage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();
  const manage = useCan(orgId)("compliance:manage");
  const q = useQuery({ queryKey: ["compliance-tasks", orgId], queryFn: () => api.get<Data>(`/organizations/${orgId}/compliance/tasks`) });
  const [err, setErr] = useState<string | null>(null);
  const set = useMutation({
    mutationFn: (v: { id: string; status: "REMEDIATED" | "ACCEPTED" }) => api.patch(`/organizations/${orgId}/compliance/findings/${v.id}`, { status: v.status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["compliance-tasks", orgId] }),
    onError: (e) => setErr(e instanceof ApiError ? e.message : "Could not update that."),
  });
  const now = Date.now();
  const rows = q.data?.data ?? [];
  const groups: [string, Task[]][] = [
    ["Overdue", rows.filter((t) => t.overdue)],
    ["Due in the next 7 days", rows.filter((t) => !t.overdue && t.dueAt && new Date(t.dueAt).getTime() < now + 7 * 86_400_000)],
    ["Later", rows.filter((t) => !t.overdue && t.dueAt && new Date(t.dueAt).getTime() >= now + 7 * 86_400_000)],
    ["No date", rows.filter((t) => !t.dueAt)],
  ];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Compliance tasks">
        Findings, assessments, controls, evidence and risks that need a person, in one list. ANTIMORA adds findings here automatically when a check fails, and emails the people who manage compliance when something is overdue. Nothing is closed or approved for you.
      </PageHeader>
      {err && <Notice tone="error">{err}</Notice>}
      {q.isError && <Notice tone="error">Could not load the tasks.</Notice>}
      {q.data && (
        <div className="grid grid-cols-3 gap-3">
          {[["Overdue", q.data.counts.overdue, q.data.counts.overdue > 0], ["Due this week", q.data.counts.thisWeek, false], ["Open in total", q.data.counts.total, false]].map(([l, n, warn]) => (
            <div key={String(l)} className="rounded-xl border border-rule bg-surface p-4">
              <div className={`text-2xl font-semibold ${warn ? "text-danger" : ""}`}>{String(n)}</div>
              <div className="text-sm text-muted">{String(l)}</div>
            </div>
          ))}
        </div>
      )}
      {q.data && !rows.length && <Empty title="Nothing to do">No open findings, no assessments due, no evidence about to expire. The daily check adds anything new here.</Empty>}
      {groups.filter(([, g]) => g.length).map(([title, g]) => (
        <section key={title} aria-label={title} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{title} <span className="text-sm font-normal text-muted">({g.length})</span></h2>
          <ul className="flex flex-col gap-2">
            {g.map((t) => (
              <li key={`${t.kind}${t.id}`} className={`flex flex-wrap items-start gap-3 rounded-xl border bg-surface p-4 ${t.fixSeen ? "border-notary" : "border-rule"}`}>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    {t.title}
                    <Badge tone="neutral">{KIND[t.kind]}</Badge>
                    {t.severity && <Badge tone={t.severity === "HIGH" || t.severity === "CRITICAL" ? "danger" : "caution"}>{t.severity.toLowerCase()}</Badge>}
                    {t.auto && <Badge tone="neutral">Found automatically</Badge>}
                  </p>
                  <p className="text-sm">{t.detail}</p>
                  <p className="text-sm text-muted">
                    {t.dueAt ? <>{t.overdue ? "Was due" : "Due"} {fmtDate(t.dueAt)}</> : "No due date"}
                    {t.ownerName && <> · {t.ownerName}</>}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {manage && t.kind === "FINDING" && (
                    <>
                      <Button variant={t.fixSeen ? "primary" : "secondary"} disabled={set.isPending} onClick={() => { setErr(null); set.mutate({ id: t.id, status: "REMEDIATED" }); }}>{t.fixSeen ? "Confirm fixed" : "Mark fixed"}</Button>
                      <Button variant="secondary" disabled={set.isPending} onClick={() => { setErr(null); set.mutate({ id: t.id, status: "ACCEPTED" }); }}>Accept the risk</Button>
                    </>
                  )}
                  <Link className="inline-flex min-h-9 items-center rounded-lg border border-rule px-3 py-2 text-sm font-semibold hover:bg-paper" to={`/o/${orgId}/${t.path ?? (t.kind === "FINDING" && t.auto ? "compliance/posture" : WHERE[t.kind])}`}>Open</Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
