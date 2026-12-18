import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Empty, Notice, PageHeader, SelectField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { MIN_SAMPLE } from "../lib/format";
import { Loading } from "../components/Loading";

type Website = { id: string; name: string };
type Stat = { key: string; views: number; accept: number; reject: number; custom: number; optout: number; ok: number; prefs: number;
  acceptRate: number | null; rejectRate: number | null; customRate: number | null; decidedRate: number | null };
type Analytics = {
  days: number; since: string; total: Stat; daily: Stat[]; byRegion: Stat[]; byLanguage: Stat[]; byPage: Stat[]; byMode: Stat[];
  ab: null | { test: string; A: Stat; B: Stat; pValue: number; verdict: "NOT_ENOUGH_DATA" | "NO_DIFFERENCE" | "A_BETTER" | "B_BETTER"; minViews: number };
};

const REGION: Record<string, string> = { IN: "India", EU: "EU / EEA", UK: "United Kingdom", "US-CA": "US Pacific", US: "Rest of the US", OTHER: "Everywhere else" };
const MODE: Record<string, string> = { OPT_IN: "Ask first", OPT_OUT: "Opt-out notice", NOTICE: "Notice only", RECONSENT: "Asked again (policy changed)" };
const LANG: Record<string, string> = { en: "English", hi: "Hindi", bn: "Bengali", ta: "Tamil", te: "Telugu", mr: "Marathi", gu: "Gujarati", kn: "Kannada", ml: "Malayalam", fr: "French", de: "German", es: "Spanish", it: "Italian", nl: "Dutch", pt: "Portuguese", pl: "Polish" };
const pct = (v: number | null) => (v === null ? "–" : `${v.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`);
/** A share of a handful of views is noise ("100% accepted" from 1 visitor): below MIN_SAMPLE views, say so. */
const share = (v: number | null, views: number) => (views < MIN_SAMPLE ? "Too few" : pct(v));
const num = (v: number) => v.toLocaleString();

