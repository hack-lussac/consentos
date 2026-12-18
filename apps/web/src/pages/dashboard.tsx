import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { BarList, ChartCard, SplitBar, TimeChart, fmtNumber } from "../components/charts";
import { Notice, PageHeader, SelectField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useOrg } from "../lib/hooks";
import "./dashboard.css";
import { fmtDate, fmtTime, MIN_SAMPLE } from "../lib/format";
import { ScoreNote } from "../components/help";

// ------------------------------------------------------------------------------------------------- types
type BannerTotals = { views: number; accept: number; reject: number; custom: number; other: number; decided: number; ignored: number; prefs: number;
  acceptRate: number | null; rejectRate: number | null; customRate: number | null; interactionRate: number | null };
type Keyed = { key: string; n: number };
export interface Report {
  generatedAt: string; days: number; bucket: "day" | "week" | "month"; buckets: string[];
  range: { from: string; to: string; previousFrom: string };
  websiteId: string | null;
  access: { consent: boolean; website: boolean; requests: boolean; compliance: boolean; members: boolean };
  websites: { id: string; name: string; active: boolean }[];
  banner?: { current: BannerTotals; previous: BannerTotals; series: { b: string; views: number; accept: number; reject: number; custom: number; acceptRate: number | null }[];
    byRegion: (BannerTotals & { key: string })[]; byWebsite: (BannerTotals & { key: string; name: string })[]; byMode: (BannerTotals & { key: string })[] };
  consent?: { current: ConsentTotals; previous: ConsentTotals; series: { b: string; grants: number; denies: number; withdrawals: number }[];
    byPurpose: { key: string; name: string; essential: boolean; grants: number; denies: number; withdrawals: number; optInRate: number | null }[]; byMethod: Keyed[] };
  cookies?: { total: number; byCategory: Keyed[]; beforeConsent: number; unclassified: number; scans: { completed: number; failed: number }; newInPeriod: number };
  requests?: { received: number; previousReceived: number; completed: number; onTimeRate: number | null; open: number; overdue: number; dueSoon: number;
    medianDays: number | null; previousMedianDays: number | null; series: { b: string; received: number; completed: number }[]; byType: Keyed[]; byStatus: Keyed[] };
  breaches?: { open: number; opened: number; previousOpened: number; overdue: number; bySeverity: Keyed[] };
  risks?: { high: number; medium: number; low: number; overdue: number };
  compliance?: { unavailable?: true; scope?: "website"; score: number | null; previousScore: number | null; counts: { pass: number; warn: number; fail: number };
    history: { day: string; score: number }[]; issues: Issue[]; organizationIssues?: Issue[] };
  /** Only when one website is chosen (and the role can read websites). */
  site?: SiteProfile;
}
type Issue = { code: string; area: string; title: string; status: string; summary: string; fix: string };
type SiteProfile = {
  id: string; name: string; active: boolean; origins: string[];
  install: { lastSeenAt: string; lastSeenOrigin: string | null; originAllowed: boolean; lateTrackers: number; firstSeenAt: string | null } | null;
  lastScan: { at: string; status: string; mode: string; cookies: number | null } | null;
  banner: { published: boolean; version: number | null; publishedAt: string | null };
  cookiePolicy: { version: number; publishedAt: string } | null;
};
type ConsentTotals = { total: number; grants: number; denies: number; withdrawals: number; people: number };

// ------------------------------------------------------------------------------------------------- words
const PERIODS = [{ days: 7, label: "7 days" }, { days: 30, label: "30 days" }, { days: 90, label: "90 days" }, { days: 365, label: "12 months" }] as const;
const REGION: Record<string, string> = { IN: "India", EU: "European Union", UK: "United Kingdom", "US-CA": "California", US: "United States", OTHER: "Other countries" };
const MODE: Record<string, string> = { OPT_IN: "Ask first (opt-in)", OPT_OUT: "Opt-out", NOTICE: "Notice only", RECONSENT: "Asking again" };
const CATEGORY: Record<string, string> = { NECESSARY: "Necessary", FUNCTIONAL: "Features", ANALYTICS: "Analytics", ADVERTISING: "Advertising", UNCLASSIFIED: "Not sorted yet" };
const METHOD: Record<string, string> = { banner: "Banner", preference_center: "Preference centre", api: "Your systems (API)", import: "Imported" };
const REQUEST: Record<string, string> = { ACCESS: "See my data", CORRECTION: "Correct my data", ERASURE: "Delete my data", PORTABILITY: "Copy of my data", OBJECTION: "Stop using my data",
  GRIEVANCE: "Complaint", NOMINATION: "Name someone to act for me", WITHDRAW_CONSENT: "Withdraw consent" };
const SEVERITY: Record<string, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const word = (map: Record<string, string>, k: string) => map[k] ?? k.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function bucketLabel(b: string, bucket: Report["bucket"]) {
  const [y, m, d] = b.split("-").map(Number) as [number, number, number];
  if (bucket === "month") return `${MONTHS[m - 1]} ${String(y).slice(2)}`;
  return `${d} ${MONTHS[m - 1]}`;
}
const dateText = (iso: string) => fmtDate(iso, { utc: true });
const periodText = (days: number) => (days === 365 ? "12 months" : `${days} days`);

