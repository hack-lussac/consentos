import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Badge, PageHeader } from "../components/ui";
import { api } from "../lib/api";
import { useCan } from "../lib/hooks";
import { RecordsDataTab } from "./records-data";
import { RecordsRisksTab } from "./records-risks";
import { RecordsDpiaTab } from "./records-dpia";
import { RecordsChecklistTab } from "./records-checklist";

export type Member = { userId: string; displayName: string; status?: string };
export type Catalog = {
  industries: { key: string; label: string; activities: { key: string; name: string; purpose: string; personalData: string[] }[] }[];
  screening: { key: string; question: string; why: string }[];
  dpiaSections: { key: string; title: string; intro: string; questions: { key: string; label: string; help: string; long?: boolean }[] }[];
  riskCategories: string[];
};
export const BASIS: Record<string, string> = {
  CONSENT: "Consent", CONTRACT: "Needed to provide the service", LEGAL_OBLIGATION: "Required by law", VITAL_INTERESTS: "Emergency (vital interests)",
  PUBLIC_TASK: "Government function", LEGITIMATE_INTERESTS: "Legitimate interests (GDPR only)", OTHER: "Other",
};
export const FLAG_LABEL: Record<string, string> = {
  children: "Children", sensitive: "Sensitive data", largeScale: "Large scale", profiling: "Profiling", decisions: "Automatic decisions", monitoring: "Tracking or monitoring",
  newTech: "New technology / AI", combining: "Combines data sets", vulnerable: "People in a weaker position", crossBorder: "Leaves India",
};
export const CATEGORY: Record<string, string> = {
  DATA_BREACH: "Data leak", UNLAWFUL_PROCESSING: "Breaking the law", EXCESSIVE_COLLECTION: "Collecting too much", RETENTION: "Keeping too long",
  THIRD_PARTY: "Vendors", CROSS_BORDER_TRANSFER: "Data leaving India", ACCESS_CONTROL: "Who can see data", OTHER: "Other",
};
export const splitList = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
export const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString() : "–");
export const toIso = (d: string) => (d ? new Date(`${d}T00:00:00`).toISOString() : null);
export const fromIso = (s: string | null | undefined) => (s ? new Date(s).toISOString().slice(0, 10) : "");
export function useMembers(orgId: string) {
  return useQuery({ queryKey: ["members", orgId], queryFn: () => api.get<{ data: Member[] }>(`/organizations/${orgId}/members`).then((r) => r.data.filter((m) => !m.status || m.status === "active")).catch(() => [] as Member[]) });
}
export function useCatalog(orgId: string) {
  return useQuery({ queryKey: ["records-catalog", orgId], staleTime: Infinity, queryFn: () => api.get<Catalog>(`/organizations/${orgId}/records/catalog`) });
}
/** A standalone HTML report the person saves and opens to print or "Save as PDF" (works without the app's style rules). */
export function downloadReport(title: string, bodyHtml: string, fileName: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:14px/1.5 system-ui,"Segoe UI","Noto Sans",sans-serif;color:#1b2430;max-width:900px;margin:32px auto;padding:0 20px}h1{font-size:22px}h2{font-size:17px;margin-top:28px;border-top:1px solid #dde2e8;padding-top:12px}
table{border-collapse:collapse;width:100%;font-size:13px;margin:8px 0}th,td{border:1px solid #dde2e8;padding:6px;text-align:left;vertical-align:top}th{background:#f3f5f8}.muted{color:#5b6573}
.tag{display:inline-block;border:1px solid #c5ccd5;border-radius:99px;padding:0 7px;font-size:12px;margin-right:4px}@media print{body{margin:0}}
</style></head><body><h1>${esc(title)}</h1><p class="muted">Generated ${new Date().toLocaleString()} by ConsentOS</p>${bodyHtml}</body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a"); a.href = url; a.download = fileName; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const TABS = [
  { key: "data", step: 1, title: "Your data list", legal: "ROPA", what: "What personal data you use, why, where it is kept, who gets it and for how long.", next: "risks" },
  { key: "risks", step: 2, title: "Risks", legal: "Risk register", what: "What could go wrong for people, how likely and how serious, and what you do about it.", next: "dpia" },
  { key: "dpia", step: 3, title: "Deep reviews", legal: "DPIA", what: "A detailed review of the risky uses of data, before you start them. Only needed for some.", next: "checklist" },
  { key: "checklist", step: 4, title: "Law checklist", legal: "Assessment", what: "Every DPDP requirement, ticked off with proof. Much of it is filled in for you.", next: null },
] as const;

export function RecordsPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.key === params.get("tab")) ?? TABS[0];
  const go = (key: string) => setParams({ tab: key });
  const overview = useQuery({ queryKey: ["records-overview", orgId], queryFn: () => api.get<{ counts: Record<string, number>; due: { kind: string; id: string; title: string; dueAt: string; what: string }[] }>(`/organizations/${orgId}/records/overview`) });
  const c = overview.data?.counts;
  const count: Record<string, string> = c ? { data: `${c.activities} entries`, risks: `${c.risks} open${c.high ? `, ${c.high} high` : ""}`, dpia: `${c.dpias}${c.inReview ? `, ${c.inReview} to approve` : ""}`, checklist: `${c.assessments}` } : {};
  const next = tab.next ? TABS.find((t) => t.key === tab.next) : null;
  const kindTab: Record<string, string> = { ACTIVITY: "data", RISK: "risks", DPIA: "dpia", TASK: "checklist" };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Records and risks">
        The paperwork that shows you handle personal data responsibly. Work through the four steps in order: each one builds on the one before.
      </PageHeader>
      <nav aria-label="Steps" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => go(t.key)} aria-current={t.key === tab.key ? "step" : undefined}
            className={`flex flex-col items-start gap-0.5 rounded-xl border p-3 text-left ${t.key === tab.key ? "border-notary bg-notary/[0.06]" : "border-rule bg-surface hover:border-muted/40"}`}>
            <span className="text-xs font-semibold text-muted">Step {t.step}</span>
            <span className="font-semibold">{t.title} <span className="text-xs font-normal text-muted">({t.legal})</span></span>
            {count[t.key] && <span className="text-xs text-muted">{count[t.key]}</span>}
          </button>
        ))}
      </nav>
      {overview.data && overview.data.due.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-caution/30 bg-caution/[0.08] px-4 py-3 text-sm">
          <strong>Due soon:</strong>
          {overview.data.due.slice(0, 6).map((d) => (
            <button key={`${d.kind}${d.id}`} type="button" className="underline" onClick={() => go(kindTab[d.kind] ?? "data")}>{d.what}: {d.title} ({day(d.dueAt)})</button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Step {tab.step}: {tab.title}</h2>
          <p className="max-w-prose text-sm text-muted">{tab.what}</p>
        </div>
        {next && <button type="button" className="text-sm font-semibold text-notary underline" onClick={() => go(next.key)}>Next: {next.title}</button>}
      </div>
      {tab.key === "data" && <RecordsDataTab orgId={orgId} manage={manage} onDpia={() => go("dpia")} />}
      {tab.key === "risks" && <RecordsRisksTab orgId={orgId} manage={manage} />}
      {tab.key === "dpia" && <RecordsDpiaTab orgId={orgId} manage={manage} />}
      {tab.key === "checklist" && <RecordsChecklistTab orgId={orgId} manage={manage} />}
      <p className="text-xs text-muted">
        <Badge>Note</Badge> These are working records, not legal advice. The previous screen is still at <Link className="underline" to={`/o/${orgId}/compliance/classic`}>Compliance (classic)</Link>.
      </p>
    </div>
  );
}
