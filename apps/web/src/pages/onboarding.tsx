import { useEffect, useState, type ReactNode } from "react";
import { PlatformGuides } from "../components/PlatformGuides";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Badge, Button, Notice, PageHeader, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { REGION_LABEL, useCan, useMyOrgs, useOrg } from "../lib/hooks";
import { fmtDate } from "../lib/format";
import { useSetupProgress } from "../lib/setup-progress";
import { Loading } from "../components/Loading";

// ------------------------------------------------------------------------------------------------- types
type Org = { id: string; name: string; slug: string; dataRegion: string };
type Role = { key: string; name: string };
type Invite = { id: string; email: string; role: string; expiresAt: string };
type Install = { loaderUrl: string; snippet: string; cookiePolicySnippet: string; settingsLinkSnippet: string };
type InstallState = "INSTALLED" | "NOT_SEEN" | "UNREGISTERED_ORIGIN" | "SNIPPET_NOT_FIRST" | "NOT_SEEN_RECENTLY";
type SiteStatus = { id: string; name: string; lastSeenOrigin: string | null; lateTrackers: number | null; minutesSinceSeen: number | null; state: InstallState; install: Install };
type Website = { id: string; name: string; origins: string[]; status: string };
type SetupResult = { website: { id: string; name: string }; created: boolean; purposesCreated: string[]; scans: { scheduled: boolean; note: string } };
type CheckStatus = "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE";
type Check = { code: string; status: CheckStatus; summary: string };
type State = "done" | "check" | "todo" | "optional" | "unknown";

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "That didn't work. Check your connection and try again.");
const BADGE: Record<State, [string, "notary" | "caution" | "danger" | "neutral"]> = {
  done: ["Done", "notary"], check: ["Needs a look", "caution"], todo: ["To do", "danger"], optional: ["Optional", "neutral"], unknown: ["Checking…", "neutral"],
};
const fromChecks = (...cs: (Check | undefined)[]): State => {
  if (cs.some((c) => !c)) return "unknown";
  if (cs.every((c) => c!.status === "PASS" || c!.status === "NOT_APPLICABLE")) return "done";
  return cs.some((c) => c!.status === "FAIL") ? "todo" : "check";
};
function ago(minutes: number | null) {
  if (minutes === null) return "never";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

// ------------------------------------------------------------------------------------------------- page
/**
 * Customer onboarding: the first-run setup for a new customer, one step at a time, with every step's status read
 * from live data (website added, snippet seen on the site, cookies scanned and sorted, banner, privacy details, team).
 * Without an organization it starts by creating one. "Start here" stays the longer guide to every feature.
 */
export function OnboardingPage() {
  const { orgId = "" } = useParams();
  return orgId ? <Wizard orgId={orgId} /> : <CreateOrganization />;
}

// ------------------------------------------------------------------------------------------------- create organization
function CreateOrganization() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const orgs = useMyOrgs();
  const [form, setForm] = useState({ name: "", slug: "", dataRegion: "in" as "in" | "eu" | "us" });
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState("");
  const slugFrom = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  const create = useMutation({
    mutationFn: () => api.post<Org>("/organizations", form),
    onSuccess: async (org) => { await qc.invalidateQueries({ queryKey: ["orgs"] }); navigate(`/o/${org.id}/onboarding`, { replace: true }); },
    onError: (e) => setError(errorText(e)),
  });
  const existing = orgs.data ?? [];

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title="Customer onboarding">
        Set up ANTIMORA for a company in about 15 minutes: create the organization, add the website, put one line of code on it, and check
        the banner and privacy details. Every step shows whether it is really done.
      </PageHeader>

      {existing.length > 0 && (
        <section className="rounded-xl border border-rule bg-surface p-5">
          <h2 className="font-semibold">Continue an organization you already have</h2>
          <ul className="mt-3 divide-y divide-rule">
            {existing.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-2.5">
                <span><span className="font-medium">{o.name}</span> <span className="text-sm text-muted">· data in {REGION_LABEL[o.dataRegion] ?? o.dataRegion}</span></span>
                <Link to={`/o/${o.id}/onboarding`} className="text-sm font-semibold text-notary underline-offset-2 hover:underline">Continue setup</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-xl border border-rule bg-surface p-5">
        <h2 className="font-semibold">{existing.length ? "Or create a new organization" : "Create your organization"}</h2>
        <p className="mt-1 text-sm text-muted">You become its first administrator. Default roles and the free plan are set up for you.</p>
        <form className="mt-4 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setError(""); create.mutate(); }}>
          <TextField label="Company or brand name" required minLength={2} maxLength={120} value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value, slug: slugTouched ? f.slug : slugFrom(e.target.value) }))} />
          <TextField label="Short name for links" hint="Lowercase letters, numbers and dashes, e.g. acme-retail." required minLength={3} maxLength={48}
            pattern="[a-z0-9][a-z0-9\\-]*[a-z0-9]" value={form.slug}
            onChange={(e) => { setSlugTouched(true); setForm((f) => ({ ...f, slug: slugFrom(e.target.value) })); }} />
          <SelectField label="Where the data is kept" value={form.dataRegion} onChange={(e) => setForm((f) => ({ ...f, dataRegion: e.target.value as "in" | "eu" | "us" }))}>
            <option value="in">India</option>
            <option value="eu">European Union</option>
            <option value="us">United States</option>
          </SelectField>
          {error && <Notice tone="error">{error}</Notice>}
          <div><Button type="submit" disabled={create.isPending}>{create.isPending ? "Creating…" : "Create organization"}</Button></div>
        </form>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------- wizard
