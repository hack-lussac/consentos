import { useEffect } from "react";
import { AgencyBrand, AgencyFooter } from "./consultant";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import "./dashboard.css";
import { Button, Notice, PageHeader } from "../components/ui";
import { TimeChart } from "../components/charts";
import { api } from "../lib/api";
import { fmtDate, fmtDateTime } from "../lib/format";

interface Report {
  generatedAt: string; organization: string; score: number | null; counts: Record<string, number>;
  checks: { code: string; area: string; title: string; status: string; summary: string }[];
  history: { day: string; score: number }[];
  findings: { byStatus: { severity: string; status: string; n: number }[]; open: { title: string; severity: string; dueAt: string | null; owner: string | null }[] };
  assessments: { name: string; framework: string; status: string; dueAt: string | null; createdAt: string | null; controls: Record<string, number> }[];
  frameworks: { framework: string; total: number; automatic: number }[];
  evidence: { total: number; expired: number; soon: number };
}
const LAW: Record<string, string> = { DPDP_INDIA: "India DPDP Act", GDPR: "GDPR", ISO_27701: "ISO/IEC 27701", CUSTOM: "Custom" };
const STATUS: Record<string, string> = { PASS: "Passing", WARN: "Needs attention", FAIL: "Failing", NOT_APPLICABLE: "Not applicable" };
const CTRL: [string, string][] = [["IMPLEMENTED", "Implemented"], ["PARTIALLY_IMPLEMENTED", "Partly"], ["NOT_IMPLEMENTED", "Not implemented"], ["NOT_ASSESSED", "Not assessed"], ["NOT_APPLICABLE", "Not applicable"]];
const words = (s: string) => s.toLowerCase().replace(/_/g, " ");

