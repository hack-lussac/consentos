import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, TextField } from "../components/ui";
import { NextActions, ReportHeader, ScoreCard, type NextAction, type Verdict } from "../components/dpdp-score";
import { api } from "../lib/api";
import { useCan, useOrg } from "../lib/hooks";
import { errorText, Panel } from "./dpdp-readiness";
import "./dpdp-report.css";
import { fmtDateTime } from "../lib/format";
import { ScoreNote } from "../components/help";
import { Loading } from "../components/Loading";

type Status = "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE";
type Check = { code: string; area: string; title: string; ref: string; status: Status; summary: string; details: string[] };
type Scan = {
  id: string; createdAt: string; url: string; finalUrl: string; score: number | null; verdict: Verdict; checks: Check[]; actions: NextAction[]; limits: string;
  findings: { cmp: string | null; trackers: { vendor: string; category: string; where: string; gated: boolean }[]; cookies: { name: string; category: string; provider: string | null }[]; privacyUrl: string | null; consentMode: string | null; languages: string[] };
};
type Item = { id: string; url: string; finalUrl: string | null; score: number | null; createdAt: string };
const TONE: Record<Status, "notary" | "caution" | "danger" | "neutral"> = { PASS: "notary", WARN: "caution", FAIL: "danger", NOT_APPLICABLE: "neutral" };
const WORD: Record<Status, string> = { PASS: "OK", WARN: "Check", FAIL: "Missing", NOT_APPLICABLE: "Not applicable" };
const CAT: Record<string, string> = { ANALYTICS: "Analytics", ADVERTISING: "Advertising", FUNCTIONAL: "Functional", NECESSARY: "Necessary", UNCLASSIFIED: "Not sorted" };
const scoreTone = (n: number | null) => (n === null ? "neutral" : n >= 85 ? "notary" : n >= 60 ? "caution" : "danger");

