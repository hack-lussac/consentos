import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button, Notice, PageHeader, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { REGION_LABEL, useCan, useOrg } from "../lib/hooks";
import { useSetupProgress, type Check } from "../lib/setup-progress";
import { Loading } from "../components/Loading";
import { DpdpConsole } from "../components/DpdpConsole";

type Todo = { area: string; severity: "urgent" | "soon" | "info"; title: string; detail: string; path: string; count?: number; dueAt?: string | null };
type Site = { id: string; name: string; active: boolean; installed: boolean; lastConsentAt: string | null; consents7d: number; bannerPublished: boolean;
  lastScanAt: string | null; lastScanFailed: boolean; cookies: number; issues: string[] };
interface Overview {
  generatedAt: string;
  access: { consent: boolean; website: boolean; requests: boolean; compliance: boolean; members: boolean };
  todos: Todo[];
  websites?: Site[];
  requests?: { open: number; late: number; dueThisWeek: number };
  setup?: { key: string; label: string; done: boolean; path: string }[];
  team?: { members: number; byRole: { role: string; n: number }[] };
}

const DAY = 86_400_000;
function when(iso: string | null | undefined) {
  if (!iso) return null;
  const d = new Date(iso).getTime() - Date.now();
  const days = Math.round(d / DAY);
  if (Math.abs(d) < DAY) {
    const h = Math.round(d / 3_600_000);
    return h === 0 ? "now" : h > 0 ? `in ${h} hour${h === 1 ? "" : "s"}` : `${-h} hour${h === -1 ? "" : "s"} ago`;
  }
  return days > 0 ? `in ${days} day${days === 1 ? "" : "s"}` : `${-days} day${days === -1 ? "" : "s"} ago`;
}

// Permission keys in plain words, grouped by area.
const AREA: Record<string, string> = {
  organization: "Organization details", member: "Members", role: "Roles", audit_log: "Activity log", consent: "Consent records", website: "Websites and cookies",
  privacy_ops: "Privacy requests", dsr: "Request workflow", compliance: "Compliance, records and breaches", integration: "Integrations", api_key: "API keys", webhook: "Webhooks",
};
const ACTION: Record<string, string> = { read: "see", update: "change", manage: "change", create: "add", delete: "delete", remove: "remove", invite: "invite people", export: "export", write: "change", approve: "approve" };
function plainAccess(perms: string[]) {
  const by = new Map<string, Set<string>>();
  for (const p of perms) {
    const [area, action] = p.split(":") as [string, string | undefined];
    const set = by.get(area) ?? new Set<string>();
    set.add(ACTION[action ?? ""] ?? (action ?? "").replace(/_/g, " "));
    by.set(area, set);
  }
  return [...by.entries()].map(([area, acts]) => ({ area: AREA[area] ?? area.replace(/_/g, " "), actions: [...acts] })).sort((a, b) => a.area.localeCompare(b.area));
}

/**
 * Failing checks from Compliance score and DPDP readiness, as to-dos, so "Nothing urgent" never hides a legal gap.
 * Checks that the server already turns into to-dos (cookies, requests, breaches, risks) are left out.
 */
const COVERED = new Set(["COOKIE_PRECONSENT", "COOKIE_CLASSIFIED", "COOKIE_MONITORING", "DSR_DEADLINES", "BREACHES", "HIGH_RISKS"]);
const LEGAL_NOW = new Set(["NOTICE", "CONTACT", "RETENTION_RULES"]);
function checkTodos(posture: Check[] | undefined, readiness: Check[] | undefined): Todo[] {
  const out: Todo[] = [];
  const seen = new Set<string>();
  for (const [checks, path, area] of [[posture, "compliance/posture", "Compliance score"], [readiness, "dpdp", "DPDP readiness"]] as const) {
    for (const c of checks ?? []) {
      if (c.status !== "FAIL" || COVERED.has(c.code) || seen.has(c.code)) continue;
      seen.add(c.code);
      out.push({ area, severity: path === "compliance/posture" || LEGAL_NOW.has(c.code) ? "urgent" : "soon", title: c.title ?? c.code, detail: c.summary, path });
    }
  }
  const urgent = out.filter((t) => t.severity === "urgent");
  const soon = out.filter((t) => t.severity === "soon");
  // A long list of readiness gaps becomes one line; the readiness page ranks them.
  return soon.length > 3 ? [...urgent, ...soon.slice(0, 2), { area: "DPDP readiness", severity: "soon", title: `${soon.length - 2} more DPDP checks to fix`, detail: "Ranked by how much each one adds to your score.", path: "dpdp" }] : out;
}