function Wizard({ orgId }: { orgId: string }) {
  const can = useCan(orgId);
  const o = `/o/${orgId}`;
  const org = useOrg(orgId);
  const [step, setStep] = useState<number | null>(null);
  const [siteId, setSiteId] = useState("");

  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: Website[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const install = useQuery({
    queryKey: ["install-status", orgId],
    queryFn: () => api.get<{ data: SiteStatus[] }>(`/organizations/${orgId}/websites/install-status`).then((r) => r.data),
    refetchInterval: step === 2 ? 10_000 : false,
  });
  const posture = useQuery({ queryKey: ["posture", orgId], enabled: can("compliance:read"), queryFn: () => api.get<{ checks: Check[] }>(`/organizations/${orgId}/compliance/posture`) });
  const ready = useQuery({ queryKey: ["dpdp-readiness", orgId], enabled: can("compliance:read"), queryFn: () => api.get<{ checks: Check[] }>(`/organizations/${orgId}/dpdp/readiness`) });
  const activeSite = siteId || sites.data?.[0]?.id || "";
  const qcw = useQueryClient();
  const scanOrigin = sites.data?.find((x) => x.id === activeSite)?.origins?.[0];
  const [scanMsg, setScanMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const scanNow = useMutation({
    mutationFn: () => api.post(`/organizations/${orgId}/websites/${activeSite}/cookie-scans`, { origin: scanOrigin }),
    onSuccess: async () => { setScanMsg({ ok: true, text: "Scan finished. The result is below." }); await qcw.invalidateQueries({ queryKey: ["posture", orgId] }); await qcw.invalidateQueries({ queryKey: ["dpdp-readiness", orgId] }); },
    onError: (e) => setScanMsg({ ok: false, text: e instanceof Error ? e.message : "The scan could not run. Check that the website address opens in a browser, then try again." }),
  });
  const banner = useQuery({
    queryKey: ["onboarding-banner", orgId, activeSite], enabled: Boolean(activeSite),
    queryFn: () => api.get<{ version: number | null }>(`/organizations/${orgId}/websites/${activeSite}/banner`).catch(() => ({ version: null })),
  });
  const invitations = useQuery({ queryKey: ["invitations", orgId], enabled: can("member:read"), queryFn: () => api.get<{ data: Invite[] }>(`/organizations/${orgId}/invitations`).then((r) => r.data) });
  const members = useQuery({ queryKey: ["members", orgId], enabled: can("member:read"), queryFn: () => api.get<{ data: unknown[] }>(`/organizations/${orgId}/members`).then((r) => r.data) });

  const p = (c: string) => posture.data?.checks.find((x) => x.code === c);
  const r = (c: string) => ready.data?.checks.find((x) => x.code === c);
  const hasSite = (sites.data?.length ?? 0) > 0;
  const installed = install.data?.some((s) => s.state === "INSTALLED") ?? false;

  const required0: { key: string; title: string; state: State; optional?: boolean }[] = [
    { key: "org", title: "Organization", state: org.data ? "done" : "unknown" },
    { key: "site", title: "Add the website", state: sites.isLoading ? "unknown" : hasSite ? "done" : "todo" },
    { key: "install", title: "Put the code on the site", state: install.isLoading ? "unknown" : installed ? "done" : "todo" },
    { key: "cookies", title: "Check the cookies", state: !hasSite ? "todo" : !can("compliance:read") ? "unknown" : posture.isLoading ? "unknown" : fromChecks(p("COOKIE_MONITORING"), p("COOKIE_CLASSIFIED")) },
    { key: "privacy", title: "Privacy details", state: !can("compliance:read") ? "unknown" : ready.isLoading ? "unknown" : fromChecks(r("CONTACT"), r("NOTICE")) },
    { key: "banner", title: "Banner look", optional: true, state: (banner.data?.version ?? 0) > 0 ? "done" : "optional" },
    { key: "team", title: "Invite the team", optional: true, state: (members.data?.length ?? 0) > 1 || (invitations.data?.length ?? 0) > 0 ? "done" : "optional" },
  ];
  const progress = useSetupProgress(orgId);
  const required = required0.filter((s) => !s.optional);
  const doneCount = required.filter((s) => s.state === "done").length;
  const allDone = doneCount === required.length;
  const steps = [...required0, { key: "live", title: "Go live", state: (allDone ? "done" : "todo") as State }];
  const live = steps.length - 1;

  // Open at the first step that still needs doing, once the statuses have loaded.
  const loading = sites.isLoading || install.isLoading || (can("compliance:read") && (posture.isLoading || ready.isLoading));
  const firstOpen = steps.findIndex((s) => !s.optional && s.key !== "live" && s.state !== "done");
  useEffect(() => {
    if (step === null && !loading) setStep(firstOpen === -1 ? live : firstOpen);
  }, [loading, step, firstOpen, live]);
  const current = step ?? 0;
  const go = (i: number) => setStep(Math.max(0, Math.min(steps.length - 1, i)));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Customer onboarding">
        {org.data ? `${org.data.name}: ` : ""}the essential setup, one step at a time. Each step checks your live data, so "Done" means done.
        For every feature in order, see <Link className="font-semibold text-notary underline" to={`${o}/start`}>Start here</Link>.
      </PageHeader>

      <section className="rounded-xl border border-rule bg-surface p-4" aria-label="Progress">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-semibold">{progress.loading ? "Checking…" : `Setup: ${progress.done} of ${progress.total} steps done`}</p>
          <p className="text-sm text-muted">This count covers every step on <Link className="underline" to={`${o}/start`}>Start here</Link>. The steps below are the essentials. Banner look and team are optional.</p>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-rule" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
          <div className="h-full rounded-full bg-notary transition-[width]" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[230px_minmax(0,1fr)]">
        <nav aria-label="Onboarding steps" className="min-w-0">
          <ol className="flex gap-1 overflow-x-auto lg:flex-col">
            {steps.map((s, i) => (
              <li key={s.key}>
                <button type="button" onClick={() => go(i)} aria-current={current === i ? "step" : undefined}
                  className={`relative flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm ${current === i ? "bg-notary/10 font-semibold text-notary" : "hover:bg-rule/40"}`}>
                  <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${s.state === "done" ? "bg-notary text-white" : "border border-rule text-muted"}`}>
                    {s.state === "done" ? "✓" : i + 1}
                  </span>
                  <span className="flex-1">{s.title}</span>
                  <span className="sr-only">({BADGE[s.state][0]})</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <section className="min-h-[380px] rounded-xl border border-rule bg-surface p-5 md:p-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">{current + 1}. {steps[current]!.title}</h2>
            <Badge tone={BADGE[steps[current]!.state][1]}>{BADGE[steps[current]!.state][0]}</Badge>
          </div>

          {steps[current]!.key === "org" && <OrgStep orgId={orgId} />}
          {steps[current]!.key === "site" && <SiteStep orgId={orgId} sites={sites.data ?? []} canAdd={can("website:manage")} onAdded={(id) => { setSiteId(id); go(2); }} />}
          {steps[current]!.key === "install" && (
            <InstallStep orgId={orgId} sites={sites.data ?? []} status={install.data ?? []} siteId={activeSite} onSite={setSiteId} canManage={can("website:manage")}
              refresh={() => void install.refetch()} refreshing={install.isFetching} />
          )}
          {steps[current]!.key === "cookies" && (
            <InfoStep checks={[p("COOKIE_MONITORING"), p("COOKIE_CLASSIFIED")]} canRead={can("compliance:read")}
              text="ANTIMORA visits your website on a schedule and lists every cookie and tracker it sets. Most are sorted into groups automatically; anything it doesn't recognise waits for you to choose a group."
              action={can("website:manage") && scanOrigin ? { label: scanNow.isPending ? "Scanning…" : "Scan my website now", run: () => { setScanMsg(null); scanNow.mutate(); }, disabled: scanNow.isPending, message: scanMsg } : undefined}
              links={[{ to: `${o}/cookies`, label: "Open the cookie list" }, { to: `${o}/cookie-audit`, label: "Run a site audit" }]} />
          )}
          {steps[current]!.key === "banner" && (
            <div className="flex max-w-2xl flex-col gap-3 text-sm">
              <p>The banner already works with sensible defaults that follow Indian law. Change the colours, position, wording and languages if you want it to match your brand.</p>
              <p className="text-muted">{(banner.data?.version ?? 0) > 0 ? `Your own design is published (version ${banner.data!.version}).` : "You're using the built-in design. That's fine to go live with."}</p>
              <div><Link to={`${o}/banner`} className="inline-flex rounded-lg bg-notary px-4 py-2 font-semibold text-white">Open the banner designer</Link></div>
            </div>
          )}
          {steps[current]!.key === "privacy" && (
            <InfoStep checks={[r("CONTACT"), r("NOTICE")]} canRead={can("compliance:read")}
              text="Add who answers privacy questions for your company, then publish your privacy notice. The notice is mostly filled in for you; the banner links to it. Indian law (DPDP) requires both before you ask for consent."
              links={[{ to: `${o}/dpdp#profile`, label: "Fill in privacy details" }, { to: `${o}/dpdp/notice`, label: "Publish the privacy notice" }]} />
          )}
          {steps[current]!.key === "team" && <TeamStep orgId={orgId} canInvite={can("member:invite")} canReadRoles={can("role:read")} invitations={invitations.data ?? []} />}
          {steps[current]!.key === "live" && <LiveStep steps={steps} onGo={go} orgPath={o} />}

          <div className="mt-8 flex justify-between border-t border-rule pt-4">
            <Button variant="secondary" onClick={() => go(current - 1)} disabled={current === 0}>Back</Button>
            {current < steps.length - 1 && <Button onClick={() => go(current + 1)}>{steps[current]!.state === "done" || steps[current]!.optional ? "Next" : "Skip for now"}</Button>}
          </div>
        </section>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------- steps
function OrgStep({ orgId }: { orgId: string }) {
  const { data: org } = useOrg(orgId);
  const can = useCan(orgId);
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = useMutation({
    mutationFn: () => api.patch(`/organizations/${orgId}`, { name: name.trim() }),
    onSuccess: async () => { setMsg({ ok: true, text: "Name saved." }); setName(""); await qc.invalidateQueries({ queryKey: ["org", orgId] }); await qc.invalidateQueries({ queryKey: ["orgs"] }); },
    onError: (e) => setMsg({ ok: false, text: errorText(e) }),
  });
  if (!org) return <Loading />;
  return (
    <div className="flex max-w-xl flex-col gap-4 text-sm">
      <p>Your organization is set up and you are its administrator.</p>
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-rule p-4">
        <div><dt className="text-xs text-muted">Name</dt><dd className="font-semibold">{org.name}</dd></div>
        <div><dt className="text-xs text-muted">Data kept in</dt><dd className="font-semibold">{REGION_LABEL[org.dataRegion] ?? org.dataRegion}</dd></div>
      </dl>
      {can("organization:update") && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <TextField label="Change the name" className="min-w-56 flex-1" placeholder={org.name} value={name} onChange={(e) => { setName(e.target.value); setMsg(null); }} />
          <Button type="submit" variant="secondary" disabled={name.trim().length < 2 || save.isPending}>Save name</Button>
        </form>
      )}
      {msg && <p role="status" className={msg.ok ? "text-notary" : "text-danger"}>{msg.text}</p>}
      <p className="text-muted">Legal entity details for your privacy notice (registered name, address, privacy contact) are filled in at step 6.</p>
    </div>
  );
}

function SiteStep({ orgId, sites, canAdd, onAdded }: { orgId: string; sites: Website[]; canAdd: boolean; onAdded: (id: string) => void }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const add = useMutation({
    mutationFn: () => api.post<SetupResult>(`/organizations/${orgId}/websites/quick-setup`, { url: url.trim(), ...(name.trim() ? { name: name.trim() } : {}) }),
    onSuccess: async (res) => {
      setMsg({ ok: true, text: `${res.website.name} ${res.created ? "added" : "was already added"}. ${res.scans.note}` });
      setUrl(""); setName("");
      await Promise.all([qc.invalidateQueries({ queryKey: ["websites", orgId] }), qc.invalidateQueries({ queryKey: ["install-status", orgId] }), qc.invalidateQueries({ queryKey: ["posture", orgId] }), qc.invalidateQueries({ queryKey: ["dpdp-readiness", orgId] })]);
      onAdded(res.website.id);
    },
    onError: (e) => setMsg({ ok: false, text: errorText(e) }),
  });
  return (
    <div className="flex max-w-2xl flex-col gap-4 text-sm">
      <p>Enter the address of the website that needs the consent banner. ANTIMORA registers it, sets up the usual consent purposes and schedules automatic cookie scans.</p>
      {sites.length > 0 && (
        <div className="rounded-lg border border-rule p-4">
          <p className="text-xs font-semibold text-muted">Already added</p>
          <ul className="mt-1.5 flex flex-col gap-1">{sites.map((s) => <li key={s.id}><span className="font-medium">{s.name}</span> <span className="text-muted">{s.origins.join(", ") || "no address yet"}</span></li>)}</ul>
        </div>
      )}
      {canAdd ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); setMsg(null); add.mutate(); }}>
          <TextField label={sites.length ? "Add another website" : "Website address"} type="url" required placeholder="https://www.example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
          <TextField label="Name (optional)" placeholder="Main website" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          <div><Button type="submit" disabled={add.isPending}>{add.isPending ? "Adding…" : "Add website"}</Button></div>
        </form>
      ) : <Notice tone="info">Your role can't add websites. Ask an administrator.</Notice>}
      {msg && <p role="status" className={msg.ok ? "text-notary" : "text-danger"}>{msg.text}</p>}
    </div>
  );
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted">{label}</span>
        <button type="button" className="rounded border border-rule px-2 py-0.5 text-xs hover:bg-rule/40"
          onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => setCopied(false))}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto rounded-lg bg-navy p-3 text-xs text-white/90">{text}</pre>
    </div>
  );
}

