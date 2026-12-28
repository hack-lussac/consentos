import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../lib/api";

interface Check { code: string; status: "PASS" | "WARN" | "FAIL" | "INFO"; title: string; summary: string; fix?: string }
interface Result { checkedUrl: string; checkedAt: string; verdict: "READY" | "CHECK" | "PROBLEMS"; checks: Check[]; signals: { signal: string; from: string }[]; note: string }
const LABEL = { PASS: "OK", WARN: "Check", FAIL: "Fix", INFO: "Info" } as const;
const TONE = { PASS: "bg-notary/10 text-notary", WARN: "bg-caution/15 text-caution", FAIL: "bg-red-100 text-red-800", INFO: "bg-rule/70 text-muted" } as const;
const VERDICT = { READY: "Google Consent Mode looks right on this page.", CHECK: "Consent Mode works, but something needs a look.", PROBLEMS: "Consent Mode is not set up correctly on this page." } as const;

/** Per-website check of the Google Consent Mode set-up. Reads the page's HTML; nothing is changed. */
export function ConsentModeCheck({ orgId, websiteId }: { orgId: string; websiteId: string }) {
  const [page, setPage] = useState("");
  const run = useMutation({
    mutationFn: () => api.post<Result>(`/organizations/${orgId}/websites/${websiteId}/consent-mode-check`, page.trim() ? { url: page.trim() } : {}),
  });
  const r = run.data;
  return (
    <section className="mt-4 rounded-lg border border-rule p-4" aria-label="Google Consent Mode check">
      <h4 className="text-sm font-semibold">Check Google Consent Mode</h4>
      <p className="mt-1 text-sm text-muted">Loads a page of this website and checks that our snippet runs before Google's tags. Leave the box empty to check the home page.</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="flex min-w-[16rem] flex-1 flex-col gap-1 text-sm">Page to check (optional)
          <input className="rounded-lg border border-rule bg-surface px-3 py-2" value={page} onChange={(e) => setPage(e.target.value)} placeholder="https://example.in/checkout" />
        </label>
        <button type="button" disabled={run.isPending} onClick={() => run.mutate()} className="rounded-lg border border-rule px-3 py-2 text-sm font-semibold hover:bg-rule/40 disabled:opacity-50">
          {run.isPending ? "Checking…" : "Check now"}
        </button>
      </div>
      {run.isError && <p role="alert" className="mt-3 text-sm text-red-700">{run.error instanceof ApiError ? run.error.message : "The check could not be run. Try again."}</p>}
      {r && (
        <div className="mt-3" aria-live="polite">
          <p className="text-sm font-semibold">{VERDICT[r.verdict]}</p>
          <p className="text-xs text-muted">Checked {r.checkedUrl} at {new Date(r.checkedAt).toLocaleTimeString()}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {r.checks.map((c) => (
              <li key={c.code} className="text-sm">
                <span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[c.status]}`}>{LABEL[c.status]}</span>
                <span className="font-medium">{c.title}.</span> <span className="text-muted">{c.summary}</span>
                {c.fix && c.status !== "PASS" && <p className="ml-1 mt-1 text-sm">How to fix: {c.fix}</p>}
              </li>
            ))}
          </ul>
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-medium">What ANTIMORA tells Google</summary>
            <p className="mt-1 text-muted">Until the visitor chooses, every signal except security_storage is "denied". After they choose, each signal follows its category.</p>
            <table className="mt-2 w-full text-left text-xs">
              <caption className="sr-only">Consent Mode signals</caption>
              <thead><tr><th scope="col" className="py-1 pr-3">Google signal</th><th scope="col" className="py-1">Follows</th></tr></thead>
              <tbody>{r.signals.map((s) => <tr key={s.signal} className="border-t border-rule"><td className="py-1 pr-3"><code>{s.signal}</code></td><td className="py-1">{s.from}</td></tr>)}</tbody>
            </table>
          </details>
          <p className="mt-2 text-xs text-muted">{r.note}</p>
        </div>
      )}
    </section>
  );
}
