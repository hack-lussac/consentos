import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";

type Phase = "NO_ACTION" | "REJECT" | "GPC" | "ACCEPT";
type Verdict = "PASS" | "FAIL" | "REVIEW" | "NO_BUTTON" | "NOT_RUN" | "PENDING" | "INFO";
type Website = { id: string; name: string; origins: (string | { origin: string })[] };
type AuditRow = { id: string; status: string; origin: string; pageCount: number; violationCount: number; warningCount: number; infoCount: number; startedAt: string; error: string | null };
type Audit = {
  id: string; websiteName: string; status: "RUNNING" | "COMPLETED" | "FAILED"; origin: string; phase: string; progressDone: number; progressTotal: number;
  pages: { url: string; status: number | null; title: string }[]; acceptFound: boolean | null; rejectFound: boolean | null; blockedRequests: number;
  violationCount: number; warningCount: number; infoCount: number; error: string | null; startedAt: string; completedAt: string | null; stale: boolean;
  phases: { phase: Phase; verdict: Verdict; violations: number; warnings: number; info: number }[];
  kinds: { kind: string; violations: number; warnings: number; info: number }[];
  vendors: { vendor: string; category: string; kinds: string[]; beforeConsent: boolean; afterReject: boolean; withGpc: boolean }[];
};
type Finding = { id: string; phase: Phase | null; kind: string; severity: "VIOLATION" | "WARNING" | "INFO"; rule: string; name: string; host: string; vendor: string | null; category: string; pageUrl: string; detail: Record<string, unknown> };

const PHASE: Record<Phase, { title: string; what: string }> = {
  NO_ACTION: { title: "Before any choice", what: "Visitor ignores the banner. Nothing optional may run." },
  REJECT: { title: "After Reject all", what: "Visitor refuses. Nothing optional may run afterwards." },
  GPC: { title: "With Global Privacy Control", what: "Browser asks not to sell or share data. No advertising may run." },
  ACCEPT: { title: "After Accept all", what: "Everything the site uses, for your cookie policy." },
};
const VERDICT: Record<Verdict, { text: string; tone: "neutral" | "notary" | "caution" | "danger" }> = {
  PASS: { text: "Passed", tone: "notary" }, FAIL: { text: "Failed", tone: "danger" }, REVIEW: { text: "Review", tone: "caution" },
  NO_BUTTON: { text: "No button found", tone: "caution" }, NOT_RUN: { text: "Not run", tone: "neutral" }, PENDING: { text: "Running", tone: "neutral" },
  INFO: { text: "Inventory", tone: "neutral" },
};
const KIND: Record<string, string> = {
  COOKIE: "Cookies", STORAGE: "Browser storage", REQUEST: "Tracker requests", PIXEL: "Tracking pixels", FINGERPRINT: "Fingerprinting",
  BANNER: "Banner", COOKIE_RISK: "Cookie risks",
};
const RULE: Record<string, string> = {
  before_consent: "Ran before any choice", after_reject: "Ran after Reject all", gpc_ignored: "Ran despite the GPC signal", after_accept: "Runs after Accept all",
  fingerprinting: "Reads a device fingerprint", downloaded_not_run: "Downloaded before consent (blocked from running)", no_reject_button: "No Reject button on the first screen", no_banner_found: "No consent banner found",
  long_lifetime: "Kept longer than 13 months", not_secure: "Missing the Secure flag", samesite_none_insecure: "SameSite=None without Secure",
  oversized: "Unusually large cookie", session_readable_by_scripts: "Session cookie readable by scripts",
};
const SEV_TONE = { VIOLATION: "danger", WARNING: "caution", INFO: "neutral" } as const;
const SEV_TEXT = { VIOLATION: "Violation", WARNING: "Review", INFO: "Info" } as const;
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "–");
const originsOf = (w?: Website) => (w?.origins ?? []).map((o) => (typeof o === "string" ? o : o.origin));
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const yes = (v: boolean) => (v ? <span className="font-semibold text-danger">Yes</span> : <span className="text-muted">No</span>);

