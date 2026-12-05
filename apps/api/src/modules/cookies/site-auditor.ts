/**
 * Whole-site cookie and tracker audit in a real browser.
 *
 * 1. Crawl: sitemap.xml plus same-origin links, up to maxPages.
 * 2. Visit the pages in separate, fresh browser profiles:
 *    NO_ACTION  - nothing clicked: everything that tracks here ran without consent
 *    REJECT     - "Reject all" clicked on the first page: nothing optional may run afterwards
 *    GPC        - Global Privacy Control signal on (Sec-GPC header + navigator.globalPrivacyControl)
 *    ACCEPT     - "Accept all" clicked: the full inventory
 * 3. On every page: cookies, localStorage/sessionStorage/IndexedDB, requests to known trackers
 *    (by domain or by script path, so self-hosted tags count), tracking pixels, and fingerprinting
 *    API use (canvas read-out, WebGL renderer, audio) attributed to the calling script.
 *
 * Uses the same SSRF-safe egress proxy, browser hardening and concurrency slots as the single-page scanner.
 */
import { scannerInternals } from "./browser-scanner.js";
import { classifyCookie } from "./cookie-classifier.js";
import { CONSENT_NEEDED, matchStorageKey, matchTracker } from "./tracker-catalog.js";

/** One name per company, whichever rule found it. */
const VENDOR_ALIAS: Record<string, string> = { "Meta": "Meta Pixel", "Facebook": "Meta Pixel", "Google tag (gtag.js)": "Google Analytics", "Google": "Google Analytics" };
const vendorName = (v: string | null | undefined) => (v ? VENDOR_ALIAS[v] ?? v : null);

export type AuditPhase = "NO_ACTION" | "REJECT" | "GPC" | "ACCEPT";
export type FindingKind = "COOKIE" | "STORAGE" | "REQUEST" | "PIXEL" | "FINGERPRINT" | "BANNER" | "COOKIE_RISK";
export type Severity = "VIOLATION" | "WARNING" | "INFO";
export interface Finding {
  phase: AuditPhase | null; kind: FindingKind; severity: Severity; rule: string; name: string; host: string;
  vendor: string | null; category: string; pageUrl: string; detail: Record<string, unknown>;
}
export interface AuditOptions { maxPages: number; reject: boolean; gpc: boolean; accept: boolean }
export interface AuditPage { url: string; status: number | null; title: string }
export interface AuditResult {
  pages: AuditPage[]; findings: Finding[]; acceptFound: boolean | null; rejectFound: boolean | null; blockedRequests: number;
}
export type Progress = (p: { phase: AuditPhase | "CRAWL"; done: number; total: number }) => void;

const AUDIT_BUDGET_MS = Number(process.env.COOKIE_AUDIT_TIMEOUT_MS ?? 12 * 60_000);
const MAX_FINDINGS = 3000;
const SKIP_EXT = /\.(pdf|zip|gz|rar|7z|jpe?g|png|gif|webp|svg|ico|mp[34]|mov|avi|webm|woff2?|ttf|eot|css|js|json|xml|txt|csv|xlsx?|docx?|pptx?)$/i;
const SKIP_PATH = /\/(log-?out|sign-?out|logoff|cart\/clear|unsubscribe|delete)\b/i;
const LONG_LIFETIME_DAYS = 395; // 13 months, the usual maximum regulators accept for consent-based cookies

const REJECT_SELECTORS = [
  "#onetrust-reject-all-handler", "#CybotCookiebotDialogBodyButtonDecline", ".cky-btn-reject", "#didomi-notice-disagree-button",
  "[data-testid='uc-deny-all-button']", ".cmplz-deny", "#wt-cli-reject-btn", ".cc-deny", "#truste-consent-required",
];
const REJECT_TEXT = /^\s*(reject|reject all|reject optional|reject all cookies|reject cookies|reject non-essential|decline|decline all|deny|deny all|refuse|refuse all|only necessary|necessary only|only essential|essential only|use necessary cookies only|continue without accepting|अस्वीकार करें|सभी अस्वीकार करें)\s*$/i;

