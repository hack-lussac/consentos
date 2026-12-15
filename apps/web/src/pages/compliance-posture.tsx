import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { ScoreNote, Term } from "../components/help";
import { ScoreTrend } from "../components/ScoreTrend";

type CheckStatus = "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE";
type Check = { code: string; area: string; title: string; status: CheckStatus; summary: string; details: string[]; controls: string[]; fix: string; scope?: "website" | "organization" };
export type Posture = {
  generatedAt: string; score: number | null; counts: Record<CheckStatus, number>; checks: Check[];
  websites?: { id: string; name: string }[]; websiteId?: string | null;
};
type Assessment = { id: string; name: string; framework: string; status: string };
type ApplyResult = { score: number | null; updated: { controlCode: string; status: string }[]; skipped: { controlCode: string; reason: string }[]; evidence: number };

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "The request could not be completed.");
const BADGE: Record<CheckStatus, { label: string; className: string }> = {
  FAIL: { label: "Action needed", className: "bg-red-100 text-red-800" },
  WARN: { label: "Needs attention", className: "bg-amber-100 text-amber-900" },
  PASS: { label: "Passing", className: "bg-emerald-100 text-emerald-800" },
  NOT_APPLICABLE: { label: "Not applicable", className: "bg-slate-100 text-slate-600" },
};
const ORDER: CheckStatus[] = ["FAIL", "WARN", "PASS", "NOT_APPLICABLE"];
const CONTROL_STATUS: Record<string, string> = { IMPLEMENTED: "Implemented", PARTIALLY_IMPLEMENTED: "Partially implemented", NOT_IMPLEMENTED: "Not implemented" };

/** Laws and standards a check counts towards, read from its control codes (DPDP-OPS-01 -> DPDP). */
const LAWS = [
  { key: "ALL", label: "All laws" },
  { key: "DPDP", label: "India DPDP" },
  { key: "GDPR", label: "EU GDPR" },
  { key: "PIMS", label: "ISO 27701" },
] as const;
type LawKey = (typeof LAWS)[number]["key"];
type View = { law: LawKey; hiddenAreas: string[]; onlyAction: boolean; websiteId: string };
const DEFAULT_VIEW: View = { law: "ALL", hiddenAreas: [], onlyAction: false, websiteId: "" };
const lawsOf = (c: Check) => new Set(c.controls.map((code) => code.split("-")[0]));
const scoreOf = (checks: Check[]) => {
  const n = (s: CheckStatus) => checks.filter((c) => c.status === s).length;
  const applicable = checks.length - n("NOT_APPLICABLE");
  return applicable ? Math.round(((n("PASS") + n("WARN") * 0.5) / applicable) * 100) : null;
};

/** Which checks this person wants to see, remembered per organization in this browser. */
function useView(orgId: string) {
  const key = `consentos.compliance-view.${orgId}`;
  const [view, setView] = useState<View>(() => {
    try { return { ...DEFAULT_VIEW, ...(JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<View>) }; } catch { return DEFAULT_VIEW; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(view)); } catch { /* storage unavailable: keep the choice for this visit only */ }
  }, [key, view]);
  return [view, setView] as const;
}

export function scoreTone(score: number | null) {
  if (score === null) return "text-muted";
  return score >= 80 ? "text-emerald-700" : score >= 50 ? "text-amber-700" : "text-red-700";
}

export function usePosture(orgId: string, websiteId = "") {
  return useQuery({
    queryKey: ["compliance-posture", orgId, websiteId],
    queryFn: () => api.get<Posture>(`/organizations/${orgId}/compliance/posture${websiteId ? `?websiteId=${websiteId}` : ""}`),
    enabled: Boolean(orgId),
    placeholderData: (previous) => previous, // keep the page steady while another website loads
  });
}