export function DpdpScanPage() {
  const { orgId = "" } = useParams();
  const canScan = useCan(orgId)("compliance:manage");
  const org = useOrg(orgId).data;
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/dpdp/site-scans`;
  const [url, setUrl] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useQuery({ queryKey: ["dpdp-scans", orgId], queryFn: () => api.get<{ data: Item[] }>(base).then((r) => r.data) });
  const current = useQuery({ queryKey: ["dpdp-scan", orgId, openId], enabled: !!openId, queryFn: () => api.get<Scan>(`${base}/${openId}`) });
  const run = useMutation({
    mutationFn: () => api.post<Scan>(base, { url: url.trim() }),
    onSuccess: (s) => { qc.setQueryData(["dpdp-scan", orgId, s.id], s); setOpenId(s.id); void qc.invalidateQueries({ queryKey: ["dpdp-scans", orgId] }); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`${base}/${id}`),
    onSuccess: (_r, id) => { if (openId === id) setOpenId(null); void qc.invalidateQueries({ queryKey: ["dpdp-scans", orgId] }); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (url.trim()) run.mutate(); };
  const s = current.data;
  const areas = s ? [...new Set(s.checks.map((c) => c.area))] : [];

  return (
    <div className="flex flex-col gap-6">
      {s && <ReportHeader title="DPDP website scan" org={org?.name ?? ""} subtitle={s.finalUrl} />}
      <div className="no-print flex flex-col gap-6">
        <PageHeader title="DPDP website scan">
          Check any website against the DPDP basics: a consent banner, no tracking before consent, a privacy notice that covers withdrawal, rights,
          a grievance contact and the Data Protection Board. You get a score and what to fix first. Useful for your own sites and for prospects.
        </PageHeader>
        <ScoreNote orgId={orgId} current="scan" />
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3" autoComplete="off">
          <TextField label="Website address" placeholder="https://example.in" value={url} onChange={(e) => setUrl(e.target.value)} className="min-w-72 flex-1" maxLength={2000} />
          <Button type="submit" disabled={!canScan || !url.trim() || run.isPending}>{run.isPending ? "Scanning… (up to 30 seconds)" : "Scan website"}</Button>
        </form>
        {!canScan && <Notice tone="info">Your role can view scans but not start them.</Notice>}
        {run.isError && <Notice tone="error">{errorText(run.error)}</Notice>}
      </div>

      {openId && current.isLoading && <p className="text-sm text-muted">Loading the scan…</p>}
      {current.isError && <Notice tone="error">{errorText(current.error)}</Notice>}
      {s && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <ScoreCard score={s.score} verdict={s.verdict} label="Website DPDP score" />
            <div className="rounded-xl border border-rule bg-surface p-5 sm:col-span-2">
              <p className="text-sm text-muted">Scanned</p>
              <p className="mt-1 break-all font-semibold">{s.finalUrl}</p>
              <p className="text-sm text-muted">{fmtDateTime(s.createdAt)}</p>
              <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                <div><dt className="text-muted">Consent tool</dt><dd className="font-semibold">{s.findings.cmp ?? "None found"}</dd></div>
                <div><dt className="text-muted">Privacy notice</dt><dd className="break-all font-semibold">{s.findings.privacyUrl ?? "None found"}</dd></div>
                <div><dt className="text-muted">Google Consent Mode</dt><dd className="font-semibold">{s.findings.consentMode ?? "Not set"}</dd></div>
                <div><dt className="text-muted">Indian languages</dt><dd className="font-semibold">{s.findings.languages.length ? s.findings.languages.join(", ") : "None found"}</dd></div>
              </dl>
              <div className="no-print mt-3"><Button variant="secondary" onClick={() => window.print()}>Download report (PDF)</Button></div>
            </div>
          </div>

          <Panel title="Next actions" description="Fix these in order: the biggest legal risks first.">
            <NextActions actions={s.actions} empty="Nothing to fix on what this scan can see. Run the browser site audit for a full check." />
          </Panel>

          {areas.map((area) => (
            <Panel key={area} title={area}>
              <ul className="flex flex-col divide-y divide-rule">
                {s.checks.filter((c) => c.area === area).map((c) => (
                  <li key={c.code} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{c.title} <span className="text-xs font-normal text-muted">{c.ref}</span></p>
                      <p className="text-sm text-muted">{c.summary}</p>
                      {c.details.length > 0 && <ul className="mt-1 list-disc pl-5 text-sm text-muted">{c.details.map((d) => <li key={d} className="break-all">{d}</li>)}</ul>}
                    </div>
                    <Badge tone={TONE[c.status]}>{WORD[c.status]}</Badge>
                  </li>
                ))}
              </ul>
            </Panel>
          ))}

          {(s.findings.trackers.length > 0 || s.findings.cookies.length > 0) && (
            <Panel title="What the page loads before any choice">
              <div className="grid gap-6 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 text-sm font-semibold">Tags and pixels</h3>
                  {s.findings.trackers.length ? <ul className="flex flex-col gap-1 text-sm">{s.findings.trackers.map((t) => (
                    <li key={`${t.vendor}${t.gated}`} className="flex justify-between gap-2"><span>{t.vendor} <span className="text-muted">· {t.where}</span></span><span className={t.gated ? "text-notary" : t.category === "FUNCTIONAL" ? "text-muted" : "text-danger"}>{t.gated ? "Waits for consent" : `${CAT[t.category] ?? t.category}, runs at once`}</span></li>
                  ))}</ul> : <p className="text-sm text-muted">None found.</p>}
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-semibold">Cookies set by the server</h3>
                  {s.findings.cookies.length ? <ul className="flex flex-col gap-1 text-sm">{s.findings.cookies.map((c) => (
                    <li key={c.name} className="flex justify-between gap-2"><span className="font-mono text-xs">{c.name}</span><span className={c.category === "ANALYTICS" || c.category === "ADVERTISING" ? "text-danger" : "text-muted"}>{CAT[c.category] ?? c.category}{c.provider ? ` · ${c.provider}` : ""}</span></li>
                  ))}</ul> : <p className="text-sm text-muted">None.</p>}
                </div>
              </div>
            </Panel>
          )}
          <p className="text-xs text-muted">{s.limits} This is a quick check against DPDP basics, not legal advice.</p>
        </>
      )}

      <div className="no-print">
        <Panel title="Earlier scans">
          {list.isLoading ? <Loading /> : list.isError ? <Notice tone="error">{errorText(list.error)}</Notice> : !list.data?.length ? (
            <Empty title="No scans yet">Enter a website address above. Your own websites and prospects’ sites both work.</Empty>
          ) : (
            <ul className="flex flex-col divide-y divide-rule">
              {list.data.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpenId(i.id)}>
                    <span className="block break-all font-semibold underline-offset-2 hover:underline">{i.finalUrl ?? i.url}</span>
                    <span className="text-xs text-muted">{fmtDateTime(i.createdAt)}</span>
                  </button>
                  <div className="flex items-center gap-2">
                    <Badge tone={scoreTone(i.score)}>{i.score ?? "–"} / 100</Badge>
                    {canScan && <Button variant="quiet" aria-label={`Delete the scan of ${i.finalUrl ?? i.url}`} disabled={remove.isPending} onClick={() => remove.mutate(i.id)}>Delete</Button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
