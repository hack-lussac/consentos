import { useEffect } from "react";
import { AgencyBrand, AgencyFooter } from "./consultant";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Notice, PageHeader } from "../components/ui";
import { api } from "../lib/api";
import { fmtDate, fmtDateTime } from "../lib/format";

interface Report {
  generatedAt: string; organization: string; summary: { total: number; high: number; medium: number; noChecklist: number };
  vendors: { id: string; name: string; role: string; country: string; agreement: string; registerRisk: string; issues: string[]; level: "HIGH" | "MEDIUM" | "LOW";
    checklist: { status: string; answeredAt: string | null; score: number | null; level: string | null; gaps: { key: string; text: string; critical: boolean; answer: string }[] } | null }[];
}
const TONE = { HIGH: "danger", MEDIUM: "caution", LOW: "notary" } as const;
const WORD = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" } as const;

/** Every vendor ranked by risk, with what is missing and what their checklist answers showed. */
export function VendorRiskReportPage() {
  const { orgId = "" } = useParams();
  const q = useQuery({ queryKey: ["vendor-risk-report", orgId], queryFn: () => api.get<Report>(`/organizations/${orgId}/vendors-risk-report`) });
  useEffect(() => { document.title = "Vendor risk report · ANTIMORA"; }, []);
  const r = q.data;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <PageHeader title="Vendor risk report">Every vendor ranked by risk, with the gaps found in the register and in their checklist answers. Print it or save it as a PDF.</PageHeader>
        <div className="flex gap-2"><Link to={`/o/${orgId}/vendors`}><Button variant="secondary">Back to vendors</Button></Link><Button onClick={() => window.print()} disabled={!r}>Print or save as PDF</Button></div>
      </div>
      {q.isError && <Notice tone="error">Could not build the report.</Notice>}
      {q.isLoading && <p className="text-sm text-muted">Building the report…</p>}
      {r && (
        <article className="mx-auto flex w-full max-w-4xl flex-col gap-5 rounded-2xl border border-rule bg-surface p-8 text-sm print:max-w-none print:border-0 print:p-0">
          <AgencyBrand />
          <header className="border-b border-rule pb-4"><p className="text-muted">{r.organization} · vendor risk report</p><h1 className="text-3xl font-bold">{r.summary.total} vendors</h1><p className="text-muted">Prepared {fmtDateTime(r.generatedAt)}</p></header>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[["High risk", r.summary.high], ["Medium risk", r.summary.medium], ["Vendors", r.summary.total], ["No checklist yet", r.summary.noChecklist]].map(([l, n]) => <div key={String(l)} className="rounded-lg border border-rule p-3"><div className="text-2xl font-semibold tabular-nums">{String(n)}</div><div className="text-muted">{String(l)}</div></div>)}
          </section>
          {r.vendors.map((v) => (
            <section key={v.id} className="break-inside-avoid rounded-lg border border-rule p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">{v.name}</h2><Badge tone={TONE[v.level]}>{WORD[v.level]} risk</Badge></div>
              <p className="text-muted">{v.role.toLowerCase()} · {v.country || "country not set"} · agreement {v.agreement.toLowerCase()}</p>
              {v.issues.length > 0 && <ul className="mt-2 list-disc pl-5">{v.issues.map((i) => <li key={i}>{i}</li>)}</ul>}
              {v.checklist?.status === "ANSWERED" ? (
                <div className="mt-2"><p><b>Checklist answered {fmtDate(v.checklist.answeredAt)}</b>{v.checklist.score !== null ? `, ${v.checklist.score}% satisfactory` : ""}.</p>
                  {v.checklist.gaps.length > 0 && <ul className="mt-1 list-disc pl-5">{v.checklist.gaps.map((g) => <li key={g.key}>{g.critical ? "Important: " : ""}{g.text} ({g.answer})</li>)}</ul>}</div>
              ) : <p className="mt-2 text-muted">{v.checklist ? "A checklist was sent and has not been answered." : "No checklist sent."}</p>}
            </section>
          ))}
          <AgencyFooter />
        </article>
      )}
    </div>
  );
}
