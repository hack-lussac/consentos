import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import "./dashboard.css";
import { Badge, Button, Notice, PageHeader, SelectField } from "../components/ui";
import { TimeChart } from "../components/charts";
import { api } from "../lib/api";
import { fmtDateTime } from "../lib/format";

interface Report {
  generatedAt: string; organization: string; days: number; from: string; to: string;
  totals: { agreed: number; refused: number; withdrawn: number; agreeRate: number | null; people: number; purposes: number };
  byPurpose: { purpose: string; name: string; granted: number; expired: number; denied: number; withdrawn: number }[];
  daily: { day: string; agreed: number; refused: number; withdrawn: number }[];
  expiringSoon: { purpose: string; name: string; people: number }[];
  chains: { website: string; valid: boolean; checked: number }[];
}

/** Proof that consent is collected, kept and honoured: for an auditor, a regulator or a customer who asks. */
export function ConsentProofPage() {
  const { orgId = "" } = useParams();
  const [days, setDays] = useState("90");
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["consent-proof", orgId, days], queryFn: () => api.get<Report>(`/organizations/${orgId}/consent-proof/report?days=${days}`) });
  useEffect(() => { document.title = "Consent proof report · ANTIMORA"; }, []);
  const r = q.data;
  const download = async () => {
    setErr(null);
    try {
      const to = new Date(Date.now() + 86_400_000), from = new Date(Date.now() - Number(days) * 86_400_000);
      const b = await api.getBlob(`/organizations/${orgId}/consent-proof/export.csv?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
      const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "consent-decisions.csv"; a.click(); URL.revokeObjectURL(a.href);
    } catch { setErr("Could not download the list."); }
  };
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <PageHeader title="Consent proof report">What visitors chose, whether the records are intact, and what is about to expire. Print it, or download every decision as a spreadsheet.</PageHeader>
        <div className="flex flex-wrap items-end gap-2">
          <SelectField label="Period" value={days} onChange={(e) => setDays(e.target.value)}><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option></SelectField>
          <Button variant="secondary" onClick={() => void download()}>Download decisions (CSV)</Button>
          <Button onClick={() => window.print()} disabled={!r}>Print or save as PDF</Button>
        </div>
      </div>
      {err && <Notice tone="error">{err}</Notice>}
      {q.isError && <Notice tone="error">Could not build the report.</Notice>}
      {q.isLoading && <p className="text-sm text-muted">Building the report…</p>}
      {r && (
        <article className="mx-auto flex w-full max-w-4xl flex-col gap-6 rounded-2xl border border-rule bg-surface p-8 text-sm print:max-w-none print:border-0 print:p-0">
          <header className="border-b border-rule pb-4">
            <p className="text-muted">{r.organization} · consent proof report</p>
            <h1 className="text-3xl font-bold">Last {r.days} days</h1>
            <p className="text-muted">Prepared {fmtDateTime(r.generatedAt)}</p>
          </header>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[["Agreed", r.totals.agreed], ["Refused", r.totals.refused], ["Withdrawn", r.totals.withdrawn], ["Agree rate", r.totals.agreeRate === null ? "–" : `${r.totals.agreeRate}%`]].map(([l, n]) => (
              <div key={String(l)} className="rounded-lg border border-rule p-3"><div className="text-2xl font-semibold tabular-nums">{String(n)}</div><div className="text-muted">{String(l)}</div></div>
            ))}
          </section>
          {r.daily.length >= 2 && (
            <section className="viz grid gap-2"><h2 className="border-b border-rule pb-1 text-lg font-semibold">Choices per day</h2>
              <TimeChart kind="grouped" height={180} labels={r.daily.map((d) => d.day.slice(5))} label="Consent choices per day" series={[{ key: "agreed", label: "Agreed", tone: "s1", values: r.daily.map((d) => d.agreed) }, { key: "refused", label: "Refused", tone: "s2", values: r.daily.map((d) => d.refused) }]} />
            </section>
          )}
          <section className="grid gap-2"><h2 className="border-b border-rule pb-1 text-lg font-semibold">Where each purpose stands today</h2>
            <table className="w-full text-left"><thead className="text-muted"><tr>{["Purpose", "Agreed", "Expired", "Refused", "Withdrawn"].map((h) => <th key={h} scope="col" className="py-1 pr-3 font-semibold">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-rule">{r.byPurpose.map((p) => <tr key={p.purpose}><td className="py-1.5 pr-3 font-medium">{p.name}</td><td className="tabular-nums">{p.granted}</td><td className="tabular-nums">{p.expired}</td><td className="tabular-nums">{p.denied}</td><td className="tabular-nums">{p.withdrawn}</td></tr>)}</tbody></table>
          </section>
          <section className="grid gap-1"><h2 className="border-b border-rule pb-1 text-lg font-semibold">Expiring in the next 30 days</h2>
            {r.expiringSoon.length === 0 ? <p className="text-muted">Nothing expires soon.</p> : r.expiringSoon.map((e) => <p key={e.purpose}><b>{e.people}</b> {e.people === 1 ? "person's" : "people's"} agreement to <b>{e.name}</b> runs out. Ask again, or stop using their data for it.</p>)}
          </section>
          <section className="grid gap-1"><h2 className="border-b border-rule pb-1 text-lg font-semibold">Tamper check</h2>
            {r.chains.length === 0 ? <p className="text-muted">No websites yet.</p> : r.chains.map((c) => <p key={c.website} className="flex items-center gap-2">{c.valid ? <Badge tone="notary">Intact</Badge> : <Badge tone="danger">Broken</Badge>}<span><b>{c.website}</b>: {c.valid ? `${c.checked} records checked, none changed or removed.` : "a record may have been changed or removed. Do not rely on these records until that is explained."}</span></p>)}
          </section>
          <p className="text-xs text-muted">People are shown only by a short pseudonymous id. Each record is linked to the one before it, so an edit anywhere would break the chain.</p>
        </article>
      )}
    </div>
  );
}