export function CompliancePosturePage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();
  const [view, setView] = useView(orgId);
  const posture = usePosture(orgId, view.websiteId);
  const [assessmentId, setAssessmentId] = useState("");
  const [applied, setApplied] = useState<ApplyResult | null>(null);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const assessments = useQuery({
    queryKey: ["compliance", orgId, "assessments"],
    queryFn: () => api.get<{ data: Assessment[] }>(`/organizations/${orgId}/compliance/assessments`).then((r) => r.data),
    enabled: Boolean(orgId),
  });
  const openAssessments = (assessments.data ?? []).filter((a) => a.status !== "COMPLETED");

  const apply = useMutation({
    mutationFn: () => api.post<ApplyResult>(`/organizations/${orgId}/compliance/assessments/${assessmentId}/auto-evaluate`, {}),
    onSuccess: async (result) => {
      setApplied(result);
      setMessage(`Updated ${result.updated.length} controls and attached ${result.evidence} evidence records.`);
      await qc.invalidateQueries({ queryKey: ["compliance-evidence", orgId] });
      await qc.invalidateQueries({ queryKey: ["compliance-due", orgId] });
    },
    onError: (e) => setMessage(errorText(e)),
  });

  const all = useMemo(() => posture.data?.checks ?? [], [posture.data]);
  const areas = useMemo(() => [...new Set(all.map((c) => c.area))], [all]);
  const visible = all.filter(
    (c) =>
      (view.law === "ALL" || lawsOf(c).has(view.law)) &&
      !view.hiddenAreas.includes(c.area) &&
      (!view.onlyAction || c.status === "FAIL" || c.status === "WARN"),
  );
  const inLaw = all.filter((c) => view.law === "ALL" || lawsOf(c).has(view.law));
  const websites = posture.data?.websites ?? [];
  const siteName = websites.find((w) => w.id === view.websiteId)?.name;
  const filtered = view.law !== "ALL" || view.hiddenAreas.length > 0 || view.onlyAction || Boolean(view.websiteId);
  // A remembered website that was deleted since: fall back to all websites.
  useEffect(() => {
    if (view.websiteId && posture.isError) setView({ ...view, websiteId: "" });
  }, [view, posture.isError, setView]);
  const lawLabel = LAWS.find((l) => l.key === view.law)!.label;

  if (posture.isLoading) return <p className="text-sm text-muted">Evaluating compliance posture…</p>;
  if (posture.isError) return <p role="alert" className="text-sm text-red-700">{errorText(posture.error)}</p>;
  const data = posture.data!;
  const sorted = [...visible].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));

  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Compliance score</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Checked automatically from your live data: cookie scans, consent records, privacy requests, records of
            processing, risks, deep reviews (<Term k="DPIA" />) and findings. These are operational indicators, not legal advice or certification.
          </p>
          <div className="mt-2"><ScoreNote orgId={orgId} current="compliance" /></div>
        </div>
        <button
          onClick={() => void posture.refetch()}
          disabled={posture.isFetching}
          className="rounded-md border border-rule px-3 py-2 text-sm disabled:opacity-50"
        >
          {posture.isFetching ? "Checking…" : "Re-check now"}
        </button>
      </header>

      <ScoreTrend orgId={orgId} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="col-span-2 rounded-xl border border-rule bg-surface p-5 lg:col-span-1">
          <p className="text-sm text-muted">
            {view.law === "ALL" ? "Posture score" : `Score for ${lawLabel}`}
            {siteName && <> · {siteName}</>}
          </p>
          <p className={`mt-1 text-5xl font-bold tabular-nums ${scoreTone(scoreOf(inLaw))}`}>{scoreOf(inLaw) ?? "-"}</p>
          <p className="mt-1 text-xs text-muted">
            out of 100 · {fmtDateTime(data.generatedAt)}
            {view.law !== "ALL" && <> · all laws: {data.score ?? "-"}</>}
          </p>
        </div>
        {(["FAIL", "WARN", "PASS", "NOT_APPLICABLE"] as const).map((s) => (
          <div key={s} className="rounded-xl border border-rule bg-surface p-5">
            <p className="text-sm text-muted">{BADGE[s].label}</p>
            <p className="mt-2 text-3xl font-semibold tabular-nums">{inLaw.filter((c) => c.status === s).length}</p>
          </div>
        ))}
      </section>

      <section aria-label="Choose which checks to see" className="space-y-3 rounded-xl border border-rule bg-surface p-4">
        {websites.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor="posture-website" className="mr-1 font-semibold">Website</label>
            <select
              id="posture-website"
              className="min-w-56 rounded-md border border-rule bg-paper px-2 py-1.5"
              value={view.websiteId}
              onChange={(e) => setView({ ...view, websiteId: e.target.value })}
            >
              <option value="">All websites ({websites.length})</option>
              {websites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            {siteName && (
              <span className="text-xs text-muted">Cookie and consent checks are for {siteName} only; the rest cover the whole organization.</span>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-sm font-semibold">Show checks for</span>
          {LAWS.map((l) => {
            const n = l.key === "ALL" ? all.length : all.filter((c) => lawsOf(c).has(l.key)).length;
            const on = view.law === l.key;
            return (
              <button
                key={l.key}
                type="button"
                aria-pressed={on}
                onClick={() => setView({ ...view, law: l.key })}
                className={`rounded-full border px-3 py-1 text-sm ${on ? "border-notary bg-notary text-white" : "border-rule hover:bg-paper"}`}
              >
                {l.label} <span className={on ? "text-white/80" : "text-muted"}>{n}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span className="font-semibold">Areas</span>
          {areas.map((a) => (
            <label key={a} className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={!view.hiddenAreas.includes(a)}
                onChange={(e) =>
                  setView({ ...view, hiddenAreas: e.target.checked ? view.hiddenAreas.filter((x) => x !== a) : [...view.hiddenAreas, a] })
                }
              />
              {a}
            </label>
          ))}
          <label className="inline-flex cursor-pointer items-center gap-1.5 sm:ml-auto">
            <input type="checkbox" checked={view.onlyAction} onChange={(e) => setView({ ...view, onlyAction: e.target.checked })} />
            Only what needs action
          </label>
        </div>
        {filtered && (
          <p className="text-xs text-muted">
            Showing {visible.length} of {all.length} checks.{" "}
            <button type="button" className="underline" onClick={() => setView(DEFAULT_VIEW)}>Show all</button>
          </p>
        )}
      </section>

      <section className="space-y-3">
        {!sorted.length && (
          <p className="rounded-xl border border-dashed border-rule p-6 text-center text-sm text-muted">
            {view.onlyAction ? "Nothing needs action for this selection." : "No checks match this selection."}{" "}
            <button type="button" className="underline" onClick={() => setView(DEFAULT_VIEW)}>Show all checks</button>
          </p>
        )}
        {sorted.map((check) => (
          <article key={check.code} className="rounded-xl border border-rule bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs uppercase tracking-wide text-muted">
                  {check.area}
                  {siteName && check.scope === "organization" && <span className="ml-2 normal-case tracking-normal">· whole organization</span>}
                  {siteName && check.scope === "website" && <span className="ml-2 normal-case tracking-normal">· {siteName}</span>}
                </p>
                <h2 className="font-semibold">{check.title}</h2>
                <p className="mt-1 text-sm">{check.summary}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[check.status].className}`}>
                  {BADGE[check.status].label}
                </span>
                {(check.status === "FAIL" || check.status === "WARN") && (
                  <Link to={`/o/${orgId}/${check.fix}`} className="text-sm font-semibold text-notary underline underline-offset-4">
                    Fix
                  </Link>
                )}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>Controls:</span>
              {check.controls.map((c) => <code key={c} className="rounded bg-paper px-1.5 py-0.5">{c}</code>)}
              {!!check.details.length && (
                <button className="ml-auto underline" onClick={() => setOpen({ ...open, [check.code]: !open[check.code] })}>
                  {open[check.code] ? "Hide details" : `Details (${check.details.length})`}
                </button>
              )}
            </div>
            {open[check.code] && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
                {check.details.map((d) => <li key={d}>{d}</li>)}
              </ul>
            )}
          </article>
        ))}
      </section>

      <section className="space-y-4 rounded-xl border border-rule bg-surface p-5">
        <div>
          <h2 className="font-semibold">Apply to an assessment</h2>
          <p className="mt-1 text-sm text-muted">
            Sets each covered framework control from these results and attaches a dated, hashed evidence record for every
            check used. Controls you assessed by hand are never changed.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <select
            aria-label="Assessment"
            className="min-w-64 rounded-md border border-rule bg-paper p-2 text-sm"
            value={assessmentId}
            onChange={(e) => { setAssessmentId(e.target.value); setApplied(null); setMessage(""); }}
          >
            <option value="">Select an open assessment</option>
            {openAssessments.map((a) => (
              <option key={a.id} value={a.id}>{a.name} ({a.framework.replace("_", " ")})</option>
            ))}
          </select>
          <button
            disabled={!assessmentId || apply.isPending}
            onClick={() => apply.mutate()}
            className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {apply.isPending ? "Applying…" : "Apply automated results"}
          </button>
        </div>
        {!openAssessments.length && !assessments.isLoading && (
          <p className="text-sm text-muted">
            No open assessments. Create one under <Link to={`/o/${orgId}/compliance`} className="underline">Compliance</Link>.
          </p>
        )}
        {message && <p role="status" className="rounded-md bg-paper p-3 text-sm">{message}</p>}
        {applied && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <p className="text-sm font-semibold">Controls updated ({applied.updated.length})</p>
              <ul className="mt-1 space-y-1 text-sm">
                {applied.updated.map((u) => <li key={u.controlCode}><code>{u.controlCode}</code>: {CONTROL_STATUS[u.status] ?? u.status}</li>)}
              </ul>
            </div>
            <div>
              <p className="text-sm font-semibold">Left unchanged ({applied.skipped.length})</p>
              <ul className="mt-1 space-y-1 text-sm text-muted">
                {applied.skipped.map((s) => <li key={s.controlCode}><code>{s.controlCode}</code>: {s.reason}</li>)}
              </ul>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