/**
 * Overview: the state of things today. What needs someone now, how each website is doing, how far setup has
 * got, and the organization's details. Trends and charts are on the Dashboard.
 */
export function OverviewPage() {
  const { orgId = "" } = useParams();
  const { data: org, error } = useOrg(orgId);
  const can = useCan(orgId);
  const q = useQuery({
    queryKey: ["analytics-overview", orgId],
    queryFn: () => api.get<Overview>(`/organizations/${orgId}/analytics/overview`),
    enabled: Boolean(orgId),
    refetchInterval: 2 * 60_000,
  });
  const o = `/o/${orgId}`;
  const progress = useSetupProgress(orgId);
  const v = q.data && { ...q.data, todos: [...q.data.todos, ...checkTodos(progress.posture?.checks, progress.readiness?.checks)].sort((a, b) => (a.severity === "urgent" ? 0 : 1) - (b.severity === "urgent" ? 0 : 1)) };

  if (error) return <Notice tone="error">{error instanceof ApiError && error.status === 404 ? "This organization doesn't exist or you're not a member." : "The organization could not be loaded."}</Notice>;
  if (!org) return <Loading />;

  const urgent = v?.todos.filter((t) => t.severity === "urgent") ?? [];
  const soon = v?.todos.filter((t) => t.severity !== "urgent") ?? [];
  // One progress count everywhere: the same steps as Start here and Customer onboarding.
  const setupDone = progress.done;
  const setupTotal = progress.total;
  const setupSteps = progress.phases[0]?.steps ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={org.name}>
        What needs attention today, how each website is doing and your organization's details. For trends and charts, open the{" "}
        <Link className="font-semibold text-notary underline" to={`${o}/dashboard`}>Dashboard</Link>.
      </PageHeader>

      {q.isError && <Notice tone="error">{q.error instanceof ApiError ? q.error.message : "The overview could not be loaded."}</Notice>}
      {q.isLoading && <p className="text-muted">Checking everything…</p>}

      {v && (
        <>
          <DpdpConsole d={{
            orgName: org.name, orgId, region: REGION_LABEL[org.dataRegion] ?? org.dataRegion, generatedAt: v.generatedAt,
            urgent: { count: urgent.length, first: urgent[0]?.title ?? null }, soon: soon.length,
            readiness: progress.readiness?.score ?? null,
            setup: v.setup ? { done: setupDone, total: setupTotal } : null,
            websites: v.websites ? { live: v.websites.filter((s) => s.active && s.installed).length, active: v.websites.filter((s) => s.active).length } : null,
            requests: v.requests ?? null,
          }} />
          {/* ------------------------------------------------------------------ status strip */}
          <section aria-label="Status" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-rule bg-rule md:grid-cols-4">
            <Stat label="Needs you now" value={urgent.length} tone={urgent.length ? "danger" : "notary"} foot={urgent.length ? "Late, due within days, or failing a legal check" : soon.length ? "Nothing urgent; see Coming up" : "Nothing urgent"} />
            <Stat label="Coming up" value={soon.length} tone={soon.length ? "caution" : undefined} foot="Worth doing this week" />
            {v.websites && <Stat label="Websites live" value={`${v.websites.filter((s) => s.active && s.installed).length} of ${v.websites.filter((s) => s.active).length}`}
              foot="Visitor choices seen in the last 90 days" />}
            {v.setup ? <Stat label="Setup" value={progress.loading ? "…" : `${setupDone} of ${setupTotal}`} tone={setupDone === setupTotal ? "notary" : undefined} foot={setupDone === setupTotal ? "All steps done" : "Steps done, as in Start here"} />
              : v.requests && <Stat label="Open privacy requests" value={v.requests.open} foot={`${v.requests.late} late`} />}
          </section>

          {/* ------------------------------------------------------------------ to-dos */}
          <section id="todo" className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">To do</h2>
            {v.todos.length === 0 ? (
              <Notice tone="success">Nothing needs you right now. ANTIMORA keeps checking and will list anything that comes up here.</Notice>
            ) : (
              <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-surface">
                {v.todos.map((t, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                    <span className={`w-16 shrink-0 rounded px-1.5 py-0.5 text-center text-[11px] font-semibold ${t.severity === "urgent" ? "bg-danger/10 text-danger" : "bg-caution/15 text-caution"}`}>
                      {t.severity === "urgent" ? "Now" : "Soon"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm"><span className="font-semibold">{t.title}</span> <span className="text-muted">· {t.area}</span></p>
                      <p className="truncate text-sm text-muted">{t.detail}</p>
                    </div>
                    {t.dueAt && <span className={`text-xs tabular-nums ${new Date(t.dueAt).getTime() < Date.now() ? "font-semibold text-danger" : "text-muted"}`}>
                      Due {when(t.dueAt)}
                    </span>}
                    <Link to={`${o}/${t.path}`} className="rounded-md border border-rule px-3 py-1.5 text-sm font-semibold hover:border-notary/50 hover:text-notary">Open</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ------------------------------------------------------------------ websites */}
          {v.websites && (
            <section className="flex flex-col gap-3">
              <div className="flex items-end justify-between gap-2">
                <h2 className="text-base font-semibold">Your websites</h2>
                <Link to={`${o}/websites`} className="text-sm font-semibold text-notary underline-offset-2 hover:underline">Manage websites</Link>
              </div>
              {v.websites.length === 0 ? (
                <Notice tone="info">No websites yet. <Link className="font-semibold underline" to={`${o}/websites`}>Add your first website</Link> to get the banner code.</Notice>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-3">
                  {v.websites.map((s) => (
                    <article key={s.id} className={`flex flex-col gap-3 rounded-xl border bg-surface p-4 ${s.active && s.issues.length ? "border-caution/40" : "border-rule"}`}>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-semibold">{s.name}</h3>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${!s.active ? "bg-rule/70 text-muted" : s.installed ? "bg-notary/10 text-notary" : "bg-caution/15 text-caution"}`}>
                          {!s.active ? "Switched off" : s.installed ? "Live" : "Not seen yet"}
                        </span>
                      </div>
                      <dl className="grid grid-cols-3 gap-2 text-sm">
                        <div><dt className="text-xs text-muted">Choices, 7 days</dt><dd className="font-semibold tabular-nums">{s.consents7d.toLocaleString()}</dd></div>
                        <div><dt className="text-xs text-muted">Cookies</dt><dd className="font-semibold tabular-nums">{s.cookies}</dd></div>
                        <div><dt className="text-xs text-muted">Last cookie scan</dt><dd className={`font-semibold ${s.lastScanFailed ? "text-caution" : ""}`}>{!s.lastScanAt ? "Never" : s.lastScanFailed ? `Failed, ${when(s.lastScanAt)}` : when(s.lastScanAt)}</dd></div>
                      </dl>
                      {s.active && (s.issues.length ? (
                        <ul className="flex flex-wrap gap-1.5">
                          {s.issues.map((i) => <li key={i} className="rounded bg-caution/10 px-1.5 py-0.5 text-xs text-caution">{i}</li>)}
                        </ul>
                      ) : <p className="text-xs text-notary">Everything checked looks fine.</p>)}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* ------------------------------------------------------------------ setup + organization */}
          <div className="grid gap-6 lg:grid-cols-2">
            {v.setup && (
              <section className="flex flex-col gap-3 rounded-xl border border-rule bg-surface p-4 md:p-5">
                <div className="flex items-end justify-between gap-2">
                  <h2 className="text-base font-semibold">Setup</h2>
                  <Link to={`${o}/start`} className="text-sm font-semibold text-notary underline-offset-2 hover:underline">Open Start here</Link>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-rule/70" role="progressbar" aria-valuemin={0} aria-valuemax={setupTotal} aria-valuenow={setupDone} aria-label="Setup steps done">
                  <span className="block h-full rounded-full bg-notary" style={{ width: `${setupTotal ? (setupDone / setupTotal) * 100 : 0}%` }} />
                </div>
                <p className="text-sm text-muted">{setupDone} of {setupTotal} steps done. The first ones:</p>
                <ol className="flex flex-col gap-1.5 text-sm">
                  {setupSteps.map((s, i) => {
                    const done = s.state === "done" || s.state === "skip";
                    return (
                      <li key={s.title} className="flex items-center gap-2.5">
                        <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${done ? "bg-notary text-white" : "border border-rule text-muted"}`}>
                          {done ? "✓" : i + 1}
                        </span>
                        {done ? <span className="text-muted line-through decoration-rule">{s.title}</span>
                          : <Link to={s.to} className="font-semibold hover:text-notary hover:underline">{s.title}</Link>}
                        <span className="sr-only">{done ? "(done)" : "(to do)"}</span>
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}
            <OrganizationCard orgId={orgId} team={v.team} canRename={can("organization:update")} />
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, foot, tone }: { label: string; value: string | number; foot: string; tone?: "danger" | "caution" | "notary" | undefined }) {
  return (
    <div className="flex flex-col gap-1 bg-surface p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={`text-2xl font-bold tabular-nums ${tone === "danger" ? "text-danger" : tone === "caution" ? "text-caution" : tone === "notary" ? "text-notary" : ""}`}>{value}</p>
      <p className="text-xs text-muted">{foot}</p>
    </div>
  );
}

function OrganizationCard({ orgId, team, canRename }: { orgId: string; team: Overview["team"]; canRename: boolean }) {
  const { data: org } = useOrg(orgId);
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(null);
  const [showAccess, setShowAccess] = useState(false);
  const rename = useMutation({
    mutationFn: () => api.patch(`/organizations/${orgId}`, { name }),
    onSuccess: async () => {
      setSaved({ ok: true, text: "Name saved." }); setName("");
      await qc.invalidateQueries({ queryKey: ["org", orgId] }); await qc.invalidateQueries({ queryKey: ["orgs"] });
    },
    onError: (e) => setSaved({ ok: false, text: e instanceof ApiError ? e.message : "The name could not be saved." }),
  });
  if (!org) return null;
  const access = plainAccess(org.permissions);
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-rule bg-surface p-4 md:p-5">
      <h2 className="text-base font-semibold">Organization</h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div><dt className="text-xs text-muted">Data kept in</dt><dd className="font-semibold">{REGION_LABEL[org.dataRegion] ?? org.dataRegion}</dd></div>
        <div><dt className="text-xs text-muted">Account</dt><dd className="font-semibold capitalize">{org.status}</dd></div>
        <div><dt className="text-xs text-muted">Your role</dt><dd className="font-semibold capitalize">{org.role.replace("custom:", "").replace(/_/g, " ")}</dd></div>
        {team && <div><dt className="text-xs text-muted">People</dt><dd className="font-semibold">{team.members}{" "}
          <Link to={`/o/${orgId}/members`} className="text-xs font-normal text-notary underline">Manage</Link></dd></div>}
      </dl>
      {team && team.byRole.length > 0 && <p className="text-xs text-muted">{team.byRole.map((r) => `${r.n} ${r.role}`).join(", ")}.</p>}

      <div>
        <button type="button" className="text-sm font-semibold text-notary underline-offset-2 hover:underline" aria-expanded={showAccess} onClick={() => setShowAccess((s) => !s)}>
          {showAccess ? "Hide what your role can do" : "What your role can do"}
        </button>
        {showAccess && (
          <ul className="mt-2 divide-y divide-rule text-sm" aria-label="Your access">
            {access.map((a) => (
              <li key={a.area} className="flex justify-between gap-3 py-1.5"><span>{a.area}</span><span className="text-right text-muted">{a.actions.join(", ")}</span></li>
            ))}
          </ul>
        )}
      </div>

      {canRename && (
        <form className="flex flex-wrap items-end gap-3 border-t border-rule pt-4" onSubmit={(e) => { e.preventDefault(); rename.mutate(); }}>
          <TextField label="Rename organization" className="min-w-48 flex-1" value={name} placeholder={org.name} onChange={(e) => { setName(e.target.value); setSaved(null); }} />
          <Button type="submit" disabled={name.trim().length < 2 || rename.isPending}>Save name</Button>
          {saved && <p role="status" className={`w-full text-sm ${saved.ok ? "text-notary" : "text-danger"}`}>{saved.text}</p>}
        </form>
      )}
    </section>
  );
}
