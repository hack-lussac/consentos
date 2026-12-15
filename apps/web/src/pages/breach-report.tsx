import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Button, Notice, PageHeader } from "../components/ui";
import { api } from "../lib/api";
import { fmtDateTime } from "../lib/format";

interface R {
  generatedAt: string; organization: string;
  breach: { reference: string; title: string; description: string; stage: string; severity: string; owner: string | null; beganAt: string | null; awareAt: string; containedAt: string | null; closedAt: string | null; hoursToContain: number | null; systems: string[]; dataCategories: string[]; sensitive: boolean; children: boolean; peopleEstimate: number | null };
  decision: { reportable: boolean | null; reasons: string | null };
  deadlines: { kind: string; dueAt: string | null; originalDueAt: string | null; extendedBecause: string | null; metAt: string | null; outcome: string }[];
  notices: { kind: string; status: string; subject: string; approvedBy: string | null; sentAt: string | null; reference: string | null }[];
  people: { recorded: number; told: number; failed: number; waiting: number };
  evidence: { file: string; bytes: number; sha256: string; note: string | null; at: string }[];
  after: { rootCause: string; mitigation: string; lessons: string };
  timeline: { at: string; what: string; by: string | null }[]; gaps: string[];
}
const H = ({ children }: { children: string }) => <h2 className="border-b border-rule pb-1 text-lg font-semibold">{children}</h2>;
const w = (s: string) => s.toLowerCase().replace(/_/g, " ");

/** One printable document about one breach, for the Board, CERT-In, an auditor or an insurer. Affected people's contact details are never included. */
export function BreachReportPage() {
  const { orgId = "", breachId = "" } = useParams();
  const q = useQuery({ queryKey: ["breach-report", orgId, breachId], queryFn: () => api.get<R>(`/organizations/${orgId}/breaches/${breachId}/report`) });
  useEffect(() => { document.title = "Breach report · ANTIMORA"; }, []);
  const r = q.data;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <PageHeader title="Breach report">Everything about this breach on one page. Print it or save it as a PDF.</PageHeader>
        <div className="flex gap-2"><Link to={`/o/${orgId}/breaches/${breachId}`}><Button variant="secondary">Back to the breach</Button></Link><Button onClick={() => window.print()} disabled={!r}>Print or save as PDF</Button></div>
      </div>
      {q.isError && <Notice tone="error">Could not build the report.</Notice>}
      {q.isLoading && <p className="text-sm text-muted">Building the report…</p>}
      {r && (
        <article className="mx-auto flex w-full max-w-4xl flex-col gap-5 rounded-2xl border border-rule bg-surface p-8 text-sm print:max-w-none print:border-0 print:p-0">
          <header className="border-b border-rule pb-4"><p className="text-muted">{r.organization} · breach report {r.breach.reference}</p><h1 className="text-3xl font-bold">{r.breach.title}</h1><p className="text-muted">Prepared {fmtDateTime(r.generatedAt)}</p></header>
          {r.gaps.length > 0 && <Notice tone="warning"><b>Still to do before this is complete:</b><ul className="mt-1 list-disc pl-5">{r.gaps.map((g) => <li key={g}>{g}</li>)}</ul></Notice>}
          <section className="grid gap-1"><H>What happened</H>
            <p className="whitespace-pre-wrap">{r.breach.description || "No description recorded."}</p>
            <p>Began {r.breach.beganAt ? fmtDateTime(r.breach.beganAt) : "at an unknown time"}. We became aware {fmtDateTime(r.breach.awareAt)}. {r.breach.containedAt ? `Contained ${fmtDateTime(r.breach.containedAt)}${r.breach.hoursToContain !== null ? `, ${r.breach.hoursToContain} hours after we became aware` : ""}.` : "Not yet contained."}{r.breach.closedAt ? ` Closed ${fmtDateTime(r.breach.closedAt)}.` : ""}</p>
            <p>Systems: {r.breach.systems.join(", ") || "none recorded"}. Data: {r.breach.dataCategories.join(", ") || "none recorded"}{r.breach.sensitive ? " (includes sensitive data)" : ""}{r.breach.children ? " (includes children's data)" : ""}. People affected: about {r.breach.peopleEstimate ?? "unknown"}. Severity: {w(r.breach.severity)}. Led by {r.breach.owner ?? "nobody assigned"}.</p></section>
          <section className="grid gap-1"><H>Decision</H><p>{r.decision.reportable === null ? "Not yet assessed." : r.decision.reportable ? "Judged reportable." : "Judged not reportable."} {r.decision.reasons ?? ""}</p></section>
          <section className="grid gap-1"><H>Deadlines</H>{r.deadlines.length === 0 ? <p className="text-muted">None.</p> : r.deadlines.map((d, i) => <p key={i}><b>{d.kind}</b>: due {fmtDateTime(d.dueAt)}{d.extendedBecause ? ` (extended: ${d.extendedBecause})` : ""}. {d.metAt ? `Done ${fmtDateTime(d.metAt)}, ` : ""}<b>{d.outcome}</b>.</p>)}</section>
          <section className="grid gap-1"><H>Notices</H>{r.notices.length === 0 ? <p className="text-muted">No notices drafted.</p> : r.notices.map((n, i) => <p key={i}><b>{n.kind}</b>: {n.status}{n.approvedBy ? `, approved by ${n.approvedBy}` : ""}{n.sentAt ? `, sent ${fmtDateTime(n.sentAt)}` : ""}{n.reference ? ` (ref ${n.reference})` : ""}.</p>)}
            <p>Affected people: {r.people.recorded} recorded, {r.people.told} told, {r.people.waiting} waiting, {r.people.failed} could not be reached.</p></section>
          <section className="grid gap-1"><H>Afterwards</H><p><b>Root cause:</b> {r.after.rootCause || "not recorded"}</p><p><b>What was done to limit harm:</b> {r.after.mitigation || "not recorded"}</p><p><b>Lessons learned:</b> {r.after.lessons || "not recorded"}</p></section>
          {r.evidence.length > 0 && <section className="grid gap-1"><H>Files kept as proof</H>{r.evidence.map((e, i) => <p key={i} className="break-all">{e.file}{e.note ? ` (${e.note})` : ""}, {fmtDateTime(e.at)}<br /><span className="text-xs text-muted">fingerprint {e.sha256}</span></p>)}</section>}
          <section className="grid gap-1"><H>What happened, in order</H>{r.timeline.map((t, i) => <p key={i}><span className="tabular-nums text-muted">{fmtDateTime(t.at)}</span> {t.what}{t.by ? ` (${t.by})` : ""}</p>)}</section>
        </article>
      )}
    </div>
  );
}
