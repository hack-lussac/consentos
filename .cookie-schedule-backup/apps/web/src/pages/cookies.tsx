import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";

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
  link.download = "consentos-cookie-inventory.csv";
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
        { origin, mode: scanMode },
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
      api.post<{ classified: number; remaining: number; knownPatterns: number }>(
        `/organizations/${orgId}/websites/${selectedId}/cookies/auto-classify`,
        {},
      ),
    onSuccess: async (result) => {
      setMessage(
        `Auto-classified ${result.classified} cookies using ${result.knownPatterns} known-cookie rules. ` +
          `${result.remaining} still need manual review.`,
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
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          ConsentOS / Cookie Management
        </p>
        <h1 className="mt-2 text-2xl font-bold">Cookie Management</h1>
        <p className="mt-2 text-sm text-muted">
          Discover, classify and monitor cookies on registered websites.
        </p>
      </header>

      {websites.error && (
        <p role="alert" className="rounded-lg border border-red-300 p-3 text-sm">
          {errorText(websites.error)}
        </p>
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
          Registered origin
          <select
            className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
            value={origin}
            onChange={(event) => setOrigin(event.target.value)}
          >
            <option value="">Select an authorized origin</option>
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
          disabled={!selectedId || !origin || scan.isPending}
          onClick={() => {
            setMessage("");
            scan.mutate();
          }}
          className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {scan.isPending ? "Scanning… (a browser scan can take up to a minute)" : "Start cookie scan"}
        </button>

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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Cookie inventory</h2>
          <div className="flex flex-wrap gap-2">
          <button
            disabled={!selectedId || autoClassify.isPending || !counts.unclassified}
            onClick={() => autoClassify.mutate()}
            className="rounded-md border border-rule px-3 py-2 text-sm disabled:opacity-50"
            title="Classify unknown cookies using the built-in list of known cookies"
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
                    <td className="py-3 pr-3">{cookie.duration}</td>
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
                {new Date(item.startedAt).toLocaleString()}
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
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
