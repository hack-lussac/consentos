import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";

type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
type Source = "WEBSITE" | "ACCOUNT" | "SECURITY_TOOL" | "LEAK";
type Alert = {
  id: string; source: Source; kind: string; severity: Severity; title: string; summary: string; details: Record<string, unknown>;
  status: "OPEN" | "DISMISSED" | "ESCALATED"; incidentId: string | null; incidentReference: string | null; occurrences: number;
  firstSeen: string; lastSeen: string; reviewedAt: string | null; reviewerName: string | null; reviewNote: string | null;
};
type Page = { id: string; url: string; label: string; sensitive: boolean; automatic: boolean; paused: boolean; lastCheckedAt: string | null; lastStatus: string | null; lastError: string | null; baselineAt: string | null; known: number };
type ToolSource = { id: string; name: string; tokenPrefix: string; receivedCount: number; lastReceivedAt: string | null; createdAt: string };
type Settings = {
  websiteWatch: boolean; websiteIntervalHours: 1 | 3 | 6 | 12 | 24; accountWatch: boolean; exportThreshold: number; deleteThreshold: number;
  leakWatch: boolean; leakDomains: string[]; siteDomains: string[]; leakEmails: string[]; hibpKeySet: boolean;
  leakStatus: { checkedAt?: string; sites?: Record<string, string>; domainSearch?: Record<string, string>; emails?: string };
  emailAlerts: "ALL" | "HIGH" | "NONE"; nextWebsiteAt: string | null; nextLeakAt: string | null; accountCheckedAt: string | null;
  pages: Page[]; sources: ToolSource[]; alertUrl: string;
};
type Summary = { open: number; urgent: number; bySeverity: Partial<Record<Severity, number>> };

const SOURCE_LABEL: Record<Source, string> = { WEBSITE: "Website watch", ACCOUNT: "Account activity", SECURITY_TOOL: "Security tool", LEAK: "Leak check" };
const SEVERITY_LABEL: Record<Severity, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const tone = (s: Severity) => (s === "CRITICAL" || s === "HIGH" ? "danger" : s === "MEDIUM" ? "caution" : "neutral") as "danger" | "caution" | "neutral";
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "not yet");
const fullAlertUrl = (u: string) => (u.startsWith("/") ? `${window.location.origin}${u}` : u);

/** Shown on the Breaches page when alerts are waiting for review. */
export function BreachAlertsBanner({ orgId }: { orgId: string }) {
  const s = useQuery({ queryKey: ["breach-watch-summary", orgId], queryFn: () => api.get<Summary>(`/organizations/${orgId}/breach-watch/summary`), refetchInterval: 60_000, retry: false });
  if (!s.data?.open) return null;
  return (
    <Notice tone={s.data.urgent ? "error" : "warning"}>
      {s.data.open === 1 ? "1 breach alert is" : `${s.data.open} breach alerts are`} waiting for review
      {s.data.urgent ? ` (${s.data.urgent} high or critical)` : ""}.{" "}
      <Link className="font-semibold underline" to={`/o/${orgId}/breach-alerts`}>Review alerts</Link>
    </Notice>
  );
}

