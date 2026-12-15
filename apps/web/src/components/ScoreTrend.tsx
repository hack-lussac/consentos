import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import "../pages/dashboard.css";
import { Button, Notice } from "./ui";
import { TimeChart } from "./charts";
import { api, ApiError } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { useCan } from "../lib/hooks";

interface History {
  data: { day: string; score: number; passing: number; warnings: number; failing: number }[];
  changes: { code: string; area: string; title: string; from: string; to: string }[];
  since: string | null;
  state: { enabled: boolean; lastRunAt: string | null; lastResult: { raised?: number; fixSeen?: number; assessmentId?: string | null; reminded?: number } | null };
}
const WORD: Record<string, string> = { PASS: "Passing", WARN: "Needs attention", FAIL: "Failing", NOT_APPLICABLE: "Not applicable" };
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** The score over time, what changed since the last daily check, and the automatic check's switch and "run now" button. */
export function ScoreTrend({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const manage = useCan(orgId)("compliance:manage");
  const q = useQuery({ queryKey: ["compliance-history", orgId], queryFn: () => api.get<History>(`/organizations/${orgId}/compliance/history?days=90`) });
  const [note, setNote] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = () => Promise.all(["compliance-history", "compliance-posture", "compliance-tasks"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] })));
  const run = useMutation({
    mutationFn: () => api.post<{ result: { raised: number; fixSeen: number; assessmentId: string | null; reminded: number } | null }>(`/organizations/${orgId}/compliance/run-now`, {}),
    onSuccess: async (r) => {
      const x = r.result;
      setNote({ tone: "success", text: x ? `Checked. ${x.raised} new finding${x.raised === 1 ? "" : "s"}${x.fixSeen ? `, ${x.fixSeen} fix${x.fixSeen === 1 ? "" : "es"} detected` : ""}${x.assessmentId ? ", and a draft assessment was prepared" : ""}.` : "Nobody in this organization can manage compliance yet, so nothing was raised." });
      await refresh();
    },
    onError: (e) => setNote({ tone: "error", text: e instanceof ApiError ? e.message : "The check failed. Try again." }),
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.request("PUT", `/organizations/${orgId}/compliance/auto`, { enabled }),
    onSuccess: refresh, onError: (e) => setNote({ tone: "error", text: e instanceof ApiError ? e.message : "Could not change that." }),
  });
  const d = q.data;
  if (q.isError) return null;
  const pts = d?.data ?? [];
  return (
    <section aria-labelledby="trend-h" className="flex flex-col gap-3 rounded-xl border border-rule bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="trend-h" className="font-semibold">Score over time</h2>
          <p className="text-sm text-muted">
            {d?.state.enabled === false ? "Automatic daily checks are off." : "Checked automatically every day."}
            {d?.state.lastRunAt && <> Last check {fmtDateTime(d.state.lastRunAt)}.</>}
          </p>
        </div>
        {manage && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={run.isPending} onClick={() => { setNote(null); run.mutate(); }}>{run.isPending ? "Checking…" : "Run the check now"}</Button>
            {d && <Button variant="secondary" disabled={toggle.isPending} onClick={() => toggle.mutate(!d.state.enabled)}>{d.state.enabled ? "Turn off daily checks" : "Turn on daily checks"}</Button>}
          </div>
        )}
      </div>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {pts.length >= 2 ? (
        <div className="viz"><TimeChart kind="lines" unit="%" height={150} labels={pts.map((p) => day(p.day))} label="Compliance score over the last 90 days" series={[{ key: "score", label: "Score", tone: "s1", values: pts.map((p) => p.score) }]} /></div>
      ) : (
        <p className="text-sm text-muted">The trend appears after the second daily check{pts.length === 1 ? ` (the first was ${day(pts[0]!.day)})` : ""}. {manage ? "Run the check now to start it." : ""}</p>
      )}
      {d && d.since && (
        <div>
          <h3 className="text-sm font-semibold">What changed since {day(d.since)}</h3>
          {d.changes.length === 0 ? <p className="text-sm text-muted">Nothing. Every check has the same result.</p> : (
            <ul className="mt-1 flex flex-col gap-1 text-sm">
              {d.changes.map((c) => (
                <li key={c.code}><span className={c.to === "PASS" ? "text-notary" : "text-danger"}>{c.to === "PASS" ? "Improved" : "Worse"}</span>: {c.title}, from {WORD[c.from]?.toLowerCase() ?? c.from} to {WORD[c.to]?.toLowerCase() ?? c.to}.</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