function InstallStep({ orgId, sites, status, siteId, onSite, canManage, refresh, refreshing }: {
  orgId: string; sites: Website[]; status: SiteStatus[]; siteId: string; onSite: (id: string) => void; canManage: boolean; refresh: () => void; refreshing: boolean;
}) {
  const qc = useQueryClient();
  const s = status.find((x) => x.id === siteId);
  const site = sites.find((x) => x.id === siteId);
  const addOrigin = useMutation({
    mutationFn: (origin: string) => api.patch(`/organizations/${orgId}/websites/${siteId}`, { origins: [...new Set([...(site?.origins ?? []), origin])] }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["websites", orgId] }); refresh(); },
  });
  if (!sites.length) return <Notice tone="info">Add a website first (step 2).</Notice>;
  const state = (): ReactNode => {
    if (!s) return <Notice tone="info">Checking…</Notice>;
    switch (s.state) {
      case "INSTALLED": return <Notice tone="success">Installed. Last seen {ago(s.minutesSinceSeen)} on {s.lastSeenOrigin}.</Notice>;
      case "SNIPPET_NOT_FIRST": return <Notice tone="warning">The code works, but {s.lateTrackers} tracking script(s) on {s.lastSeenOrigin} load before it, so they can't be held back. Move the code to the very top of &lt;head&gt;.</Notice>;
      case "UNREGISTERED_ORIGIN": return (
        <Notice tone="warning">
          The code is running on {s.lastSeenOrigin}, which isn't one of this website's addresses, so choices there can't be saved.{" "}
          {canManage && s.lastSeenOrigin && <button type="button" className="font-semibold underline" disabled={addOrigin.isPending} onClick={() => addOrigin.mutate(s.lastSeenOrigin!)}>Add this address</button>}
        </Notice>
      );
      case "NOT_SEEN_RECENTLY": return <Notice tone="warning">Last seen {ago(s.minutesSinceSeen)}. Is the code still on the site?</Notice>;
      default: return <Notice tone="info">Waiting for the code. This page checks every 10 seconds; open any page of your site once the code is on it.</Notice>;
    }
  };
  return (
    <div className="flex max-w-3xl flex-col gap-4 text-sm">
      {sites.length > 1 && (
        <SelectField label="Website" value={siteId} onChange={(e) => onSite(e.target.value)}>
          {sites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </SelectField>
      )}
      <p>Copy this line and paste it as the <strong>first line inside &lt;head&gt;</strong> on every page of the site (in WordPress, Shopify or Wix, use the "header code" setting). It shows the banner and holds back analytics and advertising tags until the visitor agrees.</p>
      {s && <CopyBlock label="Paste first in <head>" text={s.install.snippet} />}
      {s && <PlatformGuides install={s.install} />}
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">{state()}</div>
        <Button variant="secondary" onClick={refresh} disabled={refreshing}>{refreshing ? "Checking…" : "Check now"}</Button>
      </div>
      {s && (
        <details className="rounded-lg border border-rule p-3">
          <summary className="cursor-pointer font-semibold">Optional extras</summary>
          <div className="mt-3 flex flex-col gap-3">
            <CopyBlock label="Where your cookie policy page should list the cookies" text={s.install.cookiePolicySnippet} />
            <CopyBlock label="A footer link that reopens cookie settings" text={s.install.settingsLinkSnippet} />
          </div>
        </details>
      )}
    </div>
  );
}

