import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";

type CheckStatus = "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE";
type Check = { code: string; area: string; title: string; status: CheckStatus; summary: string; details: string[]; controls: string[]; fix: string };
export type Posture = { generatedAt: string; score: number | null; counts: Record<CheckStatus, number>; checks: Check[] };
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

export function scoreTone(score: number | null) {
  if (score === null) return "text-muted";
  return score >= 80 ? "text-emerald-700" : score >= 50 ? "text-amber-700" : "text-red-700";
}

export function usePosture(orgId: string) {
  return useQuery({
    queryKey: ["compliance-posture", orgId],
    queryFn: () => api.get<Posture>(`/organizations/${orgId}/compliance/posture`),
    enabled: Boolean(orgId),
  });
}

export function CompliancePosturePage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();
  const posture = usePosture(orgId);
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

  if (posture.isLoading) return <p className="text-sm text-muted">Evaluating compliance posture…</p>;
  if (posture.isError) return <p role="alert" className="text-sm text-red-700">{errorText(posture.error)}</p>;
  const data = posture.data!;
  const sorted = [...data.checks].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));

  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">ConsentOS / Compliance</p>
          <h1 className="mt-2 text-2xl font-bold">Compliance posture</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Checked automatically from your live data: cookie scans, consent records, data subject requests, records of
            processing, risks, DPIAs and findings. These are operational indicators, not legal advice or certification.
          </p>
        </div>
        <button
          onClick={() => void posture.refetch()}
          disabled={posture.isFetching}
          className="rounded-md border border-rule px-3 py-2 text-sm disabled:opacity-50"
        >
          {posture.isFetching ? "Checking…" : "Re-check now"}
        </button>
      </header>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="col-span-2 rounded-xl border border-rule bg-surface p-5 lg:col-span-1">
          <p className="text-sm text-muted">Posture score</p>
          <p className={`mt-1 text-5xl font-bold tabular-nums ${scoreTone(data.score)}`}>{data.score ?? "-"}</p>
          <p className="mt-1 text-xs text-muted">out of 100 · {new Date(data.generatedAt).toLocaleString()}</p>
        </div>
        {(["FAIL", "WARN", "PASS", "NOT_APPLICABLE"] as const).map((s) => (
          <div key={s} className="rounded-xl border border-rule bg-surface p-5">
            <p className="text-sm text-muted">{BADGE[s].label}</p>
            <p className="mt-2 text-3xl font-semibold tabular-nums">{data.counts[s]}</p>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        {sorted.map((check) => (
          <article key={check.code} className="rounded-xl border border-rule bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs uppercase tracking-wide text-muted">{check.area}</p>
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