export function BreachAlertsPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const [tab, setTab] = useState<"alerts" | "settings">(() => (window.location.hash === "#settings" ? "settings" : "alerts"));
  useEffect(() => { window.history.replaceState(null, "", tab === "settings" ? "#settings" : window.location.pathname); }, [tab]);
  const summary = useQuery({ queryKey: ["breach-watch-summary", orgId], queryFn: () => api.get<Summary>(`/organizations/${orgId}/breach-watch/summary`), refetchInterval: 60_000 });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Breach alerts">
        ANTIMORA watches for warning signs of a personal data breach: changes to your websites, unusual activity in this account,
        alerts from your own security tools, and your domains or staff addresses in known leaks. You review each alert; opening it as a
        breach starts the legal deadlines.
      </PageHeader>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className={`rounded-xl border p-4 ${summary.data?.urgent ? "border-danger/40 bg-danger/[0.05]" : "border-rule bg-surface"}`}>
          <p className="text-sm text-muted">High or critical, waiting</p>
          <p className={`mt-1 text-3xl font-bold tabular-nums ${summary.data?.urgent ? "text-danger" : ""}`}>{summary.data?.urgent ?? "…"}</p>
        </div>
        <div className="rounded-xl border border-rule bg-surface p-4">
          <p className="text-sm text-muted">All alerts waiting</p>
          <p className="mt-1 text-3xl font-bold tabular-nums">{summary.data?.open ?? "…"}</p>
        </div>
        <div className="rounded-xl border border-rule bg-surface p-4">
          <p className="text-sm text-muted">Where breaches are handled</p>
          <Link className="mt-1 block text-lg font-bold text-notary underline" to={`/o/${orgId}/breaches`}>Data breaches</Link>
        </div>
      </div>

      <div role="tablist" aria-label="Breach alerts" className="flex gap-1 border-b border-rule">
        {(["alerts", "settings"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === t ? "border-notary text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {t === "alerts" ? "Alerts" : "What is watched"}
          </button>
        ))}
      </div>

      {tab === "alerts" ? <AlertList orgId={orgId} manage={manage} /> : <WatchSettings orgId={orgId} manage={manage} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ alerts

function AlertList({ orgId, manage }: { orgId: string; manage: boolean }) {
  const [status, setStatus] = useState<"open" | "closed" | "all">("open");
  const [source, setSource] = useState<Source | "">("");
  const list = useQuery({
    queryKey: ["breach-alerts", orgId, status, source],
    queryFn: () => api.get<{ data: Alert[] }>(`/organizations/${orgId}/breach-watch/alerts?status=${status}${source ? `&source=${source}` : ""}`).then((r) => r.data),
    refetchInterval: 60_000,
  });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Show" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="open">Waiting for review</option>
          <option value="closed">Reviewed</option>
          <option value="all">All</option>
        </SelectField>
        <SelectField label="Found by" value={source} onChange={(e) => setSource(e.target.value as Source | "")}>
          <option value="">Everything</option>
          {(Object.keys(SOURCE_LABEL) as Source[]).map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
        </SelectField>
      </div>
      {list.isError && <Notice tone="error">{errorText(list.error)}</Notice>}
      {list.data && !list.data.length && (
        <Empty title={status === "open" ? "Nothing waiting for review" : "No alerts here"}>
          {status === "open" ? "When ANTIMORA spots a warning sign, it shows up here and people who manage breaches get an email." : "Try another filter."}
        </Empty>
      )}
      {list.data?.map((a) => <AlertCard key={a.id} orgId={orgId} alert={a} manage={manage} />)}
    </div>
  );
}

function AlertCard({ orgId, alert: a, manage }: { orgId: string; alert: Alert; manage: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"none" | "escalate" | "dismiss">("none");
  const [note, setNote] = useState("");
  const [target, setTarget] = useState("");
  const [err, setErr] = useState("");
  const [more, setMore] = useState(false);
  const open = useQuery({
    queryKey: ["breaches", orgId, "open"], enabled: mode === "escalate",
    queryFn: () => api.get<{ data: { id: string; reference: string; title: string }[] }>(`/organizations/${orgId}/breaches?scope=open`).then((r) => r.data),
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["breach-alerts", orgId] });
    await qc.invalidateQueries({ queryKey: ["breach-watch-summary", orgId] });
  };
  const escalate = useMutation({
    mutationFn: () => api.post<{ incidentId: string; reference: string }>(`/organizations/${orgId}/breach-watch/alerts/${a.id}/escalate`, { breachId: target || null, note: note.trim() || undefined }),
    onSuccess: async (r) => { await refresh(); await qc.invalidateQueries({ queryKey: ["breaches", orgId] }); navigate(`/o/${orgId}/breaches/${r.incidentId}`); },
    onError: (e) => setErr(errorText(e)),
  });
  const dismiss = useMutation({
    mutationFn: () => api.post(`/organizations/${orgId}/breach-watch/alerts/${a.id}/dismiss`, { note: note.trim() }),
    onSuccess: refresh,
    onError: (e) => setErr(errorText(e)),
  });
  const d = a.details;
  const facts: [string, string][] = [
    ["Page", typeof d.page === "string" ? d.page : ""], ["Domain", typeof d.host === "string" ? d.host : typeof d.domain === "string" ? d.domain : ""],
    ["Imitates", typeof d.imitates === "string" ? d.imitates : ""], ["Sent by", typeof d.sourceName === "string" ? d.sourceName : ""],
    ["Breach", typeof d.breach === "string" ? d.breach : ""], ["Data exposed", Array.isArray(d.dataClasses) ? (d.dataClasses as string[]).join(", ") : ""],
  ].filter((f): f is [string, string] => !!f[1]);
  const code = typeof d.excerpt === "string" ? d.excerpt : typeof d.raw === "string" ? d.raw : "";

  return (
    <article className={`flex flex-col gap-3 rounded-xl border bg-surface p-5 ${a.status === "OPEN" && (a.severity === "CRITICAL" || a.severity === "HIGH") ? "border-danger/40" : "border-rule"}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge tone={tone(a.severity)}>{SEVERITY_LABEL[a.severity]}</Badge>
        <span className="font-semibold text-muted">{SOURCE_LABEL[a.source]}</span>
        <span className="text-muted">first seen {when(a.firstSeen)}{a.occurrences > 1 ? `, seen ${a.occurrences} times` : ""}</span>
      </div>
      <h3 className="text-base font-semibold">{a.title}</h3>
      <p className="max-w-prose text-sm">{a.summary}</p>
      {(facts.length > 0 || code) && (
        <div>
          <button className="text-sm font-semibold text-notary underline" onClick={() => setMore(!more)} aria-expanded={more}>{more ? "Hide details" : "Show details"}</button>
          {more && (
            <div className="mt-2 flex flex-col gap-2">
              {facts.length > 0 && (
                <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
                  {facts.map(([k, v]) => [<dt key={`${k}t`} className="text-muted">{k}</dt>, <dd key={`${k}d`} className="break-all">{v}</dd>])}
                </dl>
              )}
              {code && <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-rule bg-paper p-3 text-xs">{code}</pre>}
            </div>
          )}
        </div>
      )}

      {a.status !== "OPEN" ? (
        <p className="text-sm text-muted">
          {a.status === "ESCALATED" ? "Opened as breach " : "Dismissed "}
          {a.status === "ESCALATED" && a.incidentId && <Link className="font-semibold text-notary underline" to={`/o/${orgId}/breaches/${a.incidentId}`}>{a.incidentReference ?? "breach"}</Link>}
          {a.reviewerName ? ` by ${a.reviewerName}` : ""} on {when(a.reviewedAt)}{a.reviewNote ? `: “${a.reviewNote}”` : ""}
        </p>
      ) : manage && (
        mode === "none" ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => { setMode("escalate"); setErr(""); }}>Open as breach</Button>
            <Button variant="secondary" onClick={() => { setMode("dismiss"); setErr(""); }}>Dismiss</Button>
          </div>
        ) : (
          <form className="flex flex-col gap-3 rounded-lg border border-rule bg-paper/60 p-4"
            onSubmit={(e: FormEvent) => { e.preventDefault(); setErr(""); if (mode === "escalate") escalate.mutate(); else dismiss.mutate(); }}>
            {mode === "escalate" ? (
              <>
                <p className="text-sm">
                  Opening a breach records that you are now aware of it: the 72-hour Data Protection Board deadline (and CERT-In’s 6 hours, if
                  you switch it on in the breach) start now.
                </p>
                <SelectField label="Add to" value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">A new breach</option>
                  {open.data?.map((b) => <option key={b.id} value={b.id}>{b.reference}: {b.title}</option>)}
                </SelectField>
                <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} hint="For example, what you checked and who confirmed it." />
              </>
            ) : (
              <TextField label="Why is this not a breach?" required minLength={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000}
                hint="Kept as a record of the review. For example: “Our team added this chat widget on 8 Dec.”" />
            )}
            {err && <Notice tone="error">{err}</Notice>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant={mode === "escalate" ? "primary" : "secondary"} disabled={escalate.isPending || dismiss.isPending}>
                {mode === "escalate" ? (target ? "Add to breach" : "Open breach") : "Dismiss alert"}
              </Button>
              <Button type="button" variant="quiet" onClick={() => { setMode("none"); setNote(""); setErr(""); }}>Cancel</Button>
            </div>
          </form>
        )
      )}
    </article>
  );
}

// ------------------------------------------------------------------------------------------------ settings

function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm font-semibold">
      <input type="checkbox" className="h-4 w-4" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function WatchSettings({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/breach-watch`;
  const q = useQuery({ queryKey: ["breach-watch-settings", orgId], queryFn: () => api.get<Settings>(`${base}/settings`) });
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [page, setPage] = useState({ url: "", label: "", sensitive: true });
  const [sourceName, setSourceName] = useState("");
  const [token, setToken] = useState<{ name: string; token: string; url: string } | null>(null);
  const [domains, setDomains] = useState<string | null>(null);
  const [emails, setEmails] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [nums, setNums] = useState<{ exportThreshold: string; deleteThreshold: string } | null>(null);

  const done = (text: string) => (r?: unknown) => {
    if (r && typeof r === "object" && "pages" in r) qc.setQueryData(["breach-watch-settings", orgId], r as Settings); else void qc.invalidateQueries({ queryKey: ["breach-watch-settings", orgId] });
    setFlash({ tone: "success", text });
  };
  const fail = (e: unknown) => setFlash({ tone: "error", text: errorText(e) });
  const save = useMutation({ mutationFn: (b: Partial<Settings>) => api.request<Settings>("PUT", `${base}/settings`, b), onSuccess: done("Saved."), onError: fail });
  const saveKey = useMutation({ mutationFn: (k: string | null) => api.request<Settings>("PUT", `${base}/settings/hibp-key`, { key: k }), onSuccess: (r) => { setKey(""); done(r.hibpKeySet ? "API key saved. Email and domain searches run with the next leak check." : "API key removed.")(r); }, onError: fail });
  const saveEmails = useMutation({ mutationFn: (list: string[]) => api.request<Settings>("PUT", `${base}/settings/leak-emails`, { emails: list }), onSuccess: (r) => { setEmails(null); done("Addresses saved. They are stored encrypted and shown masked.")(r); }, onError: fail });
  const addPage = useMutation({ mutationFn: () => api.post(`${base}/pages`, page), onSuccess: () => { setPage({ url: "", label: "", sensitive: true }); done("Page added. Its first check records what it loads today; changes after that raise alerts.")(); }, onError: fail });
  const pagePatch = useMutation({ mutationFn: (v: { id: string; b: Partial<Page> }) => api.patch(`${base}/pages/${v.id}`, v.b), onSuccess: done("Saved."), onError: fail });
  const pageDel = useMutation({ mutationFn: (id: string) => api.del(`${base}/pages/${id}`), onSuccess: done("Page removed."), onError: fail });
  const addSource = useMutation({
    mutationFn: () => api.post<{ name: string; token: string; url: string }>(`${base}/sources`, { name: sourceName.trim() }),
    onSuccess: (r) => { setToken(r); setSourceName(""); done(`Address made for ${r.name}. Copy the token now: it isn't shown again.`)(); }, onError: fail,
  });
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`${base}/sources/${id}`), onSuccess: done("Token revoked. That tool can no longer send alerts."), onError: fail });
  const run = useMutation({
    mutationFn: (what: "website" | "account" | "leak") => api.post<{ pages: number; pageErrors: number; alerts: number }>(`${base}/run`, { what }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["breach-watch-settings", orgId] });
      await qc.invalidateQueries({ queryKey: ["breach-alerts", orgId] });
      await qc.invalidateQueries({ queryKey: ["breach-watch-summary", orgId] });
      setFlash({ tone: "success", text: `Checked${r.pages ? ` ${r.pages} page${r.pages === 1 ? "" : "s"}` : ""}. ${r.alerts ? `${r.alerts} new alert${r.alerts === 1 ? "" : "s"}.` : "No new alerts."}${r.pageErrors ? ` ${r.pageErrors} page${r.pageErrors === 1 ? "" : "s"} couldn’t be reached.` : ""}` });
    },
    onError: fail,
  });

  if (q.isError) return <Notice tone="error">{errorText(q.error)}</Notice>;
  const s = q.data;
  if (!s) return <p className="text-sm text-muted">Loading…</p>;
  const busy = run.isPending;
  const curl = token ? `curl -X POST ${fullAlertUrl(token.url)} \\\n  -H "Authorization: Bearer ${token.token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"title":"Test alert","severity":"low","description":"Checking the connection"}'` : "";

  return (
    <div className="flex flex-col gap-6">
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}

      <Section title="Your websites"
        description="Reads each page like a visitor's browser receives it and remembers which outside services it loads scripts from, sends forms to and embeds. A new one raises an alert, and look-alike domains, scripts from bare IP addresses and card-skimming code are flagged at once."
        actions={manage ? <Button variant="secondary" disabled={busy || !s.websiteWatch} onClick={() => run.mutate("website")}>{busy && run.variables === "website" ? "Checking…" : "Check now"}</Button> : undefined}>
        <div className="flex flex-wrap items-end gap-4">
          <Toggle label="Watch websites" checked={s.websiteWatch} disabled={!manage} onChange={(v) => save.mutate({ websiteWatch: v })} />
          <SelectField label="How often" value={s.websiteIntervalHours} disabled={!manage || !s.websiteWatch}
            onChange={(e) => save.mutate({ websiteIntervalHours: Number(e.target.value) as Settings["websiteIntervalHours"] })}>
            {[1, 3, 6, 12, 24].map((h) => <option key={h} value={h}>Every {h === 1 ? "hour" : `${h} hours`}</option>)}
          </SelectField>
          <p className="text-sm text-muted">Next check: {s.websiteWatch ? when(s.nextWebsiteAt) : "off"}</p>
        </div>
        {s.pages.length === 0 ? (
          <p className="text-sm text-muted">No pages yet. Your websites’ home pages are added by themselves; add checkout, payment, login and sign-up pages below.</p>
        ) : (
          <ul className="divide-y divide-rule rounded-lg border border-rule">
            {s.pages.map((p) => (
              <li key={p.id} className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm ${p.paused ? "opacity-60" : ""}`}>
                <div className="min-w-0">
                  <p className="break-all font-semibold">{p.label || p.url}</p>
                  <p className="break-all text-muted">{p.label ? `${p.url} · ` : ""}{p.automatic ? "added from your websites" : "added by you"}</p>
                  <p className="text-muted">
                    {p.paused ? "Paused" : p.lastStatus === "error" ? <span className="text-danger">Couldn’t read it last time: {p.lastError}</span>
                      : p.baselineAt ? `Checked ${when(p.lastCheckedAt)}. Knows ${p.known} outside service${p.known === 1 ? "" : "s"}.` : "Waiting for its first check."}
                  </p>
                </div>
                {manage && (
                  <div className="flex flex-wrap items-center gap-3">
                    <Toggle label="Collects card details or passwords" checked={p.sensitive} onChange={(v) => pagePatch.mutate({ id: p.id, b: { sensitive: v } })} />
                    {p.paused
                      ? <Button variant="quiet" onClick={() => pagePatch.mutate({ id: p.id, b: { paused: false } })}>Resume</Button>
                      : <Button variant="quiet" onClick={() => pageDel.mutate(p.id)}>{p.automatic ? "Pause" : "Remove"}</Button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {manage && (
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); addPage.mutate(); }}>
            <TextField className="min-w-[16rem] flex-1" label="Page to watch" placeholder="https://example.in/checkout" required value={page.url} onChange={(e) => setPage({ ...page, url: e.target.value })} />
            <TextField label="Name (optional)" placeholder="Checkout" value={page.label} maxLength={120} onChange={(e) => setPage({ ...page, label: e.target.value })} />
            <Toggle label="Collects card details or passwords" checked={page.sensitive} onChange={(v) => setPage({ ...page, sensitive: v })} />
            <Button type="submit" disabled={addPage.isPending}>Add page</Button>
          </form>
        )}
        <p className="text-xs text-muted">Pages behind a sign-in can’t be read. Scripts that other scripts load later aren’t seen; the Site audit under Cookies shows those.</p>
      </Section>

      <Section title="Activity in this account"
        description="Watches your team’s ANTIMORA accounts: sign-in tokens used twice (a sign of a stolen session), accounts locked by wrong passwords, two-step sign-in turned off, and one person exporting or deleting much more than usual within an hour."
        actions={manage ? <Button variant="secondary" disabled={busy || !s.accountWatch} onClick={() => run.mutate("account")}>{busy && run.variables === "account" ? "Checking…" : "Check now"}</Button> : undefined}>
        <div className="flex flex-wrap items-end gap-4">
          <Toggle label="Watch account activity" checked={s.accountWatch} disabled={!manage} onChange={(v) => save.mutate({ accountWatch: v })} />
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
            e.preventDefault();
            if (nums) save.mutate({ exportThreshold: Number(nums.exportThreshold), deleteThreshold: Number(nums.deleteThreshold) }, { onSuccess: () => setNums(null) });
          }}>
            <TextField label="Exports in an hour before an alert" type="number" min={5} max={1000} disabled={!manage} className="w-56"
              value={nums?.exportThreshold ?? String(s.exportThreshold)} onChange={(e) => setNums({ exportThreshold: e.target.value, deleteThreshold: nums?.deleteThreshold ?? String(s.deleteThreshold) })} />
            <TextField label="Deletions in an hour before an alert" type="number" min={5} max={1000} disabled={!manage} className="w-56"
              value={nums?.deleteThreshold ?? String(s.deleteThreshold)} onChange={(e) => setNums({ deleteThreshold: e.target.value, exportThreshold: nums?.exportThreshold ?? String(s.exportThreshold) })} />
            {manage && nums && <Button type="submit" variant="secondary">Save limits</Button>}
          </form>
        </div>
        <p className="text-sm text-muted">Last checked: {when(s.accountCheckedAt)}. Runs every few minutes.</p>
      </Section>

      <Section title="Your security tools"
        description="Give a tool its own address and token, and its alerts appear here for review. Works with Grafana and Prometheus Alertmanager, Wazuh, AWS EventBridge (GuardDuty, Security Hub) and anything that can post JSON with a title and severity.">
        <p className="text-sm">Address: <code className="break-all rounded bg-paper px-1.5 py-0.5">{fullAlertUrl(s.alertUrl)}</code></p>
        {token && (
          <div className="flex flex-col gap-2 rounded-lg border border-caution/40 bg-caution/[0.06] p-4 text-sm">
            <p className="font-semibold">Token for {token.name} (shown once)</p>
            <code className="break-all rounded bg-surface px-2 py-1">{token.token}</code>
            <p>Send it as the header <code>Authorization: Bearer …</code>. To try it:</p>
            <pre className="overflow-auto whitespace-pre-wrap break-all rounded-lg border border-rule bg-surface p-3 text-xs">{curl}</pre>
            <div><Button variant="quiet" onClick={() => setToken(null)}>I’ve copied it</Button></div>
          </div>
        )}
        {s.sources.length > 0 && (
          <ul className="divide-y divide-rule rounded-lg border border-rule">
            {s.sources.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <p className="font-semibold">{t.name}</p>
                  <p className="text-muted">Token {t.tokenPrefix}… · {t.receivedCount} alert{t.receivedCount === 1 ? "" : "s"} received{t.lastReceivedAt ? `, last ${when(t.lastReceivedAt)}` : ""}</p>
                </div>
                {manage && <Button variant="danger" onClick={() => { if (window.confirm(`Revoke the token for ${t.name}? It stops working at once.`)) revoke.mutate(t.id); }}>Revoke</Button>}
              </li>
            ))}
          </ul>
        )}
        {manage && (
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); addSource.mutate(); }}>
            <TextField label="Tool name" placeholder="Wazuh, Grafana, AWS…" required minLength={2} maxLength={80} value={sourceName} onChange={(e) => setSourceName(e.target.value)} />
            <Button type="submit" disabled={addSource.isPending}>Make an address</Button>
          </form>
        )}
      </Section>

      <Section title="Known leaks"
        description="Once a day, checks Have I Been Pwned for your website domains in published breaches. With an API key it also finds your staff’s addresses in leaks of other services, so reused passwords can be changed before someone tries them here."
        actions={manage ? <Button variant="secondary" disabled={busy || !s.leakWatch} onClick={() => run.mutate("leak")}>{busy && run.variables === "leak" ? "Checking…" : "Check now"}</Button> : undefined}>
        <Toggle label="Check for leaks" checked={s.leakWatch} disabled={!manage} onChange={(v) => save.mutate({ leakWatch: v })} />
        <div className="flex flex-col gap-1 text-sm">
          <p><span className="text-muted">Your website domains:</span> {s.siteDomains.join(", ") || "none yet (add a website first)"}</p>
          {s.leakStatus.checkedAt && (
            <p className="text-muted">
              Last checked {when(s.leakStatus.checkedAt)}.{" "}
              {Object.entries(s.leakStatus.sites ?? {}).filter(([, v]) => v !== "ok").map(([d, v]) => `${d}: ${v}. `)}
              {Object.entries(s.leakStatus.domainSearch ?? {}).filter(([, v]) => v !== "ok").map(([d, v]) => `${d} address search: ${v}. `)}
              {s.leakStatus.emails && s.leakStatus.emails !== "ok" ? `Email check: ${s.leakStatus.emails}.` : ""}
            </p>
          )}
        </div>
        {manage && (
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (domains !== null) save.mutate({ leakDomains: domains.split(/[\s,]+/).filter(Boolean) }, { onSuccess: () => setDomains(null) }); }}>
            <TextField className="min-w-[16rem] flex-1" label="Other domains to check (optional)" placeholder="mail-domain.in, old-brand.com"
              value={domains ?? s.leakDomains.join(", ")} onChange={(e) => setDomains(e.target.value)} />
            {domains !== null && <Button type="submit" variant="secondary">Save domains</Button>}
          </form>
        )}
        <div className="flex flex-col gap-3 rounded-lg border border-rule bg-paper/60 p-4">
          <p className="text-sm">
            <span className="font-semibold">Have I Been Pwned API key: </span>{s.hibpKeySet ? "saved (stored encrypted)" : "not set"}.{" "}
            <a className="text-notary underline" href="https://haveibeenpwned.com/API/Key" target="_blank" rel="noreferrer">Get a key</a> (paid, from about US$4 a month).
            Searching every address at your domain also needs the domain verified on their site.
          </p>
          {manage && (
            <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); saveKey.mutate(key.trim()); }}>
              <TextField label={s.hibpKeySet ? "Replace the key" : "API key"} autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="32 letters and numbers" />
              <Button type="submit" variant="secondary" disabled={!key.trim() || saveKey.isPending}>Save key</Button>
              {s.hibpKeySet && <Button type="button" variant="quiet" onClick={() => saveKey.mutate(null)}>Remove key</Button>}
            </form>
          )}
          <div className="flex flex-col gap-1.5 text-sm">
            <label htmlFor="bw-emails" className="font-semibold">Staff addresses to check (up to 25)</label>
            {emails === null ? (
              <p className="text-muted">
                {s.leakEmails.length ? s.leakEmails.join(", ") : "None."}{" "}
                {manage && <button className="font-semibold text-notary underline" onClick={() => setEmails("")}>{s.leakEmails.length ? "Replace the list" : "Add addresses"}</button>}
              </p>
            ) : (
              <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); saveEmails.mutate(emails.split(/[\s,;]+/).filter(Boolean)); }}>
                <textarea id="bw-emails" rows={3} className="rounded-lg border border-rule bg-surface px-3 py-2 text-sm" value={emails} onChange={(e) => setEmails(e.target.value)}
                  placeholder="admin@example.in, ceo@example.in" />
                <span className="text-muted">Start with people who can sign in to your systems: admins, founders, finance. The saved list replaces the old one.</span>
                <div className="flex gap-2">
                  <Button type="submit" variant="secondary" disabled={saveEmails.isPending}>Save addresses</Button>
                  <Button type="button" variant="quiet" onClick={() => setEmails(null)}>Cancel</Button>
                </div>
              </form>
            )}
          </div>
        </div>
      </Section>

      <Section title="Emails" description="Who: everyone who can manage breaches in this organization. One email per check, listing what’s new.">
        <SelectField label="Send an email for" value={s.emailAlerts} disabled={!manage} onChange={(e) => save.mutate({ emailAlerts: e.target.value as Settings["emailAlerts"] })}>
          <option value="HIGH">High and critical alerts</option>
          <option value="ALL">Every new alert</option>
          <option value="NONE">Nothing (check this page)</option>
        </SelectField>
      </Section>
    </div>
  );
}
