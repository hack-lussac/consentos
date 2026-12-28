import { useState } from "react";
import { PlatformGuides } from "../components/PlatformGuides";
import { ConsentModeCheck } from "../components/ConsentModeCheck";
import { MobileApps } from "../components/MobileApps";
import { RequestPageLink } from "../components/RequestPageLink";
import { RotateKey } from "../components/RotateKey";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { Term } from "../components/help";

type Install = { loaderUrl: string; snippet: string; cookiePolicySnippet: string; settingsLinkSnippet: string };
type InstallState = "INSTALLED" | "NOT_SEEN" | "UNREGISTERED_ORIGIN" | "SNIPPET_NOT_FIRST" | "NOT_SEEN_RECENTLY";
type SiteStatus = {
  id: string;
  name: string;
  publicKey: string;
  status: string;
  lastSeenAt: string | null;
  lastSeenOrigin: string | null;
  originAllowed: boolean | null;
  lateTrackers: number | null;
  minutesSinceSeen: number | null;
  state: InstallState;
  install: Install;
};
type Website = { id: string; name: string; origins: string[]; status: string };
type SetupResult = {
  website: { id: string; name: string; publicKey: string; origins: string[] };
  created: boolean;
  purposesCreated: string[];
  scans: { scheduled: boolean; frequency?: string; note: string };
  install: Install;
};

const message = (e: unknown) => (e instanceof ApiError ? e.message : "Unable to complete this request.");
const field = "w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm";
const button = "rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";

function ago(minutes: number | null): string {
  if (minutes === null) return "never";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</span>
        <button type="button" onClick={() => void copy()} className="rounded border border-rule px-2 py-0.5 text-xs hover:bg-rule/40">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto rounded-lg bg-navy p-3 text-xs text-white/90">{text}</pre>
    </div>
  );
}

function InstallSteps({ install }: { install: Install }) {
  return (
    <div>
      <CopyBlock label="1. Paste as the first line inside <head> on every page" text={install.snippet} />
      <CopyBlock label="2. Optional: where your cookie policy page should list the cookies" text={install.cookiePolicySnippet} />
      <CopyBlock label="3. Optional: a link that reopens the cookie settings (for your footer)" text={install.settingsLinkSnippet} />
      <PlatformGuides install={install} />
      <p className="mt-3 text-xs text-muted">
        That's all. ANTIMORA shows the banner, holds back Google Analytics, Google Ads, Meta Pixel, Hotjar, LinkedIn, TikTok,
        Clarity, YouTube and map embeds until the visitor agrees, records every choice, and keeps the cookie list up to date with
        automatic scans. Scripts it doesn't recognise can be held back by adding <code>data-antimora-category="ANALYTICS"</code>{" "}
        (or ADVERTISING / FUNCTIONAL) and <code>type="text/plain"</code> to the tag.
      </p>
    </div>
  );
}

function StatusBadge({ site, origins, onAddOrigin, adding }: { site: SiteStatus; origins: string[]; onAddOrigin: (o: string) => void; adding: boolean }) {
  const pill = (tone: "ok" | "warn" | "idle", text: string) => (
    <span
      className={
        tone === "ok"
          ? "rounded-full bg-notary/10 px-2 py-0.5 text-xs font-semibold text-notary"
          : tone === "warn"
            ? "rounded-full bg-caution/15 px-2 py-0.5 text-xs font-semibold text-caution"
            : "rounded-full bg-rule/70 px-2 py-0.5 text-xs font-semibold text-muted"
      }
    >
      {text}
    </span>
  );
  switch (site.state) {
    case "INSTALLED":
      return <p className="text-sm">{pill("ok", "Installed")} <span className="text-muted">last seen {ago(site.minutesSinceSeen)} on {site.lastSeenOrigin}</span></p>;
    case "SNIPPET_NOT_FIRST":
      return (
        <p className="text-sm">
          {pill("warn", "Move the snippet up")}{" "}
          <span className="text-muted">
            {site.lateTrackers} tracking script(s) on {site.lastSeenOrigin} load before the snippet, so they can't be held back. Make the
            snippet the first line in &lt;head&gt;.
          </span>
        </p>
      );
    case "UNREGISTERED_ORIGIN":
      return (
        <p className="text-sm">
          {pill("warn", "Address not registered")}{" "}
          <span className="text-muted">The snippet runs on {site.lastSeenOrigin}, which isn't one of this website's addresses, so choices there can't be saved.</span>{" "}
          {site.lastSeenOrigin && !origins.includes(site.lastSeenOrigin) && (
            <button type="button" className="text-notary underline disabled:opacity-50" disabled={adding} onClick={() => onAddOrigin(site.lastSeenOrigin!)}>
              Add this address
            </button>
          )}
        </p>
      );
    case "NOT_SEEN_RECENTLY":
      return <p className="text-sm">{pill("idle", "Not seen recently")} <span className="text-muted">last seen {ago(site.minutesSinceSeen)} on {site.lastSeenOrigin}. Is the snippet still on the site?</span></p>;
    default:
      return <p className="text-sm">{pill("idle", "Waiting for the snippet")} <span className="text-muted">It shows as installed as soon as someone opens a page with the snippet.</span></p>;
  }
}