/** Hooks fingerprinting APIs and records which script called them; runs before any page script. */
const INIT_SCRIPT = (gpc: boolean) => `(() => {
  ${gpc ? "try { Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true }); } catch (e) {}" : ""}
  const log = [];
  try { Object.defineProperty(window, '__cosFp', { value: log }); } catch (e) { return; }
  const caller = () => { const lines = (new Error().stack || '').split('\\n');
    for (const l of lines) { const m = l.match(/(https?:\\/\\/[^\\s)]+?):\\d+:\\d+/); if (m) return m[1]; } return ''; };
  const hook = (proto, prop, api, when) => { try { const orig = proto && proto[prop]; if (typeof orig !== 'function') return;
    proto[prop] = function (...args) { if (log.length < 300 && (!when || when(args))) log.push({ api, src: caller() }); return orig.apply(this, args); }; } catch (e) {} };
  hook(window.HTMLCanvasElement && HTMLCanvasElement.prototype, 'toDataURL', 'canvas');
  hook(window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype, 'getImageData', 'canvas');
  const unmasked = (a) => a[0] === 37445 || a[0] === 37446;
  hook(window.WebGLRenderingContext && WebGLRenderingContext.prototype, 'getParameter', 'webgl', unmasked);
  hook(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype, 'getParameter', 'webgl', unmasked);
  hook(window.OfflineAudioContext && OfflineAudioContext.prototype, 'startRendering', 'audio');
})();`;

type Pw = import("playwright-core").BrowserContext;
type Page = import("playwright-core").Page;

function sameSiteUrl(raw: string, origin: string): string | null {
  try {
    const u = new URL(raw, origin);
    if (u.origin !== origin || !/^https?:$/.test(u.protocol)) return null;
    if (SKIP_EXT.test(u.pathname) || SKIP_PATH.test(u.pathname)) return null;
    u.hash = "";
    return u.toString();
  } catch { return null; }
}

function severityFor(phase: AuditPhase, category: string): Severity | null {
  if (category === "NECESSARY") return null;
  if (phase === "ACCEPT") return "INFO";
  if (phase === "GPC") return category === "ADVERTISING" ? "VIOLATION" : CONSENT_NEEDED.has(category) ? "WARNING" : null;
  if (CONSENT_NEEDED.has(category)) return "VIOLATION";
  return "WARNING"; // FUNCTIONAL / UNCLASSIFIED before consent or after reject: review
}
const RULE: Record<AuditPhase, string> = { NO_ACTION: "before_consent", REJECT: "after_reject", GPC: "gpc_ignored", ACCEPT: "after_accept" };

async function clickReject(page: Page): Promise<boolean> {
  for (const frame of page.frames()) {
    for (const selector of REJECT_SELECTORS) {
      const b = frame.locator(selector).first();
      if (await b.isVisible().catch(() => false) && await b.click({ timeout: 3_000 }).then(() => true, () => false)) return true;
    }
  }
  for (const frame of page.frames()) {
    for (const role of ["button", "link"] as const) {
      const b = frame.getByRole(role, { name: REJECT_TEXT }).first();
      if (await b.isVisible().catch(() => false) && await b.click({ timeout: 3_000 }).then(() => true, () => false)) return true;
    }
  }
  return false;
}