/** "▲ 12% vs the previous 30 days", or points for rates. Direction only; whether that is good depends on the number. */
function change(cur: number | null | undefined, prev: number | null | undefined, days: number, as: "relative" | "points" = "relative") {
  const vs = `vs previous ${periodText(days)}`;
  if (cur == null || prev == null) return `No earlier figure to compare`;
  if (as === "points") {
    const d = Math.round((cur - prev) * 10) / 10;
    return d === 0 ? `No change ${vs}` : `${d > 0 ? "▲" : "▼"} ${Math.abs(d)} points ${vs}`;
  }
  if (!prev) return cur ? `New this period (none before)` : `No change ${vs}`;
  const p = Math.round(((cur - prev) / prev) * 1000) / 10;
  return p === 0 ? `No change ${vs}` : `${p > 0 ? "▲" : "▼"} ${Math.abs(p)}% ${vs}`;
}

// ------------------------------------------------------------------------------------------------- page
/**
 * Dashboard: the overall report. Banner and consent analytics, cookies, privacy requests and compliance for a
 * chosen period and website, compared with the period before. Downloadable as CSV and printable as a PDF.
 */
export function DashboardPage() {
  const { orgId = "" } = useParams();
  const { data: org } = useOrg(orgId);
  const [params, setParams] = useSearchParams();
  const days = Number(params.get("days")) || 30;
  const site = params.get("site") ?? "";
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };

  const q = useQuery({
    queryKey: ["analytics-report", orgId, days, site],
    queryFn: () => api.get<Report>(`/organizations/${orgId}/analytics/report?days=${days}${site ? `&websiteId=${site}` : ""}`),
    enabled: Boolean(orgId),
    placeholderData: (prev) => prev,
    refetchInterval: 5 * 60_000,
  });
  const r = q.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Dashboard">
        How consent, cookies, privacy requests and compliance are going{org ? ` at ${org.name}` : ""}. Pick a period and a website; every number is compared
        with the period just before it. For today's to-do list, open <Link className="font-semibold text-notary underline" to={`/o/${orgId}`}>Overview</Link>.
      </PageHeader>

      <div className="no-print -mt-2 flex flex-wrap items-end gap-3">
        <div role="group" aria-label="Period" className="inline-flex rounded-lg border border-rule bg-surface p-0.5">
          {PERIODS.map((p) => (
            <button key={p.days} type="button" aria-pressed={days === p.days} onClick={() => set("days", p.days === 30 ? "" : String(p.days))}
              className={`rounded-md px-3 py-1.5 text-sm font-semibold ${days === p.days ? "bg-notary text-white" : "text-muted hover:text-ink"}`}>
              {p.label}
            </button>
          ))}
        </div>
        {r && r.websites.length > 1 && (
          <SelectField label="Website" hideLabel value={site} onChange={(e) => set("site", e.target.value)}>
            <option value="">All websites</option>
            {r.websites.map((w) => <option key={w.id} value={w.id}>{w.name}{w.active ? "" : " (switched off)"}</option>)}
          </SelectField>
        )}
        <div className="ml-auto flex gap-2">
          <button type="button" disabled={!r} onClick={() => r && downloadCsv(r, org?.name ?? "report")}
            className="rounded-md border border-rule bg-surface px-3 py-2 text-sm font-semibold hover:border-notary/50 disabled:opacity-50">Download CSV</button>
          <button type="button" disabled={!r} onClick={() => window.print()}
            className="rounded-md border border-rule bg-surface px-3 py-2 text-sm font-semibold hover:border-notary/50 disabled:opacity-50">Print or save as PDF</button>
        </div>
      </div>

      {q.isError && <Notice tone="error">{q.error instanceof ApiError ? q.error.message : "The report could not be loaded. Try again in a minute."}</Notice>}
      {!r && q.isLoading && <p className="text-muted">Building the report…</p>}

      {r && (
        <div className={`flex flex-col gap-8 ${q.isFetching ? "opacity-70 transition-opacity" : ""}`} aria-busy={q.isFetching}>
          <p className="text-xs text-muted">
            {dateText(r.range.from)} to {dateText(r.range.to)} (UTC){site ? `, ${r.websites.find((w) => w.id === site)?.name}` : ", all websites"}.
            Shown by {r.bucket}. Updated {fmtTime(r.generatedAt)}.
          </p>
          {r.websites.length === 0 && (
            <Notice tone="info">No websites yet. <Link className="font-semibold underline" to={`/o/${orgId}/websites`}>Add your website</Link> and install the banner; numbers appear here as visitors make choices.</Notice>
          )}
          {r.websiteId ? (
            <>
              {r.site && <SiteSection site={r.site} orgId={orgId} now={new Date(r.generatedAt).getTime()} />}
              <Headline r={r} />
              {r.banner && <BannerSection r={r} orgId={orgId} />}
              {r.consent && <ConsentSection r={r} orgId={orgId} />}
              {r.cookies && <CookieSection r={r} orgId={orgId} />}
              {r.compliance && <ComplianceSection r={r} orgId={orgId} />}
              {(r.requests || r.breaches || r.compliance?.organizationIssues?.length) && <OrganizationWide r={r} orgId={orgId} />}
            </>
          ) : (
          <>
          <Headline r={r} />
          {r.banner && <BannerSection r={r} orgId={orgId} />}
          {r.consent && <ConsentSection r={r} orgId={orgId} />}
          {(r.cookies || r.requests) && (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              {r.cookies && <CookieSection r={r} orgId={orgId} />}
              {r.requests && <RequestSection r={r} orgId={orgId} />}
            </div>
          )}
          {(r.compliance || r.breaches) && <ComplianceSection r={r} orgId={orgId} />}
          </>
          )}
          {!r.banner && !r.consent && !r.cookies && !r.requests && !r.compliance && (
            <Notice tone="info">Your role doesn't include any of the areas this report covers. An administrator can give you read access to consent, websites, requests or compliance.</Notice>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------- headline
function Tile({ label, value, sub, foot, tone }: { label: string; value: ReactNode; sub?: ReactNode; foot: string; tone?: "danger" | "caution" | "notary" }) {
  return (
    <div className={`flex flex-col gap-1 rounded-xl border border-rule border-t-2 bg-surface p-4 shadow-sm transition-shadow hover:shadow-md ${tone === "danger" ? "border-t-danger" : tone === "caution" ? "border-t-caution" : tone === "notary" ? "border-t-notary" : "border-t-rule"}`}>
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={`text-[1.65rem] font-bold leading-tight tabular-nums tracking-tight ${tone === "danger" ? "text-danger" : tone === "caution" ? "text-caution" : tone === "notary" ? "text-notary" : ""}`}>
        {value}{sub && <span className="ml-1 text-sm font-medium text-muted">{sub}</span>}
      </p>
      <p className="text-xs text-muted">{foot}</p>
    </div>
  );
}

// Static class names (Tailwind only keeps classes it can see), so the row never ends in an empty cell.
const XL_COLS: Record<number, string> = { 1: "xl:grid-cols-1", 2: "xl:grid-cols-2", 3: "xl:grid-cols-3", 4: "xl:grid-cols-4", 5: "xl:grid-cols-5", 6: "xl:grid-cols-6" };

function Headline({ r }: { r: Report }) {
  const tiles: ReactNode[] = [];
  const b = r.banner, c = r.consent, q = r.requests, k = r.compliance;
  if (b) {
    tiles.push(<Tile key="views" label="Banner shown" value={fmtNumber(b.current.views)} foot={change(b.current.views, b.previous.views, r.days)} />);
    tiles.push(<Tile key="acc" label="Accepted all" value={b.current.acceptRate == null ? "–" : b.current.views < MIN_SAMPLE ? "Too few" : `${b.current.acceptRate}%`}
      foot={b.current.views < MIN_SAMPLE ? `Shown from ${MIN_SAMPLE} banner views (${b.current.views} so far)` : b.previous.views >= MIN_SAMPLE ? change(b.current.acceptRate, b.previous.acceptRate, r.days, "points") : "Share of banner views"} />);
  }
  if (c) {
    tiles.push(<Tile key="dec" label="Choices recorded" value={fmtNumber(c.current.total)} foot={`By ${fmtNumber(c.current.people)} people. ${change(c.current.total, c.previous.total, r.days)}`} />);
    tiles.push(<Tile key="wd" label="Consent withdrawn" value={fmtNumber(c.current.withdrawals)} foot={change(c.current.withdrawals, c.previous.withdrawals, r.days)} />);
  }
  if (q && !r.websiteId) tiles.push(<Tile key="req" label="Privacy requests received" value={fmtNumber(q.received)}
    tone={q.overdue ? "danger" : undefined} foot={q.overdue ? `${q.overdue} open request${q.overdue === 1 ? " is" : "s are"} late now` : change(q.received, q.previousReceived, r.days)} />);
  if (k && !k.unavailable) tiles.push(<Tile key="score" label={k.scope === "website" ? "Website checks" : "Compliance score"} value={k.score ?? "–"} sub="/ 100"
    tone={k.score == null ? undefined : k.score >= 80 ? "notary" : k.score >= 50 ? "caution" : "danger"}
    foot={k.scope === "website" ? "Cookies and consent on this website" : change(k.score, k.previousScore, r.days, "points")} />);
  if (!tiles.length) return null;
  return (
    <section aria-label="Headline numbers" className={`print-break grid grid-cols-2 gap-3 md:grid-cols-3 ${XL_COLS[tiles.length] ?? "xl:grid-cols-6"}`}>
      {tiles}
    </section>
  );
}

function SectionTitle({ title, children, link }: { title: string; children?: ReactNode; link?: { to: string; label: string } }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {children && <p className="mt-0.5 max-w-prose text-sm text-muted">{children}</p>}
      </div>
      {link && <Link to={link.to} className="no-print text-sm font-semibold text-notary underline-offset-2 hover:underline">{link.label}</Link>}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------- banner
function BannerSection({ r, orgId }: { r: Report; orgId: string }) {
  const b = r.banner!;
  const labels = b.series.map((s) => bucketLabel(s.b, r.bucket));
  const parts = [
    { key: "accept", label: "Accepted all", tone: "s1" as const, value: b.current.accept },
    { key: "reject", label: "Rejected all", tone: "s2" as const, value: b.current.reject },
    { key: "custom", label: "Chose some", tone: "s3" as const, value: b.current.custom + b.current.other },
    { key: "none", label: "No choice", tone: "s0" as const, value: b.current.ignored },
  ];
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <SectionTitle title="Banner interactions" link={{ to: `/o/${orgId}/banner-analytics`, label: "Open banner analytics" }}>
        What visitors did when the banner appeared. {b.current.views >= MIN_SAMPLE ? `${b.current.interactionRate}% made a choice.` : ""}
      </SectionTitle>
      <div className="viz print-break rounded-xl border border-rule bg-surface p-4 md:p-5">
        <SplitBar parts={parts} label="Banner choices this period" />
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <ChartCard title="Choices over time" note={`Each column is one ${r.bucket}; its height is the number of choices made.`}
            legend={parts.slice(0, 3)}
            table={{ head: ["Period", "Banner shown", "Accepted all", "Rejected all", "Chose some", "Accept rate %"], rows: b.series.map((s, i) => [labels[i]!, s.views, s.accept, s.reject, s.custom, s.acceptRate ?? "–"]) }}>
            <TimeChart kind="stacked" labels={labels} label="Banner choices over time"
              series={[{ key: "a", label: "Accepted all", tone: "s1", values: b.series.map((s) => s.accept) },
                { key: "r", label: "Rejected all", tone: "s2", values: b.series.map((s) => s.reject) },
                { key: "c", label: "Chose some", tone: "s3", values: b.series.map((s) => s.custom) }]} />
          </ChartCard>
        </div>
        <ChartCard title="Accept rate over time" note="Share of banner views where the visitor accepted all."
          table={{ head: ["Period", "Accept rate %"], rows: b.series.map((s, i) => [labels[i]!, s.acceptRate ?? "–"]) }}>
          <TimeChart kind="lines" unit="%" labels={labels} label="Accept rate over time" series={[{ key: "ar", label: "Accepted all", tone: "s1", values: b.series.map((s) => s.acceptRate) }]} />
        </ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="By visitor location" note="Accept rate where the visitor was, with how often the banner was shown."
          table={{ head: ["Location", "Banner shown", "Accepted all %", "Rejected all %"], rows: b.byRegion.map((x) => [word(REGION, x.key), x.views, x.acceptRate ?? "–", x.rejectRate ?? "–"]) }}>
          {b.byRegion.length ? <BarList label="Accept rate by location" unit="%" max={100}
            items={b.byRegion.slice(0, 8).map((x) => ({ key: x.key, label: word(REGION, x.key), value: x.acceptRate, note: `${fmtNumber(x.views)} shown` }))} /> : <Nothing />}
        </ChartCard>
        <ChartCard title={r.websiteId ? "By banner rule" : "By website"} note={r.websiteId ? "Accept rate for each way the banner asked." : "Accept rate on each website."}
          table={r.websiteId
            ? { head: ["Rule", "Banner shown", "Accepted all %"], rows: b.byMode.map((x) => [word(MODE, x.key), x.views, x.acceptRate ?? "–"]) }
            : { head: ["Website", "Banner shown", "Accepted all %", "Rejected all %", "Made a choice %"], rows: b.byWebsite.map((x) => [x.name, x.views, x.acceptRate ?? "–", x.rejectRate ?? "–", x.interactionRate ?? "–"]) }}>
          {(r.websiteId ? b.byMode : b.byWebsite).length ? (
            <BarList label={r.websiteId ? "Accept rate by banner rule" : "Accept rate by website"} unit="%" max={100}
              items={r.websiteId
                ? b.byMode.map((x) => ({ key: x.key, label: word(MODE, x.key), value: x.acceptRate, note: `${fmtNumber(x.views)} shown` }))
                : b.byWebsite.map((x) => ({ key: x.key, label: x.name, value: x.acceptRate, note: `${fmtNumber(x.views)} shown` }))} />
          ) : <Nothing />}
        </ChartCard>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------- consent
function ConsentSection({ r, orgId }: { r: Report; orgId: string }) {
  const c = r.consent!;
  const labels = c.series.map((s) => bucketLabel(s.b, r.bucket));
  const purposes = c.byPurpose.filter((p) => !p.essential);
  const methods = c.byMethod.reduce((t, m) => t + m.n, 0);
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <SectionTitle title="Consent by purpose" link={{ to: `/o/${orgId}/consent`, label: "Open consent records" }}>
        Every recorded choice, per thing you ask consent for. These are the records you can show as proof.
      </SectionTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Who says yes, per purpose" note="Share of choices that agreed. Necessary purposes don't need consent and are left out."
          table={{ head: ["Purpose", "Agreed", "Said no", "Withdrew", "Agreed %"], rows: c.byPurpose.map((p) => [p.name + (p.essential ? " (necessary)" : ""), p.grants, p.denies, p.withdrawals, p.optInRate ?? "–"]) }}>
          {purposes.length ? <BarList label="Opt-in rate by purpose" unit="%" max={100}
            items={purposes.map((p) => ({ key: p.key, label: p.name, value: p.optInRate, note: `${fmtNumber(p.grants + p.denies + p.withdrawals)} choices` }))} />
            : <p className="text-sm text-muted">No purposes yet. <Link className="font-semibold text-notary underline" to={`/o/${orgId}/consent`}>Add what you ask consent for</Link>.</p>}
          {methods > 0 && (
            <p className="mt-1 text-xs text-muted">Where choices came from: {c.byMethod.map((m) => `${word(METHOD, m.key)} ${Math.round((m.n / methods) * 100)}%`).join(", ")}.</p>
          )}
        </ChartCard>
        <ChartCard title="Choices over time" note="Agreed, said no and withdrew, per purpose and person."
          legend={[{ label: "Agreed", tone: "s1" }, { label: "Said no", tone: "s2" }, { label: "Withdrew", tone: "s3" }]}
          table={{ head: ["Period", "Agreed", "Said no", "Withdrew"], rows: c.series.map((s, i) => [labels[i]!, s.grants, s.denies, s.withdrawals]) }}>
          <TimeChart kind="lines" labels={labels} label="Consent choices over time"
            series={[{ key: "g", label: "Agreed", tone: "s1", values: c.series.map((s) => s.grants) },
              { key: "d", label: "Said no", tone: "s2", values: c.series.map((s) => s.denies) },
              { key: "w", label: "Withdrew", tone: "s3", values: c.series.map((s) => s.withdrawals) }]} />
        </ChartCard>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------- cookies
function Fact({ label, value, tone, children }: { label: string; value: ReactNode; tone?: "danger" | "caution"; children?: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`text-xl font-semibold tabular-nums ${tone === "danger" ? "text-danger" : tone === "caution" ? "text-caution" : ""}`}>{value}</dd>
      {children && <dd className="text-xs text-muted">{children}</dd>}
    </div>
  );
}

function CookieSection({ r, orgId }: { r: Report; orgId: string }) {
  const k = r.cookies!;
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <SectionTitle title="Cookies and trackers" link={{ to: `/o/${orgId}/cookies`, label: "Open cookie list" }}>
        What the scans found on {r.websiteId ? "this website" : "your websites"}. Counts are today's list, not just this period.
      </SectionTitle>
      <ChartCard title={`${fmtNumber(k.total)} cookies in use`} note="By the group visitors choose from."
        table={{ head: ["Group", "Cookies"], rows: k.byCategory.map((x) => [word(CATEGORY, x.key), x.n]) }}>
        <BarList label="Cookies by group" items={k.byCategory.map((x) => ({ key: x.key, label: word(CATEGORY, x.key), value: x.n, tone: x.key === "UNCLASSIFIED" && x.n ? "caution" : "mag" }))} />
        <dl className="mt-2 grid grid-cols-2 gap-4 border-t border-rule pt-4 sm:grid-cols-4">
          <Fact label="Tracking before consent" value={k.beforeConsent} tone={k.beforeConsent ? "danger" : undefined}>{k.beforeConsent ? <Link className="no-print underline" to={`/o/${orgId}/cookie-audit`}>See which</Link> : "None found"}</Fact>
          <Fact label="Not sorted yet" value={k.unclassified} tone={k.unclassified ? "caution" : undefined} />
          <Fact label="New this period" value={k.newInPeriod} />
          <Fact label="Cookie scans this period" value={k.scans.completed + k.scans.failed} tone={k.scans.failed ? "caution" : undefined}>{k.scans.failed ? `${k.scans.completed} finished, ${k.scans.failed} failed` : "All finished"}</Fact>
        </dl>
      </ChartCard>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------- requests
function RequestSection({ r, orgId }: { r: Report; orgId: string }) {
  const q = r.requests!;
  const labels = q.series.map((s) => bucketLabel(s.b, r.bucket));
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <SectionTitle title="Privacy requests" link={{ to: `/o/${orgId}/privacy`, label: "Open requests" }}>
        People asking to see, correct or delete their data. Covers all websites.
      </SectionTitle>
      <ChartCard title="Received and finished" legend={[{ label: "Received", tone: "s1" }, { label: "Finished", tone: "s2" }]}
        table={{ head: ["Period", "Received", "Finished"], rows: q.series.map((s, i) => [labels[i]!, s.received, s.completed]) }}>
        <TimeChart kind="grouped" labels={labels} height={170} label="Privacy requests received and finished"
          series={[{ key: "in", label: "Received", tone: "s1", values: q.series.map((s) => s.received) }, { key: "out", label: "Finished", tone: "s2", values: q.series.map((s) => s.completed) }]} />
        <dl className="grid grid-cols-2 gap-4 border-t border-rule pt-4 sm:grid-cols-4">
          <Fact label="Open now" value={q.open}>{q.dueSoon ? `${q.dueSoon} due this week` : "None due this week"}</Fact>
          <Fact label="Late now" value={q.overdue} tone={q.overdue ? "danger" : undefined}>{q.overdue ? <Link className="no-print underline" to={`/o/${orgId}/privacy`}>Answer them</Link> : "All on time"}</Fact>
          <Fact label="Finished on time" value={q.onTimeRate == null ? "–" : `${q.onTimeRate}%`}>{fmtNumber(q.completed)} finished</Fact>
          <Fact label="Typical time to finish" value={q.medianDays == null ? "–" : `${q.medianDays} days`}>
            {q.medianDays != null && q.previousMedianDays != null ? `${q.previousMedianDays} days before` : "Middle value"}
          </Fact>
        </dl>
        {q.byType.length > 0 && (
          <div className="border-t border-rule pt-4">
            <h4 className="mb-2 text-xs font-semibold text-muted">What people asked for</h4>
            <BarList label="Requests by type" items={q.byType.map((t) => ({ key: t.key, label: word(REQUEST, t.key), value: t.n }))} />
          </div>
        )}
      </ChartCard>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------- compliance
function ComplianceSection({ r, orgId }: { r: Report; orgId: string }) {
  const k = r.compliance, b = r.breaches, rk = r.risks;
  const total = k && !k.unavailable ? k.counts.pass + k.counts.warn + k.counts.fail : 0;
  const hist = k?.history ?? [];
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <SectionTitle title={k?.scope === "website" ? "This website's checks" : "Compliance"} link={{ to: `/o/${orgId}/compliance/posture`, label: "Open compliance score" }}>
        {k?.scope === "website"
          ? "The automatic checks about this website: cookie scans, tracking before consent, sorted cookies and recorded choices."
          : "Checked automatically from your live data. Covers all websites."}
      </SectionTitle>
      {k?.scope !== "website" && <ScoreNote orgId={orgId} current="compliance" />}
      <div className="grid gap-4 xl:grid-cols-3">
        {k && (k.unavailable ? <Notice tone="warning">The compliance score couldn't be worked out just now.</Notice> : (
          <ChartCard title={k.scope === "website" ? "Score for this website" : "Score over time"} note={k.scope === "website" ? "Worked out from this website's checks only." : hist.length > 1 ? "One point per day the score was checked." : "The trend builds up from today: the score is saved once a day."}
            table={{ head: ["Day", "Score"], rows: hist.map((h) => [dateText(h.day), h.score]) }}>
            <div className="flex items-baseline gap-2">
              <span className={`text-4xl font-bold tabular-nums ${k.score == null ? "" : k.score >= 80 ? "text-notary" : k.score >= 50 ? "text-caution" : "text-danger"}`}>{k.score ?? "–"}</span>
              <span className="text-sm text-muted">/ 100</span>
            </div>
            {total > 0 && (
              <div className="flex h-2 gap-[2px] overflow-hidden rounded-full" role="img" aria-label={`${k.counts.pass} checks pass, ${k.counts.warn} to review, ${k.counts.fail} failing`}>
                <span className="bg-notary" style={{ width: `${(k.counts.pass / total) * 100}%` }} />
                <span className="bg-caution" style={{ width: `${(k.counts.warn / total) * 100}%` }} />
                <span className="bg-danger" style={{ width: `${(k.counts.fail / total) * 100}%` }} />
              </div>
            )}
            <p className="text-xs text-muted">{k.counts.pass} pass, {k.counts.warn} to review, {k.counts.fail} failing</p>
            {hist.length > 1 && <TimeChart kind="lines" unit="%" height={130} labels={hist.map((h) => bucketLabel(h.day, "day"))} label="Compliance score over time"
              series={[{ key: "s", label: "Score", tone: "s1", values: hist.map((h) => h.score) }]} />}
          </ChartCard>
        ))}
        {k && !k.unavailable && (
          <section className="print-break flex flex-col gap-3 rounded-xl border border-rule bg-surface p-4 md:p-5 xl:col-span-2">
            <h3 className="text-sm font-semibold">{k.scope === "website" ? "What to fix on this website" : "What is holding the score back"}</h3>
            {k.issues.length ? (
              <ul className="divide-y divide-rule">
                {k.issues.slice(0, 6).map((i) => (
                  <li key={i.code} className="flex items-start gap-3 py-2.5 text-sm">
                    <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${i.status === "FAIL" ? "bg-danger/10 text-danger" : "bg-caution/15 text-caution"}`}>
                      {i.status === "FAIL" ? "Failing" : "Review"}
                    </span>
                    <span className="min-w-0 flex-1"><span className="font-semibold">{i.title}.</span> <span className="text-muted">{i.summary}</span></span>
                    <Link to={`/o/${orgId}/${i.fix}`} className="no-print shrink-0 text-xs font-semibold text-notary underline">Fix</Link>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-notary">{k.scope === "website" ? "Every check for this website passes." : "Every automatic check passes."}</p>}
            {(b || rk) && k.scope !== "website" && (
              <dl className="mt-auto grid grid-cols-2 gap-4 border-t border-rule pt-4 sm:grid-cols-4">
                {b && <Fact label="Open data breaches" value={b.open} tone={b.overdue ? "danger" : b.open ? "caution" : undefined}>
                  {b.overdue ? `${b.overdue} past a deadline` : b.open ? b.bySeverity.filter((s) => s.n).map((s) => `${s.n} ${word(SEVERITY, s.key).toLowerCase()}`).join(", ") : `${b.opened} reported this period`}
                </Fact>}
                {rk && <>
                  <Fact label="High risks open" value={rk.high} tone={rk.high ? "danger" : undefined}>Score 15 or more</Fact>
                  <Fact label="Medium risks open" value={rk.medium} tone={rk.medium ? "caution" : undefined}>Score 8 to 14</Fact>
                  <Fact label="Risk actions late" value={rk.overdue} tone={rk.overdue ? "danger" : undefined}>{rk.low} low risks open</Fact>
                </>}
              </dl>
            )}
          </section>
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------- one website
const ago = (iso: string, now: number) => {
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  return m < 2 ? "just now" : m < 60 ? `${m} minutes ago` : m < 48 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
};
type Tone = "ok" | "warn" | "bad";
const PILL: Record<Tone, string> = { ok: "bg-notary/10 text-notary", warn: "bg-caution/15 text-caution", bad: "bg-danger/10 text-danger" };

function SiteFact({ label, tone, state, children, link }: { label: string; tone: Tone; state: string; children?: ReactNode; link?: { to: string; label: string } }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 bg-surface p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p><span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${PILL[tone]}`}>{state}</span></p>
      {children && <p className="text-xs text-muted">{children}</p>}
      {link && <Link to={link.to} className="no-print mt-auto pt-1 text-xs font-semibold text-notary underline">{link.label}</Link>}
    </div>
  );
}

/** Set-up state of the chosen website: is the snippet live, scanned, banner and cookie policy published. */
function SiteSection({ site, orgId, now }: { site: SiteProfile; orgId: string; now: number }) {
  const i = site.install, sc = site.lastScan;
  const install: { tone: Tone; state: string; note: ReactNode } = !i
    ? { tone: "bad", state: "Not seen yet", note: "No visit with the snippet so far. Put it as the first line in <head> on every page." }
    : !i.originAllowed
      ? { tone: "warn", state: "Wrong address", note: `Seen on ${i.lastSeenOrigin ?? "an address"} that isn't listed for this website, so choices there can't be saved.` }
      : i.lateTrackers > 0
        ? { tone: "warn", state: "Move the snippet up", note: `${i.lateTrackers} tracking script(s) load before it. Seen ${ago(i.lastSeenAt, now)}.` }
        : now - new Date(i.lastSeenAt).getTime() > 7 * 86_400_000
          ? { tone: "warn", state: "Not seen recently", note: `Last seen ${ago(i.lastSeenAt, now)} on ${i.lastSeenOrigin ?? "the site"}.` }
          : { tone: "ok", state: "Installed", note: `Seen ${ago(i.lastSeenAt, now)} on ${i.lastSeenOrigin ?? "the site"}.` };
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <SectionTitle title={site.name} link={{ to: `/o/${orgId}/websites`, label: "Manage this website" }}>
        {site.active ? "" : "This website is switched off. "}
        {site.origins.length ? `Addresses: ${site.origins.join(", ")}.` : "No addresses added yet."}
      </SectionTitle>
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-rule bg-rule sm:grid-cols-2 xl:grid-cols-4">
        <SiteFact label="Snippet on the website" tone={install.tone} state={install.state} link={{ to: `/o/${orgId}/websites`, label: "Get the snippet" }}>{install.note}</SiteFact>
        <SiteFact label="Cookie scan" tone={!sc ? "bad" : sc.status === "FAILED" ? "warn" : now - new Date(sc.at).getTime() > 30 * 86_400_000 ? "warn" : "ok"}
          state={!sc ? "Never scanned" : sc.status === "FAILED" ? "Last scan failed" : sc.status === "COMPLETED" ? "Scanned" : "Scan running"}
          link={{ to: `/o/${orgId}/cookies`, label: sc ? "Scan again" : "Scan now" }}>
          {sc ? `${dateText(sc.at)}, ${sc.mode === "BROWSER" ? "full browser scan" : "quick scan"}${typeof sc.cookies === "number" ? `, ${sc.cookies} cookies` : ""}.` : "Scan it to find the cookies it sets."}
        </SiteFact>
        <SiteFact label="Consent banner" tone={site.banner.published ? "ok" : "warn"} state={site.banner.published ? `Published v${site.banner.version ?? 1}` : "Default design"}
          link={{ to: `/o/${orgId}/banner`, label: site.banner.published ? "Edit banner" : "Design and publish" }}>
          {site.banner.published && site.banner.publishedAt ? `Since ${dateText(site.banner.publishedAt)}.` : "Visitors see the built-in banner until you publish your own."}
        </SiteFact>
        <SiteFact label="Cookie policy page" tone={site.cookiePolicy ? "ok" : "warn"} state={site.cookiePolicy ? `Published v${site.cookiePolicy.version}` : "Not published"}
          link={{ to: `/o/${orgId}/cookie-policy`, label: site.cookiePolicy ? "Open cookie policy" : "Publish it" }}>
          {site.cookiePolicy ? `Since ${dateText(site.cookiePolicy.publishedAt)}.` : "The public list of cookies on this website."}
        </SiteFact>
      </div>
    </section>
  );
}

/** With one website chosen: things that belong to the whole organization, kept apart and folded away. */
function OrganizationWide({ r, orgId }: { r: Report; orgId: string }) {
  const issues = r.compliance?.organizationIssues ?? [];
  const b = r.breaches, rk = r.risks;
  return (
    <details className="group rounded-xl border border-rule bg-surface">
      <summary className="cursor-pointer list-none p-4 md:p-5">
        <span className="font-semibold">For the whole organization</span>
        <span className="ml-2 text-sm text-muted">Privacy requests, breaches, risks and records aren't tied to one website.</span>
        <span className="no-print float-right text-sm font-semibold text-notary group-open:hidden">Show</span>
        <span className="no-print float-right hidden text-sm font-semibold text-notary group-open:inline">Hide</span>
      </summary>
      <div className="flex flex-col gap-6 border-t border-rule p-4 md:p-5">
        {r.requests && <RequestSection r={r} orgId={orgId} />}
        {(b || rk) && (
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {b && <Fact label="Open data breaches" value={b.open} tone={b.overdue ? "danger" : b.open ? "caution" : undefined}>{b.overdue ? `${b.overdue} past a deadline` : `${b.opened} reported this period`}</Fact>}
            {rk && <>
              <Fact label="High risks open" value={rk.high} tone={rk.high ? "danger" : undefined}>Score 15 or more</Fact>
              <Fact label="Medium risks open" value={rk.medium} tone={rk.medium ? "caution" : undefined}>Score 8 to 14</Fact>
              <Fact label="Risk actions late" value={rk.overdue} tone={rk.overdue ? "danger" : undefined}>{rk.low} low risks open</Fact>
            </>}
          </dl>
        )}
        {issues.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Organization checks to fix</h3>
            <ul className="divide-y divide-rule">
              {issues.map((i) => (
                <li key={i.code} className="flex items-start gap-3 py-2.5 text-sm">
                  <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${i.status === "FAIL" ? "bg-danger/10 text-danger" : "bg-caution/15 text-caution"}`}>
                    {i.status === "FAIL" ? "Failing" : "Review"}
                  </span>
                  <span className="min-w-0 flex-1"><span className="font-semibold">{i.title}.</span> <span className="text-muted">{i.summary}</span></span>
                  <Link to={`/o/${orgId}/${i.fix}`} className="no-print shrink-0 text-xs font-semibold text-notary underline">Fix</Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

const Nothing = () => <p className="py-6 text-center text-sm text-muted">No data in this period yet.</p>;

// ------------------------------------------------------------------------------------------------- CSV
function downloadCsv(r: Report, orgName: string) {
  const rows: (string | number | null)[][] = [["Section", "Item", "Period", "Value"]];
  const add = (s: string, i: string, v: number | string | null, p = "Whole period") => rows.push([s, i, p, v]);
  add("Report", "Organization", orgName);
  add("Report", "From", r.range.from.slice(0, 10)); add("Report", "To", r.range.to.slice(0, 10));
  add("Report", "Website", r.websiteId ? r.websites.find((w) => w.id === r.websiteId)?.name ?? r.websiteId : "All websites");
  if (r.banner) {
    const c = r.banner.current;
    add("Banner", "Shown", c.views); add("Banner", "Accepted all", c.accept); add("Banner", "Rejected all", c.reject); add("Banner", "Chose some", c.custom + c.other);
    add("Banner", "No choice", c.ignored); add("Banner", "Accept rate %", c.acceptRate); add("Banner", "Reject rate %", c.rejectRate); add("Banner", "Shown (previous period)", r.banner.previous.views);
    add("Banner", "Accept rate % (previous period)", r.banner.previous.acceptRate);
    for (const s of r.banner.series) { add("Banner over time", "Shown", s.views, s.b); add("Banner over time", "Accepted all", s.accept, s.b); add("Banner over time", "Rejected all", s.reject, s.b); add("Banner over time", "Chose some", s.custom, s.b); }
    for (const x of r.banner.byRegion) { add("Banner by location", `${word(REGION, x.key)}: shown`, x.views); add("Banner by location", `${word(REGION, x.key)}: accept rate %`, x.acceptRate); }
    for (const x of r.banner.byWebsite) { add("Banner by website", `${x.name}: shown`, x.views); add("Banner by website", `${x.name}: accept rate %`, x.acceptRate); }
  }
  if (r.consent) {
    const c = r.consent.current;
    add("Consent", "Choices recorded", c.total); add("Consent", "People", c.people); add("Consent", "Agreed", c.grants); add("Consent", "Said no", c.denies); add("Consent", "Withdrew", c.withdrawals);
    add("Consent", "Choices recorded (previous period)", r.consent.previous.total);
    for (const p of r.consent.byPurpose) { add("Consent by purpose", `${p.name}: agreed`, p.grants); add("Consent by purpose", `${p.name}: said no`, p.denies); add("Consent by purpose", `${p.name}: withdrew`, p.withdrawals); add("Consent by purpose", `${p.name}: agreed %`, p.optInRate); }
    for (const s of r.consent.series) { add("Consent over time", "Agreed", s.grants, s.b); add("Consent over time", "Said no", s.denies, s.b); add("Consent over time", "Withdrew", s.withdrawals, s.b); }
  }
  if (r.cookies) {
    add("Cookies", "In use", r.cookies.total); for (const x of r.cookies.byCategory) add("Cookies", word(CATEGORY, x.key), x.n);
    add("Cookies", "Tracking before consent", r.cookies.beforeConsent); add("Cookies", "New this period", r.cookies.newInPeriod);
    add("Cookies", "Scans completed", r.cookies.scans.completed); add("Cookies", "Scans failed", r.cookies.scans.failed);
  }
  if (r.requests) {
    const q = r.requests;
    add("Privacy requests", "Received", q.received); add("Privacy requests", "Received (previous period)", q.previousReceived); add("Privacy requests", "Finished", q.completed);
    add("Privacy requests", "Finished on time %", q.onTimeRate); add("Privacy requests", "Typical days to finish", q.medianDays); add("Privacy requests", "Open now", q.open); add("Privacy requests", "Late now", q.overdue);
    for (const t of q.byType) add("Privacy requests by type", word(REQUEST, t.key), t.n);
    for (const s of q.series) { add("Privacy requests over time", "Received", s.received, s.b); add("Privacy requests over time", "Finished", s.completed, s.b); }
  }
  if (r.compliance && !r.compliance.unavailable) {
    add("Compliance", "Score", r.compliance.score); add("Compliance", "Checks passing", r.compliance.counts.pass); add("Compliance", "Checks to review", r.compliance.counts.warn); add("Compliance", "Checks failing", r.compliance.counts.fail);
    for (const i of r.compliance.issues) add("Compliance issues", i.title, i.status === "FAIL" ? "Failing" : "Review");
    for (const h of r.compliance.history) add("Compliance score over time", "Score", h.score, h.day);
  }
  if (r.breaches) { add("Data breaches", "Open", r.breaches.open); add("Data breaches", "Reported this period", r.breaches.opened); add("Data breaches", "Past a deadline", r.breaches.overdue); }
  if (r.risks) { add("Risks", "High open", r.risks.high); add("Risks", "Medium open", r.risks.medium); add("Risks", "Low open", r.risks.low); add("Risks", "Actions late", r.risks.overdue); }

  const cell = (v: string | number | null) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formulas
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = "﻿" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `antimora-report-${r.range.from.slice(0, 10)}-to-${r.range.to.slice(0, 10)}.csv` });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
