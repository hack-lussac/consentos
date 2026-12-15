import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Notice } from "./ui";
import { api, ApiError } from "../lib/api";
import { fmtDateTime } from "../lib/format";

interface Check { findings: { level: "problem" | "warning" | "ok"; text: string }[]; problems: number; warnings: number }
interface Versions { current: number; data: { version: number; publishedAt: string; publishedBy: string | null; note: string | null; languages: string[]; abTest: boolean; layout: string }[] }
const MARK = { problem: "Fix", warning: "Check", ok: "Good" } as const;

/** Before publishing: a plain check of the saved draft. After: the history of what was live, with a way back. */
export function BannerPlus({ orgId, siteId, dirty, abEnabled, manage }: { orgId: string; siteId: string; dirty: boolean; abEnabled: boolean; manage: boolean }) {
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/websites/${siteId}/banner`;
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const check = useQuery({ queryKey: ["banner-check", orgId, siteId], queryFn: () => api.get<Check>(`${base}/check`), enabled: false });
  const versions = useQuery({ queryKey: ["banner-versions", orgId, siteId], queryFn: () => api.get<Versions>(`${base}/versions`), enabled: showHistory });
  const reload = () => Promise.all([qc.invalidateQueries({ queryKey: ["banner", orgId, siteId] }), qc.invalidateQueries({ queryKey: ["banner-versions", orgId, siteId] }), qc.invalidateQueries({ queryKey: ["banner-check", orgId, siteId] })]);
  const fail = (e: unknown) => setMsg({ tone: "error", text: e instanceof ApiError ? e.message : "That did not work. Try again." });
  const restore = useMutation({ mutationFn: (v: number) => api.post(`${base}/versions/${v}/restore`, {}), onSuccess: async (_r, v) => { await reload(); setMsg({ tone: "success", text: `Version ${v} is back in your draft. Publish it to put it live.` }); }, onError: fail });
  const endTest = useMutation({ mutationFn: (keep: "A" | "B") => api.post(`${base}/end-test`, { keep }), onSuccess: async (_r, k) => { await reload(); setMsg({ tone: "success", text: `Test ended. Version ${k} is in your draft. Publish to put it live.` }); }, onError: fail });
  return (
    <section className="rounded-xl border border-rule bg-surface p-4" aria-label="Check and history">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled={dirty || check.isFetching} onClick={() => void check.refetch()}>{check.isFetching ? "Checking…" : "Check the banner"}</Button>
        <Button variant="quiet" onClick={() => setShowHistory((v) => !v)}>{showHistory ? "Hide history" : "History and restore"}</Button>
        {manage && abEnabled && (
          <span className="ml-auto flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">A/B test in the draft:</span>
            <Button variant="secondary" disabled={endTest.isPending || dirty} onClick={() => endTest.mutate("A")}>End and keep A</Button>
            <Button variant="secondary" disabled={endTest.isPending || dirty} onClick={() => endTest.mutate("B")}>End and keep B</Button>
          </span>
        )}
      </div>
      {dirty && <p className="mt-2 text-xs text-muted">Save the draft first: the check reads what is saved.</p>}
      {msg && <div className="mt-3"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
      {check.data && (
        <ul className="mt-3 flex flex-col gap-1.5 text-sm">
          {check.data.findings.map((f, i) => (
            <li key={i} className="flex items-start gap-2"><Badge tone={f.level === "problem" ? "danger" : f.level === "warning" ? "caution" : "notary"}>{MARK[f.level]}</Badge><span>{f.text}</span></li>
          ))}
        </ul>
      )}
      {showHistory && (
        <div className="mt-3">
          {versions.isLoading ? <p className="text-sm text-muted">Loading…</p> : versions.isError ? <Notice tone="error">Could not load the history.</Notice> : (versions.data?.data.length ?? 0) === 0 ? <p className="text-sm text-muted">Nothing has been published yet.</p> : (
            <ul className="divide-y divide-rule text-sm">
              {versions.data!.data.map((v) => (
                <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>Version {v.version}{v.version === versions.data!.current && <> <Badge tone="notary">Live</Badge></>} <span className="text-muted">· {fmtDateTime(v.publishedAt)}{v.publishedBy ? ` · ${v.publishedBy}` : ""} · {v.layout}, {v.languages.length} language{v.languages.length === 1 ? "" : "s"}{v.abTest ? ", A/B test" : ""}</span></span>
                  {manage && v.version !== versions.data!.current && <Button variant="secondary" disabled={dirty || restore.isPending} onClick={() => restore.mutate(v.version)}>Restore to draft</Button>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
