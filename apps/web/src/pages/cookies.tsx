import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { durationText, fmtDateTime } from "../lib/format";
import { CookieHealth } from "../components/CookieHealth";
import { TrackersPanel } from "../components/TrackersPanel";

type Website = {
  id: string;
  name: string;
  origins: string[];
  status: string;
};

type Cookie = {
  id: string;
  name: string;
  domain: string;
  path: string;
  category: string;
  purpose?: string | null;
  provider?: string | null;
  duration: string;
  isFirstParty?: boolean;
  secure: boolean;
  httpOnly: boolean;
  sameSite?: string | null;
  classificationSource?: string;
  firstDetectedAt?: string;
  lastDetectedAt?: string;
  setBeforeConsent?: boolean;
  preConsentStatus?: "VIOLATION" | "REVIEW" | "OK" | null;
  confidence?: "high" | "medium" | "low";
  suggestedCategory?: string | null;
  suggestedReason?: string | null;
  missedScans?: number;
  lifetimeDays?: number | null;
};

type Scan = {
  id: string;
  status: string;
  origin: string;
  startedAt: string;
  completedAt?: string | null;
  cookieCount: number;
  errorCode?: string | null;
  mode?: "HTTP" | "BROWSER";
  violationCount?: number;
  reviewCount?: number;
  consentAction?: "ACCEPTED" | "NO_BANNER_FOUND" | "NOT_ATTEMPTED" | null;
};

type ScanMode = "auto" | "browser" | "http";

type Schedule = {
  websiteId: string;
  origin: string;
  frequency: "DAILY" | "WEEKLY";
  enabled: boolean;
  notifyEmails: boolean;
  nextRunAt: string;
  lastRunAt?: string | null;
  lastScanId?: string | null;
  lastError?: string | null;
};

type ChangeRow = { name: string; domain: string; category: string };

type Alert = {
  id: string;
  websiteId: string;
  websiteName: string;
  scanId: string;
  severity: "HIGH" | "INFO";
  summary: string;
  createdAt: string;
  acknowledgedAt?: string | null;
};

type ScanChanges = {
  scanId: string;
  previousScanId: string | null;
  added: ChangeRow[];
  removed: ChangeRow[];
  newViolations: ChangeRow[];
  unclassified: number;
};

const consentLabel: Record<string, { text: string; className: string }> = {
  VIOLATION: { text: "Set before consent", className: "bg-red-100 text-red-800" },
  REVIEW: { text: "Before consent: review", className: "bg-amber-100 text-amber-900" },
  OK: { text: "Necessary: allowed", className: "bg-emerald-100 text-emerald-800" },
  AFTER: { text: "After consent", className: "bg-slate-100 text-slate-700" },
};
const consentKey = (cookie: Cookie) => cookie.preConsentStatus ?? "AFTER";

const categories = [
  "NECESSARY",
  "FUNCTIONAL",
  "ANALYTICS",
  "ADVERTISING",
  "UNCLASSIFIED",
];

const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : "The request could not be completed.";