export async function runSiteAudit(targetUrl: string, opts: AuditOptions, progress: Progress = () => undefined): Promise<AuditResult> {
  const s = scannerInternals;
  const pw = await s.loadPlaywright();
  const executablePath = pw ? s.chromiumPath(pw) : null;
  if (!pw || !executablePath) throw new Error("Browser scanner is not installed.");
  if (!s.takeSlot()) throw new Error("Another browser scan is running. Try again in a minute.");

  const proxy = await s.startEgressProxy();
  const state: { browser: import("playwright-core").Browser | null } = { browser: null };
  let blockedInBrowser = 0;
  const origin = new URL(targetUrl).origin;
  const https = origin.startsWith("https:");
  const findings: Finding[] = [];
  const seenFinding = new Set<string>();
  const add = (f: Finding) => {
    const k = `${f.phase}|${f.kind}|${f.rule}|${f.name}|${f.host}`;
    if (seenFinding.has(k) || findings.length >= MAX_FINDINGS) return;
    seenFinding.add(k); findings.push({ ...f, vendor: vendorName(f.vendor) });
  };
  const allCookies = new Map<string, { c: import("playwright-core").Cookie; pageUrl: string }>();

  const newContext = async (gpc: boolean): Promise<Pw> => {
    const ctx = await state.browser!.newContext({
      serviceWorkers: "block", acceptDownloads: false, viewport: { width: 1366, height: 900 },
      ...(gpc ? { extraHTTPHeaders: { "Sec-GPC": "1" } } : {}),
    });
    await ctx.route("**/*", (route) => {
      let host = "";
      try { host = new URL(route.request().url()).hostname; } catch { /* data:, blob: */ }
      if (host && s.isBlockedBrowserHost(host)) { blockedInBrowser++; return route.abort("blockedbyclient"); }
      return route.continue();
    });
    await ctx.addInitScript(INIT_SCRIPT(gpc));
    return ctx;
  };

  /** Loads one page and records what tracked on it. Returns the page's same-origin links. */
  const visit = async (ctx: Pw, phase: AuditPhase, url: string, before?: (p: Page) => Promise<void>): Promise<{ status: number | null; title: string; links: string[] }> => {
    const page = await ctx.newPage();
    page.on("dialog", (d) => void d.dismiss().catch(() => undefined));
    const requests: { url: string; type: string }[] = [];
    page.on("request", (r) => { if (requests.length < 2000) requests.push({ url: r.url(), type: r.resourceType() }); });
    try {
      const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
      await s.settle(page, 1_200);
      if (before) await before(page);
      const pageHost = new URL(url).hostname;
      // Script tags whose type is not JavaScript were held back (by a consent manager) and never ran,
      // even though the browser's preload scanner may already have downloaded the file.
      const held = new Set(await page.evaluate<string[]>(
        `Array.from(document.scripts).filter((s) => s.src && s.type && !/^(text|application)\\/(x-)?(java|ecma)script$|^module$/i.test(s.type.trim())).map((s) => s.src)`,
      ).catch(() => [] as string[]));

      for (const r of requests) {
        const t = matchTracker(r.url);
        if (!t) continue;
        let sev = severityFor(phase, t.category);
        if (!sev) continue;
        const notRun = r.type === "script" && held.has(r.url) && phase !== "ACCEPT";
        if (notRun) sev = "WARNING";
        let host = ""; try { host = new URL(r.url).hostname; } catch { /* keep */ }
        const pixel = r.type === "image" || r.type === "ping" || r.type === "beacon";
        add({ phase, kind: pixel ? "PIXEL" : "REQUEST", severity: sev, rule: notRun ? "downloaded_not_run" : RULE[phase], name: t.vendor, host, vendor: t.vendor,
              category: t.category, pageUrl: url, detail: { url: r.url.slice(0, 300), type: r.type, selfHosted: host === pageHost,
              ...(notRun ? { note: `Blocked from running, but the browser downloaded the file before consent, which reveals the visitor's IP address to ${host}. To stop the download too, write the tag as <script type="text/plain" data-consentos-category="${t.category}" src="…">.` } : {}) } });
      }

      // Runs inside the page (string form: the API is compiled without browser types).
      const storage = await page.evaluate<{ area: string; key: string; size: number }[]>(`(async () => {
        const out = [];
        for (const [area, st] of [["localStorage", window.localStorage], ["sessionStorage", window.sessionStorage]]) {
          try { for (let i = 0; i < st.length && out.length < 300; i++) { const k = st.key(i); out.push({ area, key: k, size: (st.getItem(k) || "").length }); } } catch (e) {}
        }
        try { const dbs = indexedDB.databases ? await indexedDB.databases() : []; for (const d of dbs) if (d.name) out.push({ area: "IndexedDB", key: d.name, size: 0 }); } catch (e) {}
        return out;
      })()`).catch(() => [] as { area: string; key: string; size: number }[]);
      for (const it of storage) {
        if (it.key.startsWith("consentos:")) continue; // the consent record itself
        const t = matchStorageKey(it.key) ?? (() => { const k = classifyCookie(it.key, pageHost); return k ? { vendor: k.provider ?? "Known", category: k.category } : null; })();
        if (!t) continue;
        const sev = severityFor(phase, t.category);
        if (!sev) continue;
        add({ phase, kind: "STORAGE", severity: sev, rule: RULE[phase], name: it.key.slice(0, 200), host: pageHost, vendor: t.vendor, category: t.category,
              pageUrl: url, detail: { area: it.area, size: it.size } });
      }

      const fp = await page.evaluate<{ api: string; src: string }[]>("(window.__cosFp || []).slice()").catch(() => [] as { api: string; src: string }[]);
      const byScript = new Map<string, Set<string>>();
      for (const f of fp) { const k = f.src || "(inline script)"; (byScript.get(k) ?? byScript.set(k, new Set()).get(k)!).add(f.api); }
      for (const [src, apis] of byScript) {
        let host = pageHost; try { if (src.startsWith("http")) host = new URL(src).hostname; } catch { /* keep */ }
        const strong = apis.size >= 2 || apis.has("webgl") || apis.has("audio");
        const sev: Severity = phase === "ACCEPT" ? "INFO" : strong && (phase === "NO_ACTION" || phase === "REJECT") ? "VIOLATION" : "WARNING";
        add({ phase, kind: "FINGERPRINT", severity: sev, rule: "fingerprinting", name: [...apis].sort().join(" + "), host, vendor: matchTracker(src)?.vendor ?? null,
              category: "ADVERTISING", pageUrl: url, detail: { script: src.slice(0, 300), apis: [...apis] } });
      }

      const links = await page.evaluate<string[]>('Array.from(document.querySelectorAll("a[href]"), (a) => a.href).slice(0, 500)').catch(() => [] as string[]);
      const title = (await page.title().catch(() => "")).slice(0, 200);
      return { status: res ? res.status() : null, title, links };
    } finally {
      await page.close().catch(() => undefined);
    }
  };

  const recordCookies = async (ctx: Pw, phase: AuditPhase, pageUrl: string, known: Set<string>) => {
    for (const c of await ctx.cookies()) {
      const domain = c.domain.replace(/^\./, "").toLowerCase();
      const key = `${c.name}\u0000${domain}`;
      if (!allCookies.has(key)) allCookies.set(key, { c, pageUrl });
      if (known.has(key)) continue;
      known.add(key);
      const k = classifyCookie(c.name, domain);
      const category = k?.category ?? "UNCLASSIFIED";
      const sev = severityFor(phase, category);
      if (!sev) continue;
      add({ phase, kind: "COOKIE", severity: sev, rule: RULE[phase], name: c.name.slice(0, 256), host: domain, vendor: k?.provider ?? null, category,
            pageUrl, detail: { duration: s.humanDuration(c.expires), secure: c.secure, sameSite: c.sameSite } });
    }
  };

  const work = (async (): Promise<AuditResult> => {
    state.browser = await pw.chromium.launch({
      headless: true, executablePath,
      proxy: { server: `http://127.0.0.1:${proxy.port}`, bypass: "<-loopback>", username: proxy.username, password: proxy.password },
      args: ["--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--webrtc-ip-handling-policy=disable_non_proxied_udp",
             "--disable-features=DnsOverHttps,NetworkPrediction", "--disable-background-networking"],
    });

    // ---- crawl + NO_ACTION in one pass (the first visits are the "no consent" visits)
    const pages: AuditPage[] = [];
    const queue: string[] = [sameSiteUrl(targetUrl, origin) ?? `${origin}/`];
    const queued = new Set(queue);
    const enqueue = (u: string | null) => { if (u && !queued.has(u) && queued.size < opts.maxPages * 4) { queued.add(u); queue.push(u); } };
    const ctx0 = await newContext(false);
    try {
      const sm = await ctx0.newPage();
      const res = await sm.goto(`${origin}/sitemap.xml`, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => null);
      if (res && res.ok()) {
        const xml = await res.text().catch(() => "");
        for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) enqueue(sameSiteUrl(m[1]!, origin));
      }
      await sm.close().catch(() => undefined);
      const known0 = new Set<string>();
      while (queue.length && pages.length < opts.maxPages) {
        const url = queue.shift()!;
        progress({ phase: "CRAWL", done: pages.length, total: Math.min(opts.maxPages, queued.size) });
        const v = await visit(ctx0, "NO_ACTION", url);
        await recordCookies(ctx0, "NO_ACTION", url, known0);
        if (v.status !== null && v.status >= 400 && pages.length === 0) throw new Error(`Website returned HTTP ${v.status}.`);
        pages.push({ url, status: v.status, title: v.title });
        for (const l of v.links) enqueue(sameSiteUrl(l, origin));
      }
    } finally { await ctx0.close().catch(() => undefined); }
    if (!pages.length) throw new Error("No page could be loaded.");
    const urls = pages.filter((p) => p.status === null || p.status < 400).map((p) => p.url);

    // ---- consent paths
    let rejectFound: boolean | null = null, acceptFound: boolean | null = null;
    const runPhase = async (phase: AuditPhase, gpc: boolean, action?: (p: Page) => Promise<boolean>) => {
      const ctx = await newContext(gpc);
      const known = new Set<string>();
      try {
        for (let i = 0; i < urls.length; i++) {
          progress({ phase, done: i, total: urls.length });
          let clicked: boolean | undefined;
          await visit(ctx, phase, urls[i]!, i === 0 && action ? async (p) => {
            clicked = await action(p);
            if (clicked) await s.settle(p, 1_500);
          } : undefined);
          await recordCookies(ctx, phase, urls[i]!, known);
          if (i === 0 && action) {
            if (phase === "REJECT") rejectFound = !!clicked;
            if (phase === "ACCEPT") acceptFound = !!clicked;
            if (!clicked) break; // nothing to test without the button
          }
        }
      } finally { await ctx.close().catch(() => undefined); }
    };
    if (opts.reject) await runPhase("REJECT", false, clickReject);
    if (opts.gpc) await runPhase("GPC", true);
    if (opts.accept) await runPhase("ACCEPT", false, s.clickAccept);

    // ---- banner findings
    const tracked = findings.some((f) => f.phase === "ACCEPT" && CONSENT_NEEDED.has(f.category));
    if (rejectFound === false)
      add({ phase: "REJECT", kind: "BANNER", severity: "WARNING", rule: "no_reject_button", name: "No reject button on the first screen", host: new URL(origin).hostname,
            vendor: null, category: "NECESSARY", pageUrl: urls[0]!, detail: { note: "Refusing should be as easy as accepting: put a Reject button next to Accept." } });
    if (acceptFound === false)
      add({ phase: "ACCEPT", kind: "BANNER", severity: tracked ? "WARNING" : "INFO", rule: "no_banner_found", name: "No consent banner found", host: new URL(origin).hostname,
            vendor: null, category: "NECESSARY", pageUrl: urls[0]!, detail: {} });

    // ---- cookie risk checks across everything seen
    for (const { c, pageUrl } of allCookies.values()) {
      const domain = c.domain.replace(/^\./, "").toLowerCase();
      const category = classifyCookie(c.name, domain)?.category ?? "UNCLASSIFIED";
      const base = { phase: null, kind: "COOKIE_RISK" as const, name: c.name.slice(0, 256), host: domain, vendor: classifyCookie(c.name, domain)?.provider ?? null, category, pageUrl };
      const days = c.expires > 0 ? Math.round((c.expires - Date.now() / 1000) / 86_400) : 0;
      if (days > LONG_LIFETIME_DAYS) add({ ...base, severity: "WARNING", rule: "long_lifetime", detail: { days, note: "Keeps for more than 13 months." } });
      if (https && !c.secure) add({ ...base, severity: "WARNING", rule: "not_secure", detail: { note: "Missing the Secure flag on an HTTPS site." } });
      if (c.sameSite === "None" && !c.secure) add({ ...base, severity: "WARNING", rule: "samesite_none_insecure", detail: { note: "SameSite=None without Secure is rejected by browsers." } });
      if (c.value.length > 4000) add({ ...base, severity: "WARNING", rule: "oversized", detail: { bytes: c.value.length } });
      if (!c.httpOnly && /sess|auth|token|sid$/i.test(c.name) && category === "NECESSARY")
        add({ ...base, severity: "INFO", rule: "session_readable_by_scripts", detail: { note: "Looks like a session cookie but is readable by JavaScript (no HttpOnly)." } });
    }
    return { pages, findings, acceptFound, rejectFound, blockedRequests: proxy.blocked() + blockedInBrowser };
  })();

  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Site audit timed out.")), AUDIT_BUDGET_MS); })]);
  } finally {
    clearTimeout(timer);
    void work.catch(() => undefined).finally(() => state.browser?.close().catch(() => undefined));
    await state.browser?.close().catch(() => undefined);
    await proxy.close();
    s.releaseSlot();
  }
}
