import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Button, Notice, PageHeader, Section } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { fmtDateTime } from "../lib/format";

interface Place { location: string; column: string; count: number | null; error?: string }
interface Db { by: "email" | "phone"; sourcesSearched: number; results: { sourceId: string; sourceName: string; error: string | null; places: Place[] }[]; note: string | null }
interface AppResult { connectionId: string; providerName: string; name: string; status: "found" | "not_found" | "error"; records: { kind: string; id: string; label: string }[]; error: string | null }
interface Report {
  generatedAt: string;
  summary: { databaseRows: number; appRecords: number; systemsWithData: number };
  databases: Db[]; apps: AppResult[]; notes: string[];
}

/** Everything held on one person: scanned databases (by email and phone) and connected systems, on one printable page. */
export function PersonReportPage() {
  const { orgId = "" } = useParams();
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const run = useMutation({
    mutationFn: () => api.post<Report>(`/organizations/${orgId}/person-report`, { ...(email.trim() ? { email: email.trim() } : {}), ...(phone.trim() ? { phone: phone.trim() } : {}) }),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); run.mutate(); };
  const r = run.data;
  const input = "mt-1 block w-full rounded-md border border-rule bg-surface px-3 py-2";

  return (
    <div className="space-y-6">
      <PageHeader title="Find a person's data">
        Search every scanned database and connected system for one person. Use it for access, correction and erasure requests, and to answer "what do you hold on me?".
      </PageHeader>
      <form onSubmit={submit} className="grid gap-3 rounded-lg border border-rule p-4 print:hidden md:grid-cols-3 md:items-end">
        <label className="text-sm">Email address<input type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></label>
        <label className="text-sm">Phone number<input className={input} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" /></label>
        <Button type="submit" disabled={run.isPending || (!email.trim() && !phone.trim())}>{run.isPending ? "Searching…" : "Search"}</Button>
      </form>
      {run.isError && <Notice tone="error">{run.error instanceof ApiError ? run.error.message : "The search could not be completed."}</Notice>}
      {r && (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-3">
            {[["Database rows", r.summary.databaseRows], ["Records in connected systems", r.summary.appRecords], ["Systems with data", r.summary.systemsWithData]].map(([l, v]) => (
              <div key={String(l)} className="rounded-lg border border-rule p-4"><p className="text-sm text-muted">{l}</p><p className="mt-1 text-3xl font-semibold">{v}</p></div>
            ))}
          </div>
          {r.databases.map((d) => (
            <Section key={d.by} title={`Databases, by ${d.by}`}>
              {d.note && <p className="text-sm text-muted">{d.note}</p>}
              {d.results.map((s) => (
                <div key={s.sourceId} className="mt-2">
                  <p className="font-medium">{s.sourceName}</p>
                  {s.error && <p className="text-sm text-red-700">{s.error}</p>}
                  <div className="overflow-x-auto">
                    <table className="mt-1 w-full min-w-[22rem] text-left text-sm">
                      <thead><tr className="text-muted"><th className="py-1 pr-3">Table</th><th className="py-1 pr-3">Column</th><th className="py-1">Rows</th></tr></thead>
                      <tbody>{s.places.map((p) => (
                        <tr key={p.location + p.column} className="border-t border-rule"><td className="py-1 pr-3">{p.location}</td><td className="py-1 pr-3">{p.column}</td><td className="py-1">{p.count ?? p.error ?? "—"}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                </div>
              ))}
            </Section>
          ))}
          {r.apps.length > 0 && (
            <Section title="Connected systems">
              {r.apps.map((a) => (
                <div key={a.connectionId} className="mt-2">
                  <p className="font-medium">{a.providerName}: {a.name} <span className="text-sm font-normal text-muted">{a.status === "found" ? `${a.records.length} found` : a.status === "not_found" ? "nothing found" : "could not search"}</span></p>
                  {a.error && <p className="text-sm text-red-700">{a.error}</p>}
                  <ul className="mt-1 list-disc pl-5 text-sm">{a.records.map((x) => <li key={x.id}>{x.kind}: {x.label}</li>)}</ul>
                </div>
              ))}
            </Section>
          )}
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          <div className="flex items-center gap-3 print:hidden">
            <Button type="button" variant="secondary" onClick={() => window.print()}>Print or save as PDF</Button>
            <span className="text-xs text-muted">Searched {fmtDateTime(r.generatedAt)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