export function CookieAuditPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("website:manage");
  const qc = useQueryClient();
  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: Website[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const [siteId, setSiteId] = useState("");
  const [origin, setOrigin] = useState("");
  const [maxPages, setMaxPages] = useState("10");
  const [tests, setTests] = useState({ reject: true, gpc: true, accept: true });
  const [auditId, setAuditId] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const site = sites.data?.find((s) => s.id === siteId);
  useEffect(() => { if (!siteId && sites.data?.[0]) setSiteId(sites.data[0].id); }, [sites.data, siteId]);
  useEffect(() => { setOrigin(originsOf(site)[0] ?? ""); }, [site]);

  const history = useQuery({
    queryKey: ["cookie-audits", orgId, siteId], enabled: !!siteId,
    queryFn: () => api.get<{ data: AuditRow[] }>(`/organizations/${orgId}/websites/${siteId}/cookie-audits`).then((r) => r.data),
  });
  useEffect(() => { if (history.data?.[0] && !history.data.some((a) => a.id === auditId)) setAuditId(history.data[0].id); }, [history.data, auditId]);

  const start = useMutation({
    mutationFn: () => api.post<{ id: string; maxPages?: number; pageLimit?: number }>(`/organizations/${orgId}/websites/${siteId}/cookie-audits`, { origin, maxPages: Number(maxPages) || 10, ...tests }),
    onSuccess: async (r) => {
      setAuditId(r.id);
      setNote(r.pageLimit && r.maxPages !== undefined && r.maxPages < (Number(maxPages) || 10)
        ? `This server audits at most ${r.pageLimit} pages at a time, so this audit covers the first ${r.maxPages}. A server with more memory can audit up to 50.`
        : "");
      await qc.invalidateQueries({ queryKey: ["cookie-audits", orgId, siteId] });
    },
    onError: (e) => setError(errorText(e)),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Site audit">
        Crawls your website in a real browser and tests it four ways: before any choice, after Reject all, with the Global Privacy Control
        signal, and after Accept all. It finds cookies, browser storage, tracker requests, tracking pixels and fingerprinting, and checks each cookie for risks.
      </PageHeader>

      <section className="rounded-xl border border-rule bg-surface p-5 md:p-6">
        {sites.isLoading ? <p className="text-sm text-muted">Loading…</p> : !sites.data?.length ? (
          <Empty title="No websites yet">Add a website on the Websites page first.</Empty>
        ) : (
          <form className="grid gap-4 md:grid-cols-[1fr_1fr_8rem]" onSubmit={(e) => { e.preventDefault(); setError(""); start.mutate(); }}>
            <SelectField label="Website" value={siteId} onChange={(e) => { setSiteId(e.target.value); setAuditId(""); }}>
              {sites.data.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </SelectField>
            <SelectField label="Address to audit" value={origin} onChange={(e) => setOrigin(e.target.value)}>
              {originsOf(site).map((o) => <option key={o} value={o}>{o}</option>)}
            </SelectField>
            <TextField label="Pages (max 50)" type="number" min={1} max={50} value={maxPages} onChange={(e) => setMaxPages(e.target.value)} />
            <fieldset className="flex flex-wrap gap-x-6 gap-y-2 md:col-span-3">
              <legend className="mb-2 text-sm font-semibold">Tests (the "before any choice" test always runs)</legend>
              {([["reject", "Reject all"], ["gpc", "Global Privacy Control"], ["accept", "Accept all"]] as const).map(([k, label]) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={tests[k]} onChange={(e) => setTests({ ...tests, [k]: e.target.checked })} /> {label}
                </label>
              ))}
            </fieldset>
            {error && <div className="md:col-span-3"><Notice tone="error">{error}</Notice></div>}
            {note && <div className="md:col-span-3"><Notice tone="info">{note}</Notice></div>}
            <div className="flex flex-wrap items-center gap-3 md:col-span-3">
              <Button disabled={!manage || !origin || start.isPending}>{start.isPending ? "Starting…" : "Run audit"}</Button>
              <span className="text-sm text-muted">{manage ? "About 3 to 10 seconds per page per test." : "You can view audits; running one needs permission to manage websites."}</span>
            </div>
          </form>
        )}
      </section>

      {!!history.data?.length && (
        <section className="flex flex-col gap-2">
          <h2 className="text-base font-semibold">Audits of this website</h2>
          <div className="flex flex-wrap gap-2">
            {history.data.map((a) => (
              <button key={a.id} onClick={() => setAuditId(a.id)} aria-pressed={a.id === auditId}
                className={`rounded-lg border px-3 py-2 text-left text-sm ${a.id === auditId ? "border-notary bg-notary/10" : "border-rule bg-surface hover:border-muted/40"}`}>
                <span className="block font-semibold">{fmt(a.startedAt)}</span>
                <span className="text-xs text-muted">
                  {a.status === "RUNNING" ? "Running…" : a.status === "FAILED" ? "Failed" : `${n(a.pageCount, "page")}, ${n(a.violationCount, "violation")}, ${a.warningCount} to review`}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {auditId && <AuditReport orgId={orgId} auditId={auditId} onDone={() => void qc.invalidateQueries({ queryKey: ["cookie-audits", orgId, siteId] })} />}
    </div>
  );
}

function AuditReport({ orgId, auditId, onDone }: { orgId: string; auditId: string; onDone: () => void }) {
  const q = useQuery({
    queryKey: ["cookie-audit", orgId, auditId],
    queryFn: () => api.get<Audit>(`/organizations/${orgId}/cookie-audits/${auditId}`),
    refetchInterval: (query) => (query.state.data?.status === "RUNNING" ? 2000 : false),
  });
  const status = q.data?.status;
  useEffect(() => { if (status && status !== "RUNNING") onDone(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const [filter, setFilter] = useState<{ severity: string; phase: string; kind: string }>({ severity: "", phase: "", kind: "" });
  const findings = useQuery({
    queryKey: ["cookie-audit-findings", orgId, auditId], enabled: status === "COMPLETED",
    queryFn: () => api.get<{ data: Finding[] }>(`/organizations/${orgId}/cookie-audits/${auditId}/findings`).then((r) => r.data),
  });
  const shown = useMemo(() => (findings.data ?? []).filter((f) =>
    (!filter.severity || f.severity === filter.severity) && (!filter.phase || (f.phase ?? "NONE") === filter.phase) && (!filter.kind || f.kind === filter.kind)), [findings.data, filter]);
  const [csvError, setCsvError] = useState("");

  if (q.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (q.isError || !q.data) return <Notice tone="error">{errorText(q.error)}</Notice>;
  const a = q.data;

  if (a.status === "RUNNING") {
    const label = a.phase === "CRAWL" ? "Finding pages and testing before any choice" : a.phase in PHASE ? `Testing: ${PHASE[a.phase as Phase].title.toLowerCase()}` : "Saving results";
    const pct = a.progressTotal ? Math.round((a.progressDone / a.progressTotal) * 100) : 0;
    return (
      <section className="rounded-xl border border-rule bg-surface p-5" aria-live="polite">
        <p className="text-sm font-semibold">{a.stale ? "This audit stopped responding. Run it again." : `${label}… page ${Math.min(a.progressDone + 1, a.progressTotal)} of ${a.progressTotal}`}</p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-rule/60"><div className="h-full rounded-full bg-notary transition-all" style={{ width: `${pct}%` }} /></div>
        <p className="mt-2 text-xs text-muted">Started {fmt(a.startedAt)}. You can leave this page; the audit keeps running.</p>
      </section>
    );
  }
  if (a.status === "FAILED") return <Notice tone="error">The audit failed: {a.error ?? "unknown error"}</Notice>;

  const exportCsv = async () => {
    try {
      const blob = await api.getBlob(`/organizations/${orgId}/cookie-audits/${auditId}/export.csv`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `cookie-audit-${auditId.slice(0, 8)}.csv`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setCsvError(errorText(e)); }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Result for {a.origin}</h2>
          <p className="text-sm text-muted">{a.pages.length} pages, finished {fmt(a.completedAt)}. {n(a.violationCount, "violation")}, {a.warningCount} to review.</p>
        </div>
        <Button variant="secondary" onClick={exportCsv}>Export CSV</Button>
      </div>
      {csvError && <Notice tone="error">{csvError}</Notice>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {a.phases.map((p) => {
          const v = VERDICT[p.verdict];
          return (
            <div key={p.phase} className={`rounded-xl border p-4 ${p.verdict === "FAIL" ? "border-danger/40 bg-danger/[0.05]" : "border-rule bg-surface"}`}>
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold">{PHASE[p.phase].title}</p>
                <Badge tone={v.tone}>{v.text}</Badge>
              </div>
              <p className="mt-1 text-xs text-muted">{PHASE[p.phase].what}</p>
              {p.verdict !== "NOT_RUN" && (
                <p className="mt-3 text-sm">
                  {p.phase === "ACCEPT" ? n(p.info, "item") + " found" : `${n(p.violations, "violation")}, ${p.warnings} to review`}
                  {p.verdict === "NO_BUTTON" && (p.phase === "REJECT" ? ". No Reject button was found on the first screen." : ". No Accept button was found.")}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <section className="rounded-xl border border-rule bg-surface p-5">
        <h3 className="text-base font-semibold">Trackers by company</h3>
        <p className="mt-0.5 text-sm text-muted">Each company seen on the site and whether it ran when it should not have.</p>
        {!a.vendors.length ? <p className="mt-3 text-sm text-muted">No known trackers were found.</p> : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Trackers by company</caption>
              <thead className="border-b border-rule text-muted">
                <tr>{["Company", "Type", "Found as", "Before any choice", "After Reject", "With GPC"].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {a.vendors.map((v) => (
                  <tr key={v.vendor}>
                    <td className="px-3 py-2 font-semibold">{v.vendor}</td>
                    <td className="px-3 py-2">{v.category.charAt(0) + v.category.slice(1).toLowerCase()}</td>
                    <td className="px-3 py-2 text-muted">{v.kinds.map((k) => KIND[k] ?? k).join(", ")}</td>
                    <td className="px-3 py-2">{yes(v.beforeConsent)}</td><td className="px-3 py-2">{yes(v.afterReject)}</td><td className="px-3 py-2">{yes(v.withGpc)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-rule bg-surface p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">Findings</h3>
            <p className="mt-0.5 text-sm text-muted">{shown.length} of {findings.data?.length ?? 0} shown.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <SelectField label="Severity" hideLabel value={filter.severity} onChange={(e) => setFilter({ ...filter, severity: e.target.value })}>
              <option value="">All severities</option><option value="VIOLATION">Violations</option><option value="WARNING">To review</option><option value="INFO">Info</option>
            </SelectField>
            <SelectField label="Test" hideLabel value={filter.phase} onChange={(e) => setFilter({ ...filter, phase: e.target.value })}>
              <option value="">All tests</option>{(Object.keys(PHASE) as Phase[]).map((p) => <option key={p} value={p}>{PHASE[p].title}</option>)}<option value="NONE">Cookie risks</option>
            </SelectField>
            <SelectField label="Type" hideLabel value={filter.kind} onChange={(e) => setFilter({ ...filter, kind: e.target.value })}>
              <option value="">All types</option>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </SelectField>
          </div>
        </div>
        {findings.isLoading ? <p className="mt-3 text-sm text-muted">Loading…</p> : !shown.length ? (
          <p className="mt-3 text-sm text-muted">Nothing matches these filters.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Findings</caption>
              <thead className="border-b border-rule text-muted">
                <tr>{["Severity", "What", "Name", "Company", "Page", "Details"].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {shown.slice(0, 500).map((f) => (
                  <tr key={f.id} className="align-top">
                    <td className="px-3 py-2"><Badge tone={SEV_TONE[f.severity]}>{SEV_TEXT[f.severity]}</Badge></td>
                    <td className="px-3 py-2">{RULE[f.rule] ?? f.rule}<span className="block text-xs text-muted">{KIND[f.kind] ?? f.kind}</span></td>
                    <td className="max-w-56 break-all px-3 py-2 font-semibold">{f.name}<span className="block text-xs font-normal text-muted">{f.host}</span></td>
                    <td className="px-3 py-2">{f.vendor ?? "–"}</td>
                    <td className="max-w-48 break-all px-3 py-2 text-xs text-muted">{(() => { try { return new URL(f.pageUrl).pathname; } catch { return f.pageUrl; } })()}</td>
                    <td className="max-w-72 break-all px-3 py-2 text-xs text-muted">{detailText(f)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <details className="rounded-xl border border-rule bg-surface p-5">
        <summary className="cursor-pointer text-base font-semibold">Pages audited ({a.pages.length})</summary>
        <ul className="mt-3 flex flex-col gap-1 text-sm">
          {a.pages.map((p) => <li key={p.url} className="break-all"><span className="tabular-nums text-muted">{p.status ?? "–"}</span> {p.url}{p.title ? <span className="text-muted">, {p.title}</span> : null}</li>)}
        </ul>
      </details>
    </div>
  );
}

function detailText(f: Finding): string {
  const d = f.detail as Record<string, unknown>;
  if (f.kind === "FINGERPRINT") return `Script: ${String(d.script || "inline")}`;
  if (f.kind === "STORAGE") return String(d.area ?? "");
  if (f.kind === "REQUEST" || f.kind === "PIXEL") return `${d.note ? `${String(d.note)} ` : ""}${d.selfHosted ? "Served from your own domain. " : ""}${String(d.url ?? "")}`;
  if (f.kind === "COOKIE") return `Lasts ${String(d.duration ?? "?")}${d.secure ? ", Secure" : ""}${d.sameSite ? `, SameSite=${String(d.sameSite)}` : ""}`;
  if (d.days) return `${String(d.days)} days. ${String(d.note ?? "")}`;
  return String(d.note ?? d.bytes ?? "");
}