export function BannerAnalyticsPage() {
  const { orgId = "" } = useParams();
  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: Website[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const [siteId, setSiteId] = useState("");
  const [days, setDays] = useState("30");
  useEffect(() => { if (!siteId && sites.data?.[0]) setSiteId(sites.data[0].id); }, [sites.data, siteId]);
  const q = useQuery({
    queryKey: ["banner-analytics", orgId, siteId, days], enabled: !!siteId, refetchInterval: 60_000,
    queryFn: () => api.get<Analytics>(`/organizations/${orgId}/websites/${siteId}/banner/analytics?days=${days}`),
  });
  const a = q.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Banner analytics">
        How visitors respond to your consent banner: how many see it and what they choose, by day, region, language and page. Counts are anonymous day
        totals; no visitor is identified or tracked.
      </PageHeader>
      {sites.isLoading ? <Loading /> : !sites.data?.length ? <Empty title="No websites yet">Add a website on the Websites page first.</Empty> : (
        <div className="flex flex-wrap items-end gap-3">
          <SelectField label="Website" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            {sites.data.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </SelectField>
          <SelectField label="Period" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
          </SelectField>
        </div>
      )}
      {q.isError && <Notice tone="error">{q.error instanceof ApiError ? q.error.message : "Could not load the figures."}</Notice>}
      {a && (a.total.views === 0 ? (
        <Empty title="No banner views yet">Figures appear here once visitors see the banner. Make sure the snippet on your site is up to date (it updates itself within 5 minutes).</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {([["Banner views", num(a.total.views)], ["Made a choice", share(a.total.decidedRate, a.total.views)], ["Accepted all", share(a.total.acceptRate, a.total.views)],
               ["Rejected all", share(a.total.rejectRate, a.total.views)], ["Chose their own settings", share(a.total.customRate, a.total.views)], ["Opted out of sale", num(a.total.optout)]] as const).map(([label, value]) => (
              <div key={label} className="rounded-xl border border-rule bg-surface p-4">
                <p className="text-sm text-muted">{label}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
              </div>
            ))}
          </div>
          {a.total.views < MIN_SAMPLE && <p className="-mt-3 text-sm text-muted">Percentages appear once the banner has been seen {MIN_SAMPLE} times; with fewer, one visitor would swing them wildly.</p>}
          {a.ab && <AbResult ab={a.ab} orgId={orgId} />}
          <DailyChart rows={a.daily} />
          <div className="grid gap-6 xl:grid-cols-2">
            <Breakdown title="By region" rows={a.byRegion} label={(k) => REGION[k] ?? k} />
            <Breakdown title="By language" rows={a.byLanguage} label={(k) => LANG[k] ?? k} />
            <Breakdown title="By banner type" rows={a.byMode} label={(k) => MODE[k] ?? k} />
            <Breakdown title="By page (top 25)" rows={a.byPage} label={(k) => k} mono />
          </div>
        </>
      ))}
    </div>
  );
}

function AbResult({ ab, orgId }: { ab: NonNullable<Analytics["ab"]>; orgId: string }) {
  const verdict = {
    NOT_ENOUGH_DATA: { tone: "neutral" as const, text: "Not enough data yet", note: `Each version needs at least ${ab.minViews} banner views before a winner can be called.` },
    NO_DIFFERENCE: { tone: "neutral" as const, text: "No clear difference", note: "The difference so far could be chance. Keep the test running or try a bigger change." },
    A_BETTER: { tone: "notary" as const, text: "Version A does better", note: "Version A's accept rate is higher, and the difference is unlikely to be chance (95% confidence)." },
    B_BETTER: { tone: "notary" as const, text: "Version B does better", note: "Version B's accept rate is higher, and the difference is unlikely to be chance (95% confidence)." },
  }[ab.verdict];
  return (
    <section className="rounded-xl border border-rule bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">A/B test</h2>
          <p className="mt-0.5 text-sm text-muted">{verdict.note} <Link to={`/o/${orgId}/banner`} className="underline">Edit the test</Link></p>
        </div>
        <Badge tone={verdict.tone}>{verdict.text}</Badge>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">A/B test results</caption>
          <thead className="border-b border-rule text-muted"><tr>{["Version", "Views", "Accepted all", "Rejected all", "Made a choice"].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-rule">
            {[ab.A, ab.B].map((v) => (
              <tr key={v.key}>
                <td className="px-3 py-2 font-semibold">{v.key === "A" ? "A (current)" : "B (test)"}</td>
                <td className="px-3 py-2 tabular-nums">{num(v.views)}</td>
                <td className="px-3 py-2 tabular-nums">{share(v.acceptRate, v.views)}</td>
                <td className="px-3 py-2 tabular-nums">{share(v.rejectRate, v.views)}</td>
                <td className="px-3 py-2 tabular-nums">{share(v.decidedRate, v.views)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">p = {ab.pValue} (two-proportion z-test on the accept rate). Aim for clear, honest wording: a banner that people understand is worth more than a high accept rate.</p>
    </section>
  );
}

/** Daily views with the share that accepted, rejected or customised. Bars are drawn with plain elements; the table below holds the same numbers. */
function DailyChart({ rows }: { rows: Stat[] }) {
  const max = Math.max(1, ...rows.map((r) => r.views));
  const parts = [["accept", "Accepted all", "bg-notary"], ["reject", "Rejected all", "bg-danger/70"], ["custom", "Own settings", "bg-caution/80"]] as const;
  return (
    <section className="rounded-xl border border-rule bg-surface p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-base font-semibold">Per day</h2>
        <div className="flex flex-wrap gap-4 text-xs text-muted">
          {parts.map(([, label, cls]) => <span key={label} className="flex items-center gap-1.5"><span className={`inline-block h-2.5 w-2.5 rounded-sm ${cls}`} />{label}</span>)}
          <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-rule" />No choice</span>
        </div>
      </div>
      <div className="mt-4 flex h-44 items-end gap-1" role="img" aria-label={`Daily banner views, highest ${max}`}>
        {rows.map((r) => (
          <div key={r.key} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${r.key}: ${r.views} views, ${r.accept} accepted, ${r.reject} rejected, ${r.custom} own settings`}>
            <div className="flex flex-col-reverse overflow-hidden rounded-t" style={{ height: `${(r.views / max) * 100}%` }}>
              {parts.map(([k, , cls]) => <div key={k} className={cls} style={{ height: `${r.views ? (r[k] / r.views) * 100 : 0}%` }} />)}
              <div className="flex-1 bg-rule" />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted"><span>{rows[0]?.key}</span><span>{rows[rows.length - 1]?.key}</span></div>
    </section>
  );
}

function Breakdown({ title, rows, label, mono }: { title: string; rows: Stat[]; label: (k: string) => string; mono?: boolean }) {
  return (
    <section className="rounded-xl border border-rule bg-surface p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{title}</caption>
          <thead className="border-b border-rule text-muted"><tr>{["", "Views", "Accepted all", "Rejected all", "Own settings"].map((h, i) => <th key={i} scope="col" className="px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-rule">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className={`max-w-56 break-all px-2 py-2 ${mono ? "font-mono text-xs" : "font-semibold"}`}>{label(r.key)}</td>
                <td className="px-2 py-2 tabular-nums">{num(r.views)}</td>
                <td className="px-2 py-2 tabular-nums">{share(r.acceptRate, r.views)}</td>
                <td className="px-2 py-2 tabular-nums">{share(r.rejectRate, r.views)}</td>
                <td className="px-2 py-2 tabular-nums">{share(r.customRate, r.views)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