export function WebsitesPage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();
  const can = useCan(orgId);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<SetupResult | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const status = useQuery({
    queryKey: ["install-status", orgId],
    queryFn: () => api.get<{ data: SiteStatus[] }>(`/organizations/${orgId}/websites/install-status`).then((r) => r.data),
    enabled: Boolean(orgId),
    refetchInterval: 15_000,
  });
  const websites = useQuery({
    queryKey: ["websites", orgId],
    queryFn: () => api.get<{ data: Website[] }>(`/organizations/${orgId}/websites`).then((r) => r.data),
    enabled: Boolean(orgId),
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["install-status", orgId] });
    await qc.invalidateQueries({ queryKey: ["websites", orgId] });
  };

  const setup = useMutation({
    mutationFn: () => api.post<SetupResult>(`/organizations/${orgId}/websites/quick-setup`, { url, ...(name.trim() ? { name: name.trim() } : {}) }),
    onSuccess: async (r) => {
      setResult(r);
      setUrl("");
      setName("");
      setNotice(r.created ? `${r.website.name} is set up. Copy the snippet into the site.` : `${r.website.name} was already set up; here is its snippet.`);
      await refresh();
    },
    onError: (e) => setNotice(message(e)),
  });
  const addOrigin = useMutation({
    mutationFn: (v: { id: string; origin: string }) => {
      const current = websites.data?.find((w) => w.id === v.id)?.origins ?? [];
      return api.patch(`/organizations/${orgId}/websites/${v.id}`, { origins: [...new Set([...current, v.origin])] });
    },
    onSuccess: async () => {
      setNotice("Address added. Choices from that address are saved from now on.");
      await refresh();
    },
    onError: (e) => setNotice(message(e)),
  });

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-2 border-b border-rule pb-6">
        <h1 className="text-display">Websites</h1>
        <p className="max-w-prose text-sm text-muted">
          Enter the site's address. ANTIMORA registers it, creates the consent purposes, turns on weekly cookie scans and gives you one
          line to paste into the site (the <Term k="snippet" />). Everything else is automatic.
        </p>
      </header>
      {notice && <div role="status" className="rounded-md border border-rule bg-surface p-3 text-sm">{notice}</div>}

      {can("website:manage") && (
        <section className="rounded-xl border border-rule bg-surface p-5">
          <h2 className="text-lg font-semibold">Add website</h2>
          <form
            className="mt-3 grid gap-3 md:grid-cols-[2fr_1fr_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              setResult(null);
              setup.mutate();
            }}
          >
            <input className={field} aria-label="Website address" placeholder="https://shop.example.com" value={url} onChange={(e) => setUrl(e.target.value)} required minLength={3} maxLength={300} />
            <input className={field} aria-label="Name (optional)" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            <button className={button} disabled={setup.isPending}>{setup.isPending ? "Setting up…" : "Add website"}</button>
          </form>
          {result && (
            <div className="mt-5 rounded-lg border border-rule bg-paper p-4">
              <h3 className="font-semibold">{result.website.name}</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
                <li>Addresses: {result.website.origins.join(", ")}</li>
                <li>{result.purposesCreated.length ? `Consent purposes created: ${result.purposesCreated.join(", ")}` : "Consent purposes: already in place"}</li>
                <li>{result.scans.note}</li>
              </ul>
              <InstallSteps install={result.install} />
            </div>
          )}
        </section>
      )}

      <section className="rounded-xl border border-rule bg-surface p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Your websites</h2>
          <Link to={`/o/${orgId}/cookies`} className="text-sm text-notary underline">Cookie scans and alerts</Link>
        </div>
        {status.isLoading ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : status.isError ? (
          <p className="mt-4 text-sm text-red-700">{message(status.error)}</p>
        ) : !status.data?.length ? (
          <p className="mt-4 text-sm text-muted">No websites yet. Add one above.</p>
        ) : (
          <ul className="mt-4 divide-y divide-rule">
            {status.data.map((site) => {
              const origins = websites.data?.find((w) => w.id === site.id)?.origins ?? [];
              return (
                <li key={site.id} className="py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>{site.name}</strong>
                      {site.status !== "active" && <span className="ml-2 text-xs text-muted">(disabled)</span>}
                      <p className="text-xs text-muted">{origins.join(", ")}</p>
                    </div>
                    <button type="button" className="rounded-md border border-rule px-3 py-1 text-sm hover:bg-rule/40" onClick={() => setOpen(open === site.id ? null : site.id)}>
                      {open === site.id ? "Hide snippet" : "Show snippet"}
                    </button>
                  </div>
                  <div className="mt-2">
                    <StatusBadge site={site} origins={origins} adding={addOrigin.isPending} onAddOrigin={(origin) => addOrigin.mutate({ id: site.id, origin })} />
                  </div>
                  {open === site.id && <InstallSteps install={site.install} />}
                  {open === site.id && <ConsentModeCheck orgId={orgId} websiteId={site.id} />}
                  {open === site.id && <MobileApps install={site.install} origins={origins} adding={addOrigin.isPending} onAddOrigin={(origin) => addOrigin.mutate({ id: site.id, origin })} />}
                  {open === site.id && <RequestPageLink install={site.install} />}
                  {open === site.id && can("website:manage") && <RotateKey orgId={orgId} websiteId={site.id} name={site.name} />}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
