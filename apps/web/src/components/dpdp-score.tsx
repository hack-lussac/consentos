import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import clsx from "clsx";
import { Badge, Button } from "./ui";

export type Verdict = { label: string; tone: "good" | "fair" | "poor" };
export type NextAction = { code: string; action: string; why: string; priority: "High" | "Medium" | "Low"; status: "FAIL" | "WARN"; area: string; ref: string; fix: string; gain: number };

const TONE_TEXT = { good: "text-notary", fair: "text-caution", poor: "text-danger" } as const;
const PRIORITY_TONE = { High: "danger", Medium: "caution", Low: "neutral" } as const;

/** The score and what it means, with the change since an earlier point when there is one. */
export function ScoreCard({ score, verdict, previous, label = "DPDP score" }: { score: number | null; verdict: Verdict; previous?: { score: number; day: string } | null; label?: string }) {
  const diff = score !== null && previous ? score - previous.score : null;
  return (
    <div className="rounded-xl border border-rule bg-surface p-5">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 flex items-baseline gap-1">
        <span className={clsx("text-4xl font-bold tabular-nums", TONE_TEXT[verdict.tone])}>{score === null ? "–" : score}</span>
        {score !== null && <span className="text-sm text-muted">/ 100</span>}
      </p>
      <p className={clsx("mt-1 text-sm font-semibold", TONE_TEXT[verdict.tone])}>{verdict.label}</p>
      {diff !== null && (
        <p className="mt-1 text-xs text-muted">
          {diff === 0 ? "No change" : `${diff > 0 ? "Up" : "Down"} ${Math.abs(diff)} point${Math.abs(diff) === 1 ? "" : "s"}`} since {new Date(`${previous!.day}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
        </p>
      )}
      <p className="mt-2 text-xs text-muted">Weighted by risk: a missing item counts fully against you, an unconfirmed one half.</p>
    </div>
  );
}

/** Ranked list of what to do next. Shows the first five on screen; all of them in print. */
export function NextActions({ actions, fixLink, empty }: { actions: NextAction[]; fixLink?: (a: NextAction) => { to: string; label: string } | null; empty: ReactNode }) {
  const [all, setAll] = useState(false);
  if (!actions.length) return <p className="text-sm text-notary">{empty}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col divide-y divide-rule">
        {actions.map((a, i) => {
          const link = fixLink?.(a) ?? null;
          return (
            <li key={a.code} className={clsx("flex flex-wrap items-start gap-3 py-3", i >= 5 && !all && "hidden print:flex")}>
              <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-paper text-sm font-semibold tabular-nums" aria-hidden="true">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{a.action}</p>
                <p className="text-sm text-muted">{a.why}</p>
                <p className="mt-1 text-xs text-muted">{a.area} · {a.ref} · fixing this adds about {a.gain} point{a.gain === 1 ? "" : "s"}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={PRIORITY_TONE[a.priority]}>{a.priority} priority</Badge>
                {link && <Link to={link.to} className="no-print text-sm font-semibold text-notary underline-offset-2 hover:underline">{link.label}</Link>}
              </div>
            </li>
          );
        })}
      </ol>
      {actions.length > 5 && <div className="no-print"><Button variant="quiet" onClick={() => setAll(!all)}>{all ? "Show the top 5" : `Show all ${actions.length}`}</Button></div>}
    </div>
  );
}

/** Title block that only appears on paper / in the PDF. */
export function ReportHeader({ title, org, subtitle }: { title: string; org: string; subtitle?: string }) {
  return (
    <div className="print-only mb-4 border-b border-rule pb-3">
      <p className="text-sm font-semibold">ANTIMORA</p>
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-sm">{org}{subtitle ? ` · ${subtitle}` : ""} · {new Date().toLocaleString()}</p>
      <p className="mt-1 text-xs">A working checklist to help you comply with India’s Digital Personal Data Protection Act, 2023 and DPDP Rules, 2025. Not legal advice.</p>
    </div>
  );
}
