import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Notice, PageHeader } from "../components/ui";
import { api } from "../lib/api";
import { fmtDateTime } from "../lib/format";

interface Item { kind: string; label: string; categoryLabel: string; sensitivity: string; fields: number; confirmed: number; sources: { id: string; name: string; fields: number }[] }
interface Ov { sources: { total: number; scanned: number; failing: number }; staleSources: number; lastScanAt: string | null; findings: { open: number; new: number }; gaps: { kind: string; label: string; sensitivity: string; fields: number }[]; childrenData: boolean; tasks: { open: number; overdue: number; done: number } }
const TONE: Record<string, "danger" | "caution" | "neutral"> = { CRITICAL: "danger", HIGH: "danger", MEDIUM: "caution", LOW: "neutral" };

/** Where each kind of personal data lives, built from the scans. A printable page for a DPO, an auditor or a customer's questionnaire. */
export function DataMapReportPage() {
  const { orgId = "" } = useParams();
  const inv = useQuery({ queryKey: ["dm-inv", orgId], queryFn: () => api.get<{ data: Item[] }>(`/organizations/${orgId}/discovery/inventory`) });
  const ov = useQuery({ queryKey: ["dm-ov", orgId], queryFn: () => api.get<Ov>(`/organizations/${orgId}/discovery/overview`) });
  useEffect(() => { document.title = "Data map · ANTIMORA"; }, []);
  const items = inv.data?.data ?? []; const o = ov.data;
  const bySource = new Map<string, Item[]>();
  for (const it of items) for (const s of it.sources) bySource.set(s.name, [...(bySource.get(s.name) ?? []), it]);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <PageHeader title="Data map">Where each kind of personal data lives, and which systems hold it. Built from your scans: only column names and counts, never the data. Print it or save it as a PDF.</PageHeader>
        <div className="flex gap-2"><Link to={`/o/${orgId}/data-discovery`}><Button variant="secondary">Back to discovery</Button></Link><Button onClick={() => window.print()} disabled={!inv.data}>Print or save as PDF</Button></div>
      </div>
      {(inv.isError || ov.isError) && <Notice tone="error">Could not build the data map.</Notice>}
      {(inv.isLoading || ov.isLoading) && <p className="text-sm text-muted">Building the data map…</p>}
      {inv.data && o && (
        <article className="mx-auto flex w-full max-w-4xl flex-col gap-5 rounded-2xl border border-rule bg-surface p-8 text-sm print:max-w-none print:border-0 print:p-0">
          <header className="border-b border-rule pb-4"><p className="text-muted">Data map</p><h1 className="text-3xl font-bold">{items.length} kinds of personal data in {bySource.size} {bySource.size === 1 ? "system" : "systems"}</h1><p className="text-muted">Prepared {fmtDateTime(new Date().toISOString())}{o.lastScanAt ? ` · last scan ${fmtDateTime(o.lastScanAt)}` : ""}</p></header>
          {(o.staleSources > 0 || o.sources.failing > 0 || o.sources.scanned < o.sources.total) && <Notice tone="warning">This map may be out of date: {o.sources.total - o.sources.scanned > 0 ? `${o.sources.total - o.sources.scanned} source${o.sources.total - o.sources.scanned === 1 ? " has" : "s have"} never been scanned. ` : ""}{o.staleSources > 0 ? `${o.staleSources} not scanned in 30 days. ` : ""}{o.sources.failing > 0 ? `${o.sources.failing} failing.` : ""}</Notice>}
          <section className="grid gap-2"><h2 className="border-b border-rule pb-1 text-lg font-semibold">By kind of data</h2>
            <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-left"><thead className="text-muted"><tr>{["Data", "Group", "How sensitive", "Where it lives"].map((h) => <th key={h} scope="col" className="py-1 pr-3 font-semibold">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-rule">{items.map((i) => <tr key={i.kind} className="align-top"><td className="py-1.5 pr-3 font-medium">{i.label}</td><td className="pr-3">{i.categoryLabel}</td><td className="pr-3"><Badge tone={TONE[i.sensitivity] ?? "neutral"}>{i.sensitivity.toLowerCase()}</Badge></td><td>{i.sources.map((s) => `${s.name} (${s.fields})`).join(", ")}</td></tr>)}</tbody></table></div>
          </section>
          <section className="grid gap-2"><h2 className="border-b border-rule pb-1 text-lg font-semibold">By system</h2>
            {[...bySource.entries()].map(([name, list]) => <p key={name}><b>{name}</b>: {list.map((i) => i.label).join(", ")}</p>)}
          </section>
          {o.gaps.length > 0 && <section className="grid gap-1"><h2 className="border-b border-rule pb-1 text-lg font-semibold">Found, but not in your records of processing</h2>{o.gaps.map((g) => <p key={g.kind}>{g.label} ({g.fields} {g.fields === 1 ? "field" : "fields"}). Add it to your data list, or confirm it is not personal data.</p>)}</section>}
          {o.childrenData && <Notice tone="warning">Signs of children's data were found. The DPDP Act needs a parent's or guardian's consent for anyone under 18.</Notice>}
          <p className="text-xs text-muted">Fix tasks: {o.tasks.open} open, {o.tasks.overdue} overdue, {o.tasks.done} done. The map shows what the scans found, not everything that exists: systems that are not connected are not on it.</p>
        </article>
      )}
    </div>
  );
}