function InfoStep({ checks, canRead, text, links, action }: { checks: (Check | undefined)[]; canRead: boolean; text: string; links: { to: string; label: string }[]; action?: { label: string; run: () => void; disabled: boolean; message: { ok: boolean; text: string } | null } }) {
  return (
    <div className="flex max-w-2xl flex-col gap-4 text-sm">
      <p>{text}</p>
      {canRead ? (
        <ul className="flex flex-col gap-2">
          {checks.map((c, i) => c ? (
            <li key={c.code} className="flex items-start gap-2.5 rounded-lg border border-rule p-3">
              <span aria-hidden="true" className={c.status === "PASS" ? "text-notary" : c.status === "NOT_APPLICABLE" ? "text-muted" : c.status === "FAIL" ? "text-danger" : "text-caution"}>
                {c.status === "PASS" ? "✓" : c.status === "NOT_APPLICABLE" ? "–" : c.status === "FAIL" ? "✕" : "!"}
              </span>
              <span>{c.summary}</span>
            </li>
          ) : <li key={i} className="text-muted">Checking…</li>)}
        </ul>
      ) : <Notice tone="info">Your role can't see the automatic checks for this step; the pages below still work.</Notice>}
      {action && (
        <div className="flex flex-col gap-2">
          <div><Button onClick={action.run} disabled={action.disabled}>{action.label}</Button></div>
          {action.message && <Notice tone={action.message.ok ? "success" : "error"}>{action.message.text}</Notice>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {links.map((l, i) => <Link key={l.to} to={l.to} className={i === 0 ? "inline-flex rounded-lg bg-notary px-4 py-2 font-semibold text-white" : "inline-flex rounded-lg border border-rule px-4 py-2 font-semibold"}>{l.label}</Link>)}
      </div>
    </div>
  );
}

function TeamStep({ orgId, canInvite, canReadRoles, invitations }: { orgId: string; canInvite: boolean; canReadRoles: boolean; invitations: Invite[] }) {
  const qc = useQueryClient();
  const roles = useQuery({ queryKey: ["roles", orgId], enabled: canReadRoles, queryFn: () => api.get<{ data: Role[] }>(`/organizations/${orgId}/roles`).then((r) => r.data) });
  const [invite, setInvite] = useState({ email: "", roleKey: "viewer" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const send = useMutation({
    mutationFn: () => api.post(`/organizations/${orgId}/invitations`, invite),
    onSuccess: async () => { setMsg({ ok: true, text: `Invitation sent to ${invite.email}.` }); setInvite((i) => ({ ...i, email: "" })); await qc.invalidateQueries({ queryKey: ["invitations", orgId] }); },
    onError: (e) => setMsg({ ok: false, text: errorText(e) }),
  });
  return (
    <div className="flex max-w-xl flex-col gap-4 text-sm">
      <p>Invite the people who handle privacy requests, compliance and the website. Each person gets an email and chooses their own password.</p>
      {canInvite ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); setMsg(null); send.mutate(); }}>
          <TextField label="Work email" type="email" required value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
          <SelectField label="Role" value={invite.roleKey} onChange={(e) => setInvite({ ...invite, roleKey: e.target.value })}>
            {(roles.data ?? [{ key: "viewer", name: "Viewer" }]).map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
          </SelectField>
          <div><Button type="submit" disabled={send.isPending}>{send.isPending ? "Sending…" : "Send invitation"}</Button></div>
        </form>
      ) : <Notice tone="info">Your role can't invite people. Ask an administrator.</Notice>}
      {msg && <p role="status" className={msg.ok ? "text-notary" : "text-danger"}>{msg.text}</p>}
      {invitations.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-muted">Waiting to accept</p>
          <ul className="mt-1.5 divide-y divide-rule rounded-lg border border-rule">
            {invitations.map((i) => <li key={i.id} className="flex justify-between gap-3 px-3 py-2"><span className="font-medium">{i.email}</span><span className="text-muted">{i.role} · until {fmtDate(i.expiresAt)}</span></li>)}
          </ul>
        </div>
      )}
      <p className="text-muted">Free email plans may only deliver to your own address until you verify a sending domain. <Link className="underline" to={`/o/${orgId}/roles`}>See what each role can do</Link>.</p>
    </div>
  );
}

function LiveStep({ steps, onGo, orgPath }: { steps: { key: string; title: string; state: State; optional?: boolean }[]; onGo: (i: number) => void; orgPath: string }) {
  const open = steps.filter((s) => s.key !== "live" && !s.optional && s.state !== "done");
  return (
    <div className="flex max-w-2xl flex-col gap-4 text-sm">
      {open.length === 0 ? (
        <Notice tone="success">Everything essential is done: the banner is live on your site, cookies are known and sorted, and your privacy notice is published.</Notice>
      ) : (
        <Notice tone="warning">{open.length} essential step{open.length === 1 ? "" : "s"} still open. The banner already protects visitors once the code is installed; finish these to be fully covered.</Notice>
      )}
      <ul className="divide-y divide-rule rounded-lg border border-rule">
        {steps.filter((s) => s.key !== "live").map((s) => (
          <li key={s.key} className="flex items-center justify-between gap-3 px-3 py-2.5">
            <span>{s.title}{s.optional ? <span className="text-muted"> (optional)</span> : null}</span>
            {s.state === "done" ? <Badge tone="good">Done</Badge> : <button type="button" className="font-semibold text-notary underline" onClick={() => onGo(steps.indexOf(s))}>{s.optional ? "Look" : "Finish"}</button>}
          </li>
        ))}
      </ul>
      <p className="font-semibold">Before real visitors arrive, try it yourself:</p>
      <ol className="list-decimal space-y-1 pl-5 text-muted">
        <li>Open your site in a private window: the banner appears.</li>
        <li>Reject all, reload: analytics and ad tags stay off.</li>
        <li>Accept all, then reopen settings from the footer link and withdraw: the choice is recorded each time in Consent records.</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Link to={`${orgPath}`} className="inline-flex rounded-lg bg-notary px-4 py-2 font-semibold text-white">Go to Overview</Link>
        <Link to={`${orgPath}/consent`} className="inline-flex rounded-lg border border-rule px-4 py-2 font-semibold">Open Consent records</Link>
        <Link to={`${orgPath}/start`} className="inline-flex rounded-lg border border-rule px-4 py-2 font-semibold">See every feature (Start here)</Link>
      </div>
    </div>
  );
}