function downloadCsv(rows: Cookie[]) {
  const columns: (keyof Cookie)[] = [
    "name", "domain", "path", "category", "purpose", "provider",
    "duration", "isFirstParty", "secure", "httpOnly", "sameSite",
    "classificationSource", "setBeforeConsent", "preConsentStatus",
  ];

  const escape = (value: unknown) =>
    `"${String(value ?? "").replace(/"/g, '""')}"`;

  const content = [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => escape(row[column])).join(",")),
  ].join("\r\n");

  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "antimora-cookie-inventory.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export function CookieManagementPage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();

  const [websiteId, setWebsiteId] = useState("");
  const [origin, setOrigin] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [partyFilter, setPartyFilter] = useState("ALL");
  const [consentFilter, setConsentFilter] = useState("ALL");
  const [scanMode, setScanMode] = useState<ScanMode>("auto");
  const [changesScanId, setChangesScanId] = useState("");
  const [scheduleForm, setScheduleForm] = useState<{ enabled: boolean; frequency: "DAILY" | "WEEKLY"; notifyEmails: boolean; origin: string } | null>(null);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<Cookie | null>(null);

  const websites = useQuery({
    queryKey: ["websites", orgId],
    queryFn: () =>
      api.get<{ data: Website[] }>(`/organizations/${orgId}/websites`)
        .then((response) => response.data),
  });

  const activeWebsite =
    websites.data?.find((website) => website.id === websiteId) ??
    websites.data?.[0];

  const selectedId = websiteId || activeWebsite?.id || "";
  // The first address is picked for you, so the scan button is never greyed out without a reason.
  const scanOrigin = origin || activeWebsite?.origins?.[0] || "";

  const cookies = useQuery({
    enabled: Boolean(selectedId),
    queryKey: ["cookies", orgId, selectedId],
    queryFn: () =>
      api.get<{ data: Cookie[] }>(
        `/organizations/${orgId}/websites/${selectedId}/cookies`,
      ).then((response) => response.data),
  });

  const scanner = useQuery({
    queryKey: ["cookie-scanner", orgId],
    queryFn: () =>
      api.get<{ browserScanner: boolean; knownPatterns: number }>(
        `/organizations/${orgId}/cookie-scanner`,
      ),
  });

  const schedule = useQuery({
    enabled: Boolean(selectedId),
    queryKey: ["cookie-schedule", orgId, selectedId],
    queryFn: () =>
      api.get<{ data: Schedule | null }>(
        `/organizations/${orgId}/websites/${selectedId}/cookie-schedule`,
      ).then((response) => response.data),
  });

  const alerts = useQuery({
    enabled: Boolean(selectedId),
    queryKey: ["cookie-alerts", orgId, selectedId],
    queryFn: () =>
      api.get<{ data: Alert[] }>(
        `/organizations/${orgId}/cookie-alerts?websiteId=${selectedId}`,
      ).then((response) => response.data),
  });

  const changes = useQuery({
    enabled: Boolean(selectedId && changesScanId),
    queryKey: ["cookie-scan-changes", orgId, selectedId, changesScanId],
    queryFn: () =>
      api.get<ScanChanges>(
        `/organizations/${orgId}/websites/${selectedId}/cookie-scans/${changesScanId}/changes`,
      ),
  });

  const form = scheduleForm ?? {
    enabled: schedule.data?.enabled ?? false,
    frequency: schedule.data?.frequency ?? "WEEKLY",
    notifyEmails: schedule.data?.notifyEmails ?? true,
    origin: schedule.data?.origin ?? scanOrigin,
  };

  const saveSchedule = useMutation({
    mutationFn: () =>
      api.request<{ data: Schedule }>(
        "PUT",
        `/organizations/${orgId}/websites/${selectedId}/cookie-schedule`,
        form,
      ),
    onSuccess: async () => {
      setScheduleForm(null);
      setMessage(form.enabled ? "Automatic scans saved. The first one runs within about two minutes." : "Automatic scans turned off.");
      await qc.invalidateQueries({ queryKey: ["cookie-schedule", orgId, selectedId] });
    },
    onError: (error) => setMessage(errorText(error)),
  });

  const acknowledge = useMutation({
    mutationFn: (alertId: string) =>
      api.post(`/organizations/${orgId}/cookie-alerts/${alertId}/acknowledge`, {}),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["cookie-alerts", orgId, selectedId] });
    },
    onError: (error) => setMessage(errorText(error)),
  });

  const scans = useQuery({
    enabled: Boolean(selectedId),
    queryKey: ["cookie-scans", orgId, selectedId],
    queryFn: () =>
      api.get<{ data: Scan[] }>(
        `/organizations/${orgId}/websites/${selectedId}/cookie-scans`,
      ).then((response) => response.data),
  });

  const scan = useMutation({
    mutationFn: () =>
      api.post<{
        id: string;
        status: string;
        cookieCount: number;
        violationCount?: number;
        reviewCount?: number;
        note: string;
      }>(
        `/organizations/${orgId}/websites/${selectedId}/cookie-scans`,
        { origin: scanOrigin, mode: scanMode },
      ),
    onSuccess: async (result) => {
      const violations = result.violationCount ?? 0;
      setMessage(
        `Scan ${result.status.toLowerCase()}: ${result.cookieCount} cookies discovered` +
          (violations ? `, ${violations} set before consent that need consent.` : ".") +
          ` ${result.note}`,
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["cookies", orgId, selectedId] }),
        qc.invalidateQueries({ queryKey: ["cookie-scans", orgId, selectedId] }),
      ]);
    },
    onError: (error) => setMessage(errorText(error)),
  });

  const autoClassify = useMutation({
    mutationFn: () =>
      api.post<{ classified: number; suggested?: number; remaining: number; knownPatterns: number }>(
        `/organizations/${orgId}/websites/${selectedId}/cookies/auto-classify`,
        {},
      ),
    onSuccess: async (result) => {
      setMessage(
        `Sorted ${result.classified} cookies using ${result.knownPatterns} known-cookie rules and your earlier choices. ` +
          `${result.suggested ?? 0} have a suggestion waiting for you; ${result.remaining} still need a decision.`,
      );
      await qc.invalidateQueries({ queryKey: ["cookies", orgId, selectedId] });
    },
    onError: (error) => setMessage(errorText(error)),
  });

  const update = useMutation({
    mutationFn: (patch: {
      id: string;
      category: string;
      purpose: string;
      provider: string;
    }) =>
      api.patch(
        `/organizations/${orgId}/cookies/${patch.id}`,
        {
          category: patch.category,
          purpose: patch.purpose,
          provider: patch.provider || null,
        },
      ),
    onSuccess: async () => {
      setEditing(null);
      setMessage("Cookie classification updated.");
      await qc.invalidateQueries({ queryKey: ["cookies", orgId, selectedId] });
    },
    onError: (error) => setMessage(errorText(error)),
  });

  const filteredCookies = useMemo(() => {
    return (cookies.data ?? []).filter((cookie) => {
      const term = search.toLowerCase();

      const matchesSearch =
        !term ||
        cookie.name.toLowerCase().includes(term) ||
        cookie.domain.toLowerCase().includes(term) ||
        (cookie.provider ?? "").toLowerCase().includes(term) ||
        (cookie.purpose ?? "").toLowerCase().includes(term);

      const matchesCategory =
        categoryFilter === "ALL" || cookie.category === categoryFilter;

      const matchesParty =
        partyFilter === "ALL" ||
        (partyFilter === "FIRST" && cookie.isFirstParty === true) ||
        (partyFilter === "THIRD" && cookie.isFirstParty === false);

      const matchesConsent =
        consentFilter === "ALL" ||
        (consentFilter === "VIOLATION" && cookie.preConsentStatus === "VIOLATION") ||
        (consentFilter === "BEFORE" && cookie.setBeforeConsent === true) ||
        (consentFilter === "AFTER" && !cookie.setBeforeConsent);

      return matchesSearch && matchesCategory && matchesParty && matchesConsent;
    });
  }, [cookies.data, search, categoryFilter, partyFilter, consentFilter]);

  const counts = useMemo(() => {
    const all = cookies.data ?? [];

    return {
      total: all.length,
      unclassified: all.filter((cookie) => cookie.category === "UNCLASSIFIED").length,
      insecure: all.filter((cookie) => !cookie.secure).length,
      analytics: all.filter((cookie) => cookie.category === "ANALYTICS").length,
      advertising: all.filter((cookie) => cookie.category === "ADVERTISING").length,
      violations: all.filter((cookie) => cookie.preConsentStatus === "VIOLATION").length,
      review: all.filter((cookie) => cookie.preConsentStatus === "REVIEW").length,
    };
  }, [cookies.data]);

  if (websites.isLoading) {
    return <p className="text-sm text-muted">Loading websites…</p>;
  }

  return (
    <div className="space-y-7">
      <header>
        <h1 className="text-2xl font-bold">Cookie list and scans</h1>
        <p className="mt-2 text-sm text-muted">
          Find the cookies your websites set, sort them into groups, and scan again on a schedule.
        </p>
      </header>

      {websites.error && (
        <p role="alert" className="rounded-lg border border-red-300 p-3 text-sm">
          {errorText(websites.error)}
        </p>
      )}

      {!!alerts.data?.length && (
        <section className="space-y-2">
          {alerts.data.map((alert) => (
            <div
              key={alert.id}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-sm ${
                alert.severity === "HIGH" ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-900"
              }`}
            >
              <div>
                <p className="font-semibold">
                  {alert.severity === "HIGH" ? "Action needed" : "Cookie changes"} · {alert.websiteName}
                </p>
                <p>Scheduled scan found: {alert.summary}.</p>
                <p className="text-xs opacity-80">{fmtDateTime(alert.createdAt)}</p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setChangesScanId(alert.scanId)} className="rounded-md border border-current px-3 py-1.5 text-xs font-semibold">
                  View changes
                </button>
                <button
                  disabled={acknowledge.isPending}
                  onClick={() => acknowledge.mutate(alert.id)}
                  className="rounded-md border border-current px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  Acknowledge
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {counts.violations > 0 && (
        <section role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          <p className="font-semibold">
            {counts.violations} analytics or advertising {counts.violations === 1 ? "cookie is" : "cookies are"} set before the visitor gives consent.
          </p>
          <p className="mt-1">
            These must only be set after consent. Block the scripts that create them until the matching purpose is
            granted (for example with <code>type="text/plain" data-consent="analytics"</code>), then scan again.
          </p>
          <button
            onClick={() => setConsentFilter("VIOLATION")}
            className="mt-2 font-semibold underline"
          >
            Show these cookies
          </button>
        </section>
      )}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {[
          ["Set before consent", counts.violations],
          ["Total cookies", counts.total],
          ["Unclassified", counts.unclassified],
          ["Without Secure", counts.insecure],
          ["Analytics", counts.analytics],
          ["Advertising", counts.advertising],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-rule bg-surface p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </section>

            {selectedId && <CookieHealth orgId={orgId} websiteId={selectedId} onMessage={setMessage} />}
      {selectedId && <TrackersPanel orgId={orgId} websiteId={selectedId} />}

<section className="space-y-4 rounded-xl border border-rule bg-surface p-5">
        <h2 className="font-semibold">Website scanner</h2>

        <label className="block text-sm">
          Website
          <select
            className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
            value={selectedId}
            onChange={(event) => {
              setWebsiteId(event.target.value);
              setOrigin("");
              setMessage("");
              setScheduleForm(null);
              setChangesScanId("");
            }}
          >
            <option value="">Select website</option>
            {websites.data?.map((website) => (
              <option key={website.id} value={website.id}>
                {website.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          Address to scan
          <select
            className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
            value={scanOrigin}
            onChange={(event) => setOrigin(event.target.value)}
          >
            <option value="">Choose an address</option>
            {activeWebsite?.origins?.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          Scan type
          <select
            className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
            value={scanMode}
            onChange={(event) => setScanMode(event.target.value as ScanMode)}
          >
            <option value="auto">Automatic (browser if available)</option>
            <option value="browser" disabled={scanner.data?.browserScanner === false}>
              Browser scan with pre-consent check
            </option>
            <option value="http">Quick HTTP scan (Set-Cookie headers only)</option>
          </select>
        </label>

        <button
          disabled={!selectedId || !scanOrigin || scan.isPending}
          onClick={() => {
            setMessage("");
            scan.mutate();
          }}
          className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {scan.isPending ? "Scanning… (a browser scan can take up to a minute)" : "Start cookie scan"}
        </button>
        {!scan.isPending && (!selectedId || !scanOrigin) && (
          <p className="text-sm text-muted">
            {!selectedId ? "Add a website first, under Websites." : "This website has no address yet. Add its address (such as https://www.example.in) under Websites, then scan."}
          </p>
        )}

        {message && (
          <p role="status" className="rounded-md bg-paper p-3 text-sm">
            {message}
          </p>
        )}

        <p className="text-xs text-muted">
          {scanner.data?.browserScanner
            ? "The browser scan opens the page in a real browser, records every cookie set before consent, then clicks the site's \u201cAccept\u201d button and records the cookies set after consent."
            : "Browser scanner not installed on the server: scans read Set-Cookie headers only and cannot see JavaScript or third-party cookies."}
        </p>
      </section>

      <section className="space-y-4 rounded-xl border border-rule bg-surface p-5">
        <div>
          <h2 className="font-semibold">Automatic scans</h2>
          <p className="mt-1 text-xs text-muted">
            Scans the website on a schedule and alerts you when cookies are added, removed or set before consent.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(event) => setScheduleForm({ ...form, enabled: event.target.checked })}
            />
            Scan automatically
          </label>

          <select
            aria-label="Scan frequency"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={form.frequency}
            onChange={(event) => setScheduleForm({ ...form, frequency: event.target.value as "DAILY" | "WEEKLY" })}
          >
            <option value="DAILY">Every day</option>
            <option value="WEEKLY">Every week</option>
          </select>

          <select
            aria-label="Origin to scan automatically"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={form.origin}
            onChange={(event) => setScheduleForm({ ...form, origin: event.target.value })}
          >
            <option value="">Choose an address</option>
            {activeWebsite?.origins?.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.notifyEmails}
              onChange={(event) => setScheduleForm({ ...form, notifyEmails: event.target.checked })}
            />
            Email admins about changes
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            disabled={!selectedId || !form.origin || saveSchedule.isPending}
            onClick={() => saveSchedule.mutate()}
            className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {saveSchedule.isPending ? "Saving…" : "Save schedule"}
          </button>
          {schedule.data && (
            <p className="text-xs text-muted">
              {schedule.data.enabled
                ? `Next scan: ${fmtDateTime(schedule.data.nextRunAt)}`
                : "Automatic scans are off."}
              {schedule.data.lastRunAt && ` · Last run: ${fmtDateTime(schedule.data.lastRunAt)}`}
            </p>
          )}
        </div>
        {schedule.data?.lastError && (
          <p role="alert" className="text-xs text-red-700">Last automatic scan failed: {schedule.data.lastError}</p>
        )}
      </section>

      {changesScanId && (
        <section className="space-y-3 rounded-xl border border-rule bg-surface p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Changes since the previous scan</h2>
            <button onClick={() => setChangesScanId("")} className="text-sm underline">Close</button>
          </div>
          {changes.isLoading && <p className="text-sm text-muted">Loading changes…</p>}
          {changes.isError && <p role="alert" className="text-sm text-red-700">{errorText(changes.error)}</p>}
          {changes.data && !changes.data.previousScanId && (
            <p className="text-sm text-muted">This is the first completed scan of the website, so there is nothing to compare yet.</p>
          )}
          {changes.data && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {([
                ["New: set before consent", changes.data.newViolations, "text-red-700"],
                ["New cookies", changes.data.added, "text-ink"],
                ["Removed cookies", changes.data.removed, "text-muted"],
              ] as const).map(([label, rows, tone]) => (
                <div key={label} className="rounded-lg border border-rule p-3">
                  <p className={`text-sm font-semibold ${tone}`}>{label} ({rows.length})</p>
                  {rows.length ? (
                    <ul className="mt-2 space-y-1 text-xs">
                      {rows.map((row) => (
                        <li key={`${row.name}|${row.domain}`}>
                          <span className="font-medium">{row.name}</span> · {row.domain} · {row.category}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-muted">None</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="space-y-4 rounded-xl border border-rule bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Cookie inventory</h2>
          <div className="flex flex-wrap gap-2">
          <button
            disabled={!selectedId || autoClassify.isPending || !counts.unclassified}
            onClick={() => autoClassify.mutate()}
            className="rounded-md border border-rule px-3 py-2 text-sm disabled:opacity-50"
            title="Sort unknown cookies using the known-cookie list and your earlier choices, and suggest a group for the rest"
          >
            {autoClassify.isPending ? "Classifying…" : `Auto-classify (${counts.unclassified})`}
          </button>
          <button
            disabled={!filteredCookies.length}
            onClick={() => downloadCsv(filteredCookies)}
            className="rounded-md border border-rule px-3 py-2 text-sm disabled:opacity-50"
          >
            Export CSV
          </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <input
            aria-label="Search cookies"
            placeholder="Search name, domain, provider…"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />

          <select
            aria-label="Filter by category"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
          >
            <option value="ALL">All categories</option>
            {categories.map((category) => (
              <option key={category} value={category}>{category}</option>
            ))}
          </select>

          <select
            aria-label="Filter by cookie ownership"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={partyFilter}
            onChange={(event) => setPartyFilter(event.target.value)}
          >
            <option value="ALL">First and third party</option>
            <option value="FIRST">First party</option>
            <option value="THIRD">Third party</option>
          </select>

          <select
            aria-label="Filter by consent check"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={consentFilter}
            onChange={(event) => setConsentFilter(event.target.value)}
          >
            <option value="ALL">Before and after consent</option>
            <option value="VIOLATION">Violations only</option>
            <option value="BEFORE">Set before consent</option>
            <option value="AFTER">Set after consent</option>
          </select>
        </div>

        {cookies.isError && (
          <p role="alert" className="text-sm text-red-700">
            {errorText(cookies.error)}
          </p>
        )}

        {cookies.isLoading && <p className="text-sm text-muted">Loading inventory…</p>}

        {!cookies.isLoading && !filteredCookies.length && (
          <p className="text-sm text-muted">
            No cookies match your filters. Run a scan or change the filters.
          </p>
        )}

        {!!filteredCookies.length && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-rule text-xs text-muted">
                  <th className="py-3 pr-3">Cookie</th>
                  <th className="py-3 pr-3">Domain</th>
                  <th className="py-3 pr-3">Category</th>
                  <th className="py-3 pr-3">Consent check</th>
                  <th className="py-3 pr-3">Duration</th>
                  <th className="py-3 pr-3">Security</th>
                  <th className="py-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredCookies.map((cookie) => (
                  <tr key={cookie.id} className="border-b border-rule/60">
                    <td className="py-3 pr-3">
                      <p className="font-medium">{cookie.name}</p>
                      {cookie.provider && <p className="text-xs text-muted">{cookie.provider}</p>}
                    </td>
                    <td className="py-3 pr-3">{cookie.domain}</td>
                    <td className="py-3 pr-3">
                      {cookie.category}
                      {cookie.category === "UNCLASSIFIED" && cookie.suggestedCategory && (
                        <p className="mt-1 text-xs" title={cookie.suggestedReason ?? undefined}>
                          <span className="text-muted">Suggested: </span><b>{cookie.suggestedCategory}</b>
                          <span className="text-muted"> ({cookie.confidence === "medium" ? "likely" : "a guess"})</span>
                          <button onClick={() => setEditing({ ...cookie, category: cookie.suggestedCategory! })} className="ml-1 font-semibold text-notary underline">Review</button>
                        </p>
                      )}
                      {cookie.classificationSource === "memory" && (
                        <span className="ml-1 rounded bg-paper px-1.5 py-0.5 text-[10px] uppercase text-muted" title="Sorted the same way as on another website of yours">remembered</span>
                      )}
                      {cookie.classificationSource === "auto" && (
                        <span className="ml-1 rounded bg-paper px-1.5 py-0.5 text-[10px] uppercase text-muted" title="Classified automatically from the known-cookie list">
                          auto
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${consentLabel[consentKey(cookie)]!.className}`}>
                        {consentLabel[consentKey(cookie)]!.text}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      {durationText(cookie.duration)}
                      {(cookie.lifetimeDays ?? 0) > 397 && <span className="mt-1 block text-xs text-amber-800" title="Cookies are best kept to 13 months or less">Over 13 months</span>}
                      {(cookie.missedScans ?? 0) >= 3 && <span className="mt-1 block text-xs text-muted" title="Not seen in the last 3 browser scans">Not seen lately</span>}
                    </td>
                    <td className="py-3 pr-3 text-xs">
                      {[
                        cookie.secure && "Secure",
                        cookie.httpOnly && "HttpOnly",
                        cookie.sameSite && `SameSite=${cookie.sameSite}`,
                      ].filter(Boolean).join(" · ") || "No flags"}
                    </td>
                    <td className="py-3">
                      <button
                        onClick={() => setEditing(cookie)}
                        className="font-semibold text-notary underline"
                      >
                        Classify
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <section className="space-y-4 rounded-xl border border-rule bg-surface p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Classify: {editing.name}</h2>
            <button onClick={() => setEditing(null)} className="text-sm underline">
              Cancel
            </button>
          </div>

          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              update.mutate({
                id: editing.id,
                category: String(form.get("category")),
                purpose: String(form.get("purpose") ?? ""),
                provider: String(form.get("provider") ?? ""),
              });
            }}
          >
            <label className="block text-sm">
              Category
              <select
                name="category"
                defaultValue={editing.category}
                className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
              >
                {categories.map((category) => (
                  <option key={category} value={category}>{category}</option>
                ))}
              </select>
            </label>

            <label className="block text-sm">
              Purpose
              <input
                name="purpose"
                defaultValue={editing.purpose ?? ""}
                maxLength={1000}
                className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
                placeholder="Explain why this cookie is used"
              />
            </label>

            <label className="block text-sm">
              Provider
              <input
                name="provider"
                defaultValue={editing.provider ?? ""}
                maxLength={200}
                className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
                placeholder="Cookie provider"
              />
            </label>

            <button
              type="submit"
              disabled={update.isPending}
              className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {update.isPending ? "Saving…" : "Save classification"}
            </button>
          </form>
        </section>
      )}

      <section className="space-y-3 rounded-xl border border-rule bg-surface p-5">
        <h2 className="font-semibold">Scan history</h2>

        {scans.isLoading && <p className="text-sm text-muted">Loading scan history…</p>}

        {scans.isError && (
          <p role="alert" className="text-sm text-red-700">
            {errorText(scans.error)}
          </p>
        )}

        {!scans.isLoading && !scans.data?.length && (
          <p className="text-sm text-muted">No scans recorded yet.</p>
        )}

        {scans.data?.map((item) => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-rule/60 py-3 text-sm">
            <div>
              <p className="font-medium">{item.origin}</p>
              <p className="text-xs text-muted">
                {fmtDateTime(item.startedAt)}
                {item.mode && ` · ${item.mode === "BROWSER" ? "Browser scan" : "HTTP scan"}`}
                {item.consentAction === "ACCEPTED" && " · banner accepted"}
                {item.consentAction === "NO_BANNER_FOUND" && " · no banner found"}
              </p>
              {item.errorCode && (
                <p className="text-xs text-red-700">{item.errorCode}</p>
              )}
            </div>
            <div className="text-right">
              <p className="font-semibold">{item.status}</p>
              <p className="text-xs text-muted">{item.cookieCount} cookies</p>
              {!!item.violationCount && (
                <p className="text-xs font-semibold text-red-700">{item.violationCount} set before consent</p>
              )}
              {item.status === "COMPLETED" && (
                <button onClick={() => setChangesScanId(item.id)} className="mt-1 text-xs font-semibold text-notary underline">
                  Changes
                </button>
              )}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