/** A report for a board, an investor or an auditor. Use the browser's Print, then "Save as PDF". */
export function ComplianceReportPage() {
  const { orgId = "" } = useParams();
  const q = useQuery({ queryKey: ["compliance-report", orgId], queryFn: () => api.get<Report>(`/organizations/${orgId}/compliance/report-data`) });
  useEffect(() => { document.title = "Compliance report · ANTIMORA"; }, []);
  const r = q.data;
  const areas = r ? [...new Set(r.checks.map((c) => c.area))] : [];
  const openCount = r ? r.findings.byStatus.filter((f) => f.status === "OPEN" || f.status === "IN_PROGRESS").reduce((n, f) => n + f.n, 0) : 0;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <PageHeader title="Compliance report">A one-document summary of your compliance position: score, trend, checks, assessments, open findings and evidence. Print it or save it as a PDF.</PageHeader>
        <Button onClick={() => window.print()} disabled={!r}>Print or save as PDF</Button>
      </div>
      {q.isError && <Notice tone="error">Could not build the report.</Notice>}
      {q.isLoading && <p className="text-sm text-muted">Building the report…</p>}
      {r && (
        <article className="mx-auto flex w-full max-w-4xl flex-col gap-7 rounded-2xl border border-rule bg-surface p-8 print:max-w-none print:border-0 print:p-0">
          <AgencyBrand />
          <header className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
            <div>
              <p className="text-sm text-muted">Compliance report</p>
              <h1 className="text-3xl font-bold">{r.organization}</h1>
              <p className="text-sm text-muted">Prepared {fmtDateTime(r.generatedAt)}</p>
            </div>
            <div className="text-right">
              <p className="text-6xl font-bold tabular-nums">{r.score ?? "–"}</p>
              <p className="text-sm text-muted">out of 100</p>
            </div>
          </header>

          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[["Failing", r.counts.FAIL], ["Need attention", r.counts.WARN], ["Passing", r.counts.PASS], ["Open findings", openCount]].map(([l, n]) => (
              <div key={String(l)} className="rounded-lg border border-rule p-3"><div className="text-2xl font-semibold tabular-nums">{String(n ?? 0)}</div><div className="text-sm text-muted">{String(l)}</div></div>
            ))}
          </section>

          {r.history.length >= 2 && (
            <section className="break-inside-avoid">
              <h2 className="mb-2 text-lg font-semibold">Score over time</h2>
              <div className="viz"><TimeChart kind="lines" unit="%" height={150} labels={r.history.map((h) => new Date(`${h.day}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }))} label="Compliance score over time" series={[{ key: "s", label: "Score", tone: "s1", values: r.history.map((h) => h.score) }]} /></div>
            </section>
          )}

          <section>
            <h2 className="mb-2 text-lg font-semibold">What the automatic checks found</h2>
            {areas.map((a) => (
              <div key={a} className="mb-3 break-inside-avoid">
                <h3 className="text-sm font-semibold">{a}</h3>
                <table className="w-full text-sm"><tbody>
                  {r.checks.filter((c) => c.area === a).map((c) => (
                    <tr key={c.code} className="border-t border-rule align-top">
                      <td className="w-36 py-1.5 pr-3 font-semibold">{STATUS[c.status] ?? c.status}</td>
                      <td className="py-1.5"><span className="font-semibold">{c.title}.</span> {c.summary}</td>
                    </tr>
                  ))}
                </tbody></table>
              </div>
            ))}
          </section>

          <section className="break-inside-avoid">
            <h2 className="mb-2 text-lg font-semibold">Laws and standards covered</h2>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted"><th className="py-1">Framework</th><th>Controls</th><th>Checked automatically</th></tr></thead>
              <tbody>{r.frameworks.map((f) => <tr key={f.framework} className="border-t border-rule"><td className="py-1.5">{LAW[f.framework] ?? f.framework}</td><td>{f.total}</td><td>{f.automatic}</td></tr>)}</tbody>
            </table>
          </section>

          {r.assessments.length > 0 && (
            <section className="break-inside-avoid">
              <h2 className="mb-2 text-lg font-semibold">Assessments</h2>
              {r.assessments.map((a) => (
                <div key={a.name + a.createdAt} className="mb-2 rounded-lg border border-rule p-3 text-sm">
                  <p className="font-semibold">{a.name} <span className="font-normal text-muted">· {LAW[a.framework] ?? a.framework} · {words(a.status)}{a.dueAt ? ` · due ${fmtDate(a.dueAt)}` : ""}</span></p>
                  <p className="text-muted">{CTRL.filter(([k]) => a.controls[k]).map(([k, l]) => `${a.controls[k]} ${l.toLowerCase()}`).join(", ") || "No controls assessed yet"}</p>
                </div>
              ))}
            </section>
          )}

          <section className="break-inside-avoid">
            <h2 className="mb-2 text-lg font-semibold">Open findings</h2>
            {r.findings.open.length === 0 ? <p className="text-sm text-muted">None.</p> : (
              <table className="w-full text-sm"><tbody>
                {r.findings.open.map((f, i) => (
                  <tr key={i} className="border-t border-rule"><td className="w-24 py-1.5 font-semibold">{f.severity.toLowerCase()}</td><td>{f.title}</td><td className="w-28 text-muted">{f.dueAt ? `due ${fmtDate(f.dueAt)}` : ""}</td><td className="w-32 text-muted">{f.owner ?? ""}</td></tr>
                ))}
              </tbody></table>
            )}
          </section>

          <section className="break-inside-avoid">
            <h2 className="mb-2 text-lg font-semibold">Evidence</h2>
            <p className="text-sm">{r.evidence.total} item{r.evidence.total === 1 ? "" : "s"} registered{r.evidence.expired ? `, ${r.evidence.expired} expired` : ""}{r.evidence.soon ? `, ${r.evidence.soon} expiring within 30 days` : ""}.</p>
          </section>

          <footer className="border-t border-rule pt-4 text-xs text-muted">
            Produced by ANTIMORA from live data on the date above. These are operational indicators to support your own compliance work. They are not legal advice and not a certification.
          </footer>
          <AgencyFooter />
        </article>
      )}
    </div>
  );
}
