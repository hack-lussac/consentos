/**
 * Reads a website's page the way a browser would start (no scripts are run) and checks the things that make
 * Google Consent Mode work: our snippet is there, it runs before Google's tags, and nothing else fights it.
 */
export type ModeStatus = "PASS" | "WARN" | "FAIL" | "INFO";
export interface ModeCheck { code: string; status: ModeStatus; title: string; summary: string; fix?: string }

const GOOGLE_HOST = /googletagmanager\.com|google-analytics\.com|googleadservices\.com|googlesyndication\.com|googletagservices\.com|doubleclick\.net/i;
const GOOGLE_INLINE = /googletagmanager\.com|gtag\s*\(\s*['"](?:config|js)['"]/i;
const DEFAULT_CALL = /gtag\s*\(\s*['"]consent['"]\s*,\s*['"]default['"]|\[\s*['"]consent['"]\s*,\s*['"]default['"]|push\s*\(\s*\{[^}]*['"]consent['"]\s*,\s*['"]default['"]/i;

interface Script { index: number; attrs: Record<string, string>; body: string }

function scripts(html: string): Script[] {
  const out: Script[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs: Record<string, string> = {};
    for (const a of (m[1] ?? "").matchAll(/([\w:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) attrs[a[1]!.toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? "";
    out.push({ index: m.index ?? 0, attrs, body: m[2] ?? "" });
  }
  return out;
}

const isGoogleTag = (s: Script) => (s.attrs.src ? GOOGLE_HOST.test(s.attrs.src) : GOOGLE_INLINE.test(s.body));

/** The ids a page uses, so people can see which Google products Consent Mode is controlling. */
export function googleIds(html: string): string[] {
  return [...new Set([...html.matchAll(/\b(G-[A-Z0-9]{6,}|AW-\d{6,}|GTM-[A-Z0-9]{4,}|UA-\d{4,}-\d+)\b/g)].map((m) => m[1]!))].slice(0, 12);
}

export function analyzeConsentMode(html: string, finalUrl: string, publicKey: string, registeredHosts: string[]): { checks: ModeCheck[]; verdict: "READY" | "CHECK" | "PROBLEMS"; googleIds: string[] } {
  const all = scripts(html);
  const loader = all.find((s) => s.attrs.src && s.attrs.src.includes(`/c/${publicKey}.js`));
  const google = all.filter(isGoogleTag);
  const firstGoogle = google.length ? Math.min(...google.map((s) => s.index)) : null;
  const ids = googleIds(html);
  const checks: ModeCheck[] = [];
  const add = (code: string, status: ModeStatus, title: string, summary: string, fix?: string) => checks.push({ code, status, title, summary, ...(fix ? { fix } : {}) });

  if (!loader) {
    add("LOADER", "FAIL", "Our snippet is on the page", "The ANTIMORA snippet for this website was not found in the page's HTML.",
      "Paste the snippet as the first line inside <head>. If you use Google Tag Manager or a page builder that adds scripts later, the snippet can load too late to be seen here.");
    add("ORDER", "INFO", "Loads before Google's tags", "Can't be checked until the snippet is found.");
    add("SYNC", "INFO", "Runs straight away", "Can't be checked until the snippet is found.");
  } else {
    add("LOADER", "PASS", "Our snippet is on the page", "The snippet was found.");
    if (firstGoogle === null) add("ORDER", "INFO", "Loads before Google's tags", "No Google tag was found on this page, so there is nothing to put in the wrong order.");
    else if (loader.index < firstGoogle) add("ORDER", "PASS", "Loads before Google's tags", "The snippet comes before the first Google tag, so Google starts with 'denied' until the visitor chooses.");
    else add("ORDER", "FAIL", "Loads before Google's tags", "A Google tag appears before the snippet. It can start with consent granted and set cookies before the visitor chooses.",
      "Move the ANTIMORA snippet above every Google script, as the first line in <head>.");
    const a = loader.attrs;
    if ("async" in a || "defer" in a || (a.type ?? "").toLowerCase() === "module")
      add("SYNC", "FAIL", "Runs straight away", "The snippet is marked async, defer or module, so the page can run Google's tags before the snippet sets 'denied'.", "Remove async, defer and type=\"module\" from the ANTIMORA snippet.");
    else add("SYNC", "PASS", "Runs straight away", "The snippet is not async or deferred.");
  }

  const dup = all.some((s) => !s.attrs.src && DEFAULT_CALL.test(s.body));
  add("DEFAULTS", dup ? "WARN" : "PASS", "No second set of defaults",
    dup ? "Another script on the page also sets Consent Mode defaults. Two sets can disagree; whichever runs first wins."
      : "No other Consent Mode defaults were found in the page.",
    dup ? "Remove the other consent default call (or the tool that adds it) so ANTIMORA is the only one." : undefined);

  if (google.length) add("GOOGLE", "INFO", "Google tags found", `${google.length} Google script${google.length === 1 ? "" : "s"} found${ids.length ? `: ${ids.join(", ")}` : ""}.`);
  else add("GOOGLE", "INFO", "Google tags found", "No Google tag was found in the page's HTML. A tag added later by Tag Manager would not show here.");

  let host = ""; try { host = new URL(finalUrl).hostname.toLowerCase(); } catch { /* keep empty */ }
  const known = registeredHosts.map((h) => h.toLowerCase());
  add("ORIGIN", known.includes(host) ? "PASS" : "WARN", "This address is registered", known.includes(host) ? `${host} is registered for this website.` : `${host || "This address"} is not registered for this website, so the snippet will refuse to run there.`,
    known.includes(host) ? undefined : "Add the address to the website's allowed origins.");

  const verdict = checks.some((c) => c.status === "FAIL") ? "PROBLEMS" : checks.some((c) => c.status === "WARN") ? "CHECK" : "READY";
  return { checks, verdict, googleIds: ids };
}

/** What ANTIMORA sends to Google. Kept in step with the SDK by a unit test. */
export const CONSENT_MODE_TABLE = [
  { signal: "ad_storage", from: "Advertising" }, { signal: "ad_user_data", from: "Advertising" }, { signal: "ad_personalization", from: "Advertising" },
  { signal: "analytics_storage", from: "Analytics" }, { signal: "functionality_storage", from: "Preferences" }, { signal: "personalization_storage", from: "Preferences" },
  { signal: "security_storage", from: "Always allowed" },
] as const;
