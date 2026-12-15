/**
 * Headless-browser cookie scanner with a pre-consent check.
 *
 * 1. Loads the page in Chromium WITHOUT interacting -> cookies present now were set before consent.
 * 2. Tries to click the site's "Accept" button (common consent managers + generic button text).
 * 3. Collects cookies again -> new cookies were set after consent.
 *
 * SSRF protection: Chromium can only reach the network through an in-process egress proxy that
 * resolves every hostname itself, refuses non-public addresses and non-default ports, and connects
 * to the pinned address. Requests to localhost/private literals are also aborted inside the browser.
 * Requires the optional dependency "playwright-core" and a Chromium build
 * (`npx playwright-core install chromium`, or set COOKIE_SCANNER_CHROMIUM_PATH).
 */
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { totalmem } from "node:os";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Duplex } from "node:stream";
import { isPublicIpAddress } from "../integrations/index.js";
import { isForbiddenHostname, resolvePublicHost } from "./safe-target.js";
import { pickExtraPages } from "./cookie-sense.js";
import { matchStorageKey, matchTracker } from "./tracker-catalog.js";

export type ScanPhase = "PRE_CONSENT" | "POST_CONSENT";
export interface ScannedCookie {
  name: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: string | null;
  duration: string;
  phase: ScanPhase;
}
export type ConsentAction = "ACCEPTED" | "NO_BANNER_FOUND" | "NOT_ATTEMPTED";
export interface BrowserScanResult {
  cookies: ScannedCookie[];
  consentAction: ConsentAction;
  finalUrl: string;
  blockedRequests: number;
  /** Home page plus the extra pages that were opened. */
  pagesScanned: number;
  /** Trackers that set no cookie: storage keys, pixels and scripts from known tracking services. */
  trackers: ScannedTracker[];
  /** What happened when consent was withdrawn (only tried after a banner was accepted). */
  withdrawal: WithdrawalOutcome;
}
export interface ScannedTracker { kind: "STORAGE" | "PIXEL" | "REQUEST"; name: string; host: string; vendor: string; category: "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING"; phase: ScanPhase }
export interface WithdrawalOutcome {
  /** WITHDRAWN: a control was found and used. NO_CONTROL: there was nothing we could use. NOT_RUN: no banner was accepted. */
  status: "WITHDRAWN" | "NO_CONTROL" | "NOT_RUN";
  method: string | null;
  cookiesAfter: { name: string; domain: string }[];
  trackersAfter: ScannedTracker[];
}

const SCAN_BUDGET_MS = Number(process.env.COOKIE_SCANNER_TIMEOUT_MS ?? 90_000);
const MAX_COOKIES = 500;
const MAX_SOCKETS = 256;
const SOCKET_IDLE_MS = 30_000;

// --------------------------------------------------------------------------- availability

type PlaywrightModule = typeof import("playwright-core");
let cachedModule: PlaywrightModule | null | undefined;

async function loadPlaywright(): Promise<PlaywrightModule | null> {
  if (cachedModule !== undefined) return cachedModule;
  try {
    // Optional dependency: the HTTP scanner keeps working when it is not installed.
    cachedModule = (await import("playwright-core")) as PlaywrightModule;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

function chromiumPath(pw: PlaywrightModule): string | null {
  const configured = process.env.COOKIE_SCANNER_CHROMIUM_PATH;
  if (configured) return existsSync(configured) ? configured : null;
  try {
    const bundled = pw.chromium.executablePath();
    // On small servers use Chrome's "headless shell" when it was installed alongside (playwright install chromium
    // does both): it needs about a third less memory than the full browser.
    if (bundled && lowMemoryMode()) {
      const shell = bundled.replace(/chromium-(\d+)[\\/]chrome-linux(64)?[\\/]chrome$/, "chromium_headless_shell-$1/chrome-headless-shell-linux64/chrome-headless-shell");
      if (shell !== bundled && existsSync(shell)) return shell;
    }
    return bundled && existsSync(bundled) ? bundled : null;
  } catch {
    return null;
  }
}

export async function browserScannerAvailable(): Promise<boolean> {
  const pw = await loadPlaywright();
  return !!pw && !!chromiumPath(pw);
}

// --------------------------------------------------------------------------- memory

let lowMemoryCache: boolean | null = null;

/** Memory this process may use: the container limit when there is one (Render, Docker), else the machine's. */
function memoryLimitBytes(): number {
  for (const file of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const v = readFileSync(file, "utf8").trim();
      const n = Number(v);
      if (v !== "max" && Number.isFinite(n) && n > 0 && n < totalmem()) return n;
    } catch { /* not in a container, or cgroup v1/v2 file missing */ }
  }
  return totalmem();
}

/**
 * True on small servers (1.5 GB or less, such as Render's free 512 MB plan). There a full Chrome next to the API
 * runs the container out of memory and the host restarts everything (every page then fails with 502/503).
 * COOKIE_SCANNER_LOW_MEMORY=1 or 0 overrides the detection.
 */
export function lowMemoryMode(): boolean {
  if (process.env.COOKIE_SCANNER_LOW_MEMORY === "1") return true;
  if (process.env.COOKIE_SCANNER_LOW_MEMORY === "0") return false;
  return (lowMemoryCache ??= memoryLimitBytes() <= 1.5 * 1024 ** 3);
}

/** Most pages one site audit may visit here: COOKIE_AUDIT_MAX_PAGES, else 5 on small servers and 50 otherwise. */
export function auditPageLimit(): number {
  const set = Number(process.env.COOKIE_AUDIT_MAX_PAGES);
  if (Number.isInteger(set) && set >= 1) return Math.min(50, set);
  return lowMemoryMode() ? 5 : 50;
}

/** Chromium flags for scans and audits. Small servers get one renderer, no GPU and a capped JavaScript heap. */
function chromiumArgs(): string[] {
  const low = lowMemoryMode();
  // Chrome only reads the last --disable-features flag, so everything goes into one.
  const off = ["DnsOverHttps", "NetworkPrediction", ...(low ? ["site-per-process", "IsolateOrigins", "Translate", "OptimizationHints", "MediaRouter", "BackForwardCache"] : [])];
  return [
    "--disable-quic",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    `--disable-features=${off.join(",")}`,
    "--disable-background-networking",
    "--disable-dev-shm-usage", // containers have a tiny /dev/shm; Chrome tabs crash without this
    ...(low ? [
      "--disable-gpu", "--renderer-process-limit=1", "--disable-site-isolation-trials", "--js-flags=--max-old-space-size=128",
      "--disable-extensions", "--disable-component-update", "--mute-audio", "--no-first-run", "--disk-cache-size=1048576",
    ] : []),
  ];
}

// --------------------------------------------------------------------------- egress proxy

interface EgressProxy { port: number; username: string; password: string; blocked(): number; close(): Promise<void> }

async function startEgressProxy(): Promise<EgressProxy> {
  const username = "scanner";
  const password = randomBytes(18).toString("base64url");
  const expected = Buffer.from(`Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`);
  const sockets = new Set<Duplex>();
  let blocked = 0;

  const authorized = (req: IncomingMessage) => {
    const got = Buffer.from(String(req.headers["proxy-authorization"] ?? ""));
    return got.length === expected.length && timingSafeEqual(got, expected);
  };
  const track = (s: Duplex) => {
    if (sockets.size >= MAX_SOCKETS) { s.destroy(); return false; }
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
    return true;
  };

  /** Validates host + port and returns the pinned address to connect to, or null when blocked. */
  async function pin(host: string, port: number, allowedPort: number): Promise<{ address: string } | null> {
    if (port !== allowedPort) return null;
    try {
      const [first] = await resolvePublicHost(host);
      return first ? { address: first.address } : null;
    } catch {
      return null;
    }
  }

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    // The browser closes connections at any moment (pages are closed mid-load). Every stream gets an error
    // listener first: an unhandled 'error' event would stop the whole API process, not just this audit.
    req.on("error", () => res.destroy());
    res.on("error", () => req.destroy());
    // Plain-HTTP requests arrive in absolute form: GET http://host/path HTTP/1.1
    if (!authorized(req)) {
      res.writeHead(407, { "Proxy-Authenticate": 'Basic realm="consentos-scanner"', "Content-Length": "0" }).end();
      return;
    }
    let target: URL;
    try { target = new URL(req.url ?? ""); } catch { res.writeHead(400).end(); return; }
    if (target.protocol !== "http:" || target.username || target.password) { blocked++; res.writeHead(403).end(); return; }
    const pinned = await pin(target.hostname, Number(target.port || 80), 80);
    if (!pinned) { blocked++; res.writeHead(403).end(); return; }

    const headers = { ...req.headers };
    delete headers["proxy-authorization"];
    delete headers["proxy-connection"];
    headers.host = target.host;
    if (res.destroyed || req.destroyed) return;
    const upstream = httpRequest({ host: pinned.address, port: 80, method: req.method, path: `${target.pathname}${target.search}`, headers, timeout: SOCKET_IDLE_MS }, (up) => {
      up.on("error", () => res.destroy());
      if (res.destroyed) { up.destroy(); return; }
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    });
    upstream.on("timeout", () => upstream.destroy(new Error("upstream timeout")));
    upstream.on("error", () => { if (res.destroyed) return; if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  });

  server.on("connection", (s: Socket) => { track(s); s.setTimeout(SOCKET_IDLE_MS, () => s.destroy()); });

  // HTTPS / WSS: CONNECT host:443
  server.on("connect", async (req: IncomingMessage, client: Duplex, head: Buffer) => {
    // Node hands this socket over without an error listener; add one before anything can go wrong (see above).
    let upstream: Socket | null = null;
    client.on("error", () => { upstream?.destroy(); client.destroy(); });
    const refuse = (status: string) => { if (!client.destroyed) client.end(`HTTP/1.1 ${status}\r\nContent-Length: 0\r\n\r\n`); };
    if (!authorized(req)) {
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="consentos-scanner"\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url ?? "");
    if (!m) { refuse("400 Bad Request"); return; }
    const pinned = await pin(m[1]!, Number(m[2]), 443);
    if (!pinned) { blocked++; refuse("403 Forbidden"); return; }
    if (client.destroyed) return; // the browser gave up while the address was being checked
    const up = connect({ host: pinned.address, port: 443 });
    up.on("error", () => { up.destroy(); client.destroy(); });
    if (!track(up)) { refuse("503 Service Unavailable"); return; }
    upstream = up;
    up.setTimeout(SOCKET_IDLE_MS, () => up.destroy());
    client.on("close", () => up.destroy());
    up.on("close", () => client.destroy());
    up.once("connect", () => {
      if (client.destroyed) { up.destroy(); return; }
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) up.write(head);
      up.pipe(client);
      client.pipe(up);
    });
  });
  server.on("clientError", (_err, socket) => socket.destroy());

  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    port, username, password,
    blocked: () => blocked,
    close: () => new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    }),
  };
}

// --------------------------------------------------------------------------- consent banner

/** Known "accept all" buttons of common consent managers, tried before the generic text match. */
const ACCEPT_SELECTORS = [
  ".cos-banner .cos-primary",                                     // ANTIMORA demo banner
  "#onetrust-accept-btn-handler",                                 // OneTrust
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",       // Cookiebot
  "#CybotCookiebotDialogBodyButtonAccept",
  ".cky-btn-accept",                                              // CookieYes
  "#didomi-notice-agree-button",                                  // Didomi
  "[data-testid='uc-accept-all-button']",                         // Usercentrics
  "#truste-consent-button",                                       // TrustArc
  ".cmplz-accept",                                                // Complianz
  "#wt-cli-accept-all-btn",                                       // CookieLaw (WebToffee)
  ".cc-allow", ".cc-accept",                                      // Osano / cookieconsent
  ".qc-cmp2-summary-buttons button[mode='primary']",              // Quantcast
  "button.sp_choice_type_11",                                     // Sourcepoint
];
const ACCEPT_TEXT = /^\s*(accept|accept all|accept all cookies|accept cookies|allow|allow all|allow all cookies|allow cookies|i accept|agree|i agree|agree and close|agree & close|accept and close|accept & close|accept and continue|got it|ok|okay|yes, i agree|सभी स्वीकार करें|स्वीकार करें)\s*$/i;

type Page = import("playwright-core").Page;

async function clickAccept(page: Page): Promise<boolean> {
  for (const frame of page.frames()) {
    for (const selector of ACCEPT_SELECTORS) {
      const button = frame.locator(selector).first();
      if (await button.isVisible().catch(() => false)) {
        if (await button.click({ timeout: 3_000 }).then(() => true, () => false)) return true;
      }
    }
  }
  for (const frame of page.frames()) {
    for (const role of ["button", "link"] as const) {
      const button = frame.getByRole(role, { name: ACCEPT_TEXT }).first();
      if (await button.isVisible().catch(() => false)) {
        if (await button.click({ timeout: 3_000 }).then(() => true, () => false)) return true;
      }
    }
  }
  return false;
}

async function settle(page: Page, extraMs: number) {
  await page.waitForLoadState("load", { timeout: 10_000 }).catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(extraMs);
}

// --------------------------------------------------------------------------- helpers

function humanDuration(expires: number): string {
  if (!expires || expires < 0) return "Session";
  const seconds = Math.max(0, Math.round(expires - Date.now() / 1000));
  const h = 3600, d = 86_400;
  if (seconds < 2 * h) return `${Math.max(1, Math.round(seconds / 60))} minutes`;
  if (seconds < 2 * d) return `${Math.round(seconds / h)} hours`;
  if (seconds < 60 * d) return `${Math.round(seconds / d)} days`;
  if (seconds < 730 * d) return `${Math.round(seconds / (30 * d))} months`;
  return `${Math.round(seconds / (365 * d))} years`;
}

function isBlockedBrowserHost(hostname: string): boolean {
  if (isForbiddenHostname(hostname)) return true;
  const host = hostname.replace(/^\[|\]$/g, "");
  return isIP(host) !== 0 && !isPublicIpAddress(host);
}

// --------------------------------------------------------------------------- scan

let running = 0;
const MAX_CONCURRENT = Math.max(1, Number(process.env.COOKIE_SCANNER_MAX_CONCURRENT ?? 2));
export const browserScanSlotsFree = () => running < MAX_CONCURRENT;

// --------------------------------------------------------------------------- the scan itself

const REJECT_SELECTORS = [
  "#onetrust-reject-all-handler", ".ot-pc-refuse-all-handler", "#CybotCookiebotDialogBodyButtonDecline", "#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll",
  ".cky-btn-reject", "#didomi-notice-disagree-button", ".cmplz-deny", ".cc-deny", "[data-testid='uc-deny-all-button']", "button.sp_choice_type_13", "#wt-cli-reject-btn",
];
const REJECT_TEXT = /^\s*(reject|reject all|reject all cookies|reject non-essential|reject optional|decline|decline all|decline cookies|deny|deny all|refuse|refuse all|only necessary|necessary only|only essential|essential only|use necessary cookies only|withdraw|withdraw consent|opt out)\s*$/i;
const SETTINGS_SELECTORS = ["#ot-sdk-btn", ".ot-sdk-show-settings", "#CookiebotWidget", ".cky-btn-revisit", "#cmplz-manage-consent", "[data-cookie-settings]", "[data-consentos-open]", ".consentos-manage", "a[href='#cookie-settings']"];
const SETTINGS_TEXT = /(cookie (settings|preferences|choices)|manage (cookies|consent|preferences)|privacy (settings|choices)|change (my )?consent|your privacy choices)/i;

/** Opens the preference screen of the visitor's consent tool again and refuses everything, the way a visitor withdrawing consent would. */
async function withdrawConsent(page: Page): Promise<string | null> {
  // The ANTIMORA SDK has a withdraw call of its own.
  const sdk = await page.evaluate(`(async () => { const c = window.ConsentOS; if (c && typeof c.withdrawConsent === "function") { try { await c.withdrawConsent(); return true; } catch (e) { return false; } } return false; })()`).catch(() => false);
  if (sdk) return "ANTIMORA SDK withdrawConsent()";
  // Other consent tools: reopen their preference screen through their own page API, or by clicking their "cookie settings" link.
  const opened = await page.evaluate(`(() => { const w = window; try {
    if (w.OneTrust && w.OneTrust.ToggleInfoDisplay) { w.OneTrust.ToggleInfoDisplay(); return "OneTrust"; }
    if (w.Cookiebot && w.Cookiebot.renew) { w.Cookiebot.renew(); return "Cookiebot"; }
    if (w.Didomi && w.Didomi.preferences && w.Didomi.preferences.show) { w.Didomi.preferences.show(); return "Didomi"; }
    if (w.UC_UI && w.UC_UI.showFirstLayer) { w.UC_UI.showFirstLayer(); return "Usercentrics"; }
    if (w.cookieyes && w.cookieyes.showSettings) { w.cookieyes.showSettings(); return "CookieYes"; }
  } catch (e) {} return null; })()`).catch(() => null) as string | null;
  let how = opened;
  if (!how) {
    for (const frame of page.frames()) {
      for (const sel of SETTINGS_SELECTORS) {
        const el = frame.locator(sel).first();
        if (await el.isVisible().catch(() => false) && await el.click({ timeout: 2_500 }).then(() => true, () => false)) { how = `settings link ${sel}`; break; }
      }
      if (how) break;
    }
  }
  if (!how) {
    for (const role of ["button", "link"] as const) {
      const el = page.getByRole(role, { name: SETTINGS_TEXT }).first();
      if (await el.isVisible().catch(() => false) && await el.click({ timeout: 2_500 }).then(() => true, () => false)) { how = "settings link by its text"; break; }
    }
  }
  if (!how) return null;
  await page.waitForTimeout(1_000);
  for (const frame of page.frames()) {
    for (const sel of REJECT_SELECTORS) {
      const el = frame.locator(sel).first();
      if (await el.isVisible().catch(() => false) && await el.click({ timeout: 2_500 }).then(() => true, () => false)) return `${how}, then ${sel}`;
    }
  }
  for (const frame of page.frames()) {
    for (const role of ["button", "link"] as const) {
      const el = frame.getByRole(role, { name: REJECT_TEXT }).first();
      if (await el.isVisible().catch(() => false) && await el.click({ timeout: 2_500 }).then(() => true, () => false)) return `${how}, then refuse`;
    }
  }
  return null;
}

/**
 * Drives one scan in an already-open browser page: load the home page, accept the banner, visit a few more pages, then
 * (optionally) withdraw consent and look at what is still there. Kept free of the network protections, which belong to the
 * caller, so it can be tested against a local site.
 */
export async function driveScan(page: Page, context: import("playwright-core").BrowserContext, targetUrl: string,
  opts: { extraPages: number; withdraw: boolean; deadline: number }): Promise<Omit<BrowserScanResult, "blockedRequests">> {
  page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));
  const requests: { url: string; type: string }[] = [];
  page.on("request", (r) => { if (requests.length < 3000) requests.push({ url: r.url(), type: r.resourceType() }); });

  const response = await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  if (!response) throw new Error("The website did not respond.");
  if (response.status() >= 400) throw new Error(`Website returned HTTP ${response.status()}.`);
  await settle(page, 2_000);

  const storageNow = async (): Promise<string[]> => {
    const keys = await page.evaluate(`(() => { const o = []; for (const st of [window.localStorage, window.sessionStorage]) { try { for (let i = 0; i < st.length; i++) o.push(st.key(i)); } catch (e) {} } return o; })()`).catch(() => []) as string[];
    return keys.slice(0, 300);
  };
  const heldScripts = async () => new Set(await page.evaluate(
    `Array.from(document.scripts).filter((s) => s.src && s.type && !/^(text|application)\\/(x-)?(java|ecma)script$|^module$/i.test(s.type.trim())).map((s) => s.src)`,
  ).catch(() => [] as string[]) as string[]);

  const trackers = new Map<string, ScannedTracker>();
  const noteTrackers = (reqs: { url: string; type: string }[], keys: string[], phase: ScanPhase, into: Map<string, ScannedTracker>, held: Set<string>) => {
    for (const r of reqs) {
      const t = matchTracker(r.url);
      if (!t || (r.type === "script" && held.has(r.url))) continue;   // a script a consent tool held back never ran
      let host = ""; try { host = new URL(r.url).hostname; } catch { continue; }
      const kind = r.type === "image" || r.type === "ping" || r.type === "beacon" ? "PIXEL" : "REQUEST";
      const k = `${kind}|${t.vendor}|${host}`;
      const had = into.get(k);
      if (!had || (had.phase === "POST_CONSENT" && phase === "PRE_CONSENT")) into.set(k, { kind, name: t.vendor, host, vendor: t.vendor, category: t.category, phase });
    }
    for (const key of keys) {
      const t = matchStorageKey(key);
      if (!t) continue;
      const k = `STORAGE|${key}|`;
      if (!into.has(k) || (into.get(k)!.phase === "POST_CONSENT" && phase === "PRE_CONSENT")) into.set(k, { kind: "STORAGE", name: key.slice(0, 200), host: "", vendor: t.vendor, category: t.category, phase });
    }
  };

  const preRequests = requests.length;
  const before = await context.cookies();
  noteTrackers(requests.slice(0, preRequests), await storageNow(), "PRE_CONSENT", trackers, await heldScripts());
  const accepted = await clickAccept(page);
  if (accepted) await settle(page, 3_000);
  let after = accepted ? await context.cookies() : before;
  const phaseOfLater: ScanPhase = accepted ? "POST_CONSENT" : "PRE_CONSENT";
  noteTrackers(requests.slice(preRequests), await storageNow(), phaseOfLater, trackers, new Set());

  // Other parts of a site (login, cart, blog) often set cookies the home page does not: open a few of them as well.
  let pagesScanned = 1;
  const home = page.url();
  if (opts.extraPages > 0) {
    const hrefs = await page.$$eval("a[href]", (as) => as.slice(0, 300).map((a) => String((a as unknown as { href?: string }).href ?? ""))).catch(() => [] as string[]);
    const started = Date.now();
    for (const url of pickExtraPages(hrefs, home, opts.extraPages)) {
      if (Date.now() - started > 30_000 || Date.now() > opts.deadline - 25_000) break;
      const mark = requests.length;
      const ok = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 }).then((r) => !!r && r.status() < 400, () => false);
      if (!ok) continue;
      await settle(page, 1_200);
      pagesScanned++;
      noteTrackers(requests.slice(mark), await storageNow(), phaseOfLater, trackers, new Set());
    }
    if (pagesScanned > 1) after = await context.cookies();
  }

  const key = (c: { name: string; domain: string; path: string }) => `${c.name}\u0000${c.domain.replace(/^\./, "").toLowerCase()}\u0000${c.path}`;
  const preKeys = new Set(before.map(key));
  const seen = new Map<string, ScannedCookie>();
  for (const c of [...before, ...after]) {
    const k = key(c);
    if (seen.has(k) || seen.size >= MAX_COOKIES) continue;
    seen.set(k, {
      name: c.name.slice(0, 256),
      domain: c.domain.replace(/^\./, "").toLowerCase().slice(0, 255),
      path: (c.path || "/").slice(0, 512),
      secure: c.secure,
      httpOnly: c.httpOnly,
      sameSite: c.sameSite ?? null,
      duration: humanDuration(c.expires),
      // With no banner to accept, nothing the site sets on any page was agreed to.
      phase: preKeys.has(k) || !accepted ? "PRE_CONSENT" : "POST_CONSENT",
    });
  }

  // Withdrawal test: take consent back, load the home page again, and see what the site sets or loads now.
  let withdrawal: WithdrawalOutcome = { status: "NOT_RUN", method: null, cookiesAfter: [], trackersAfter: [] };
  if (accepted && opts.withdraw && Date.now() < opts.deadline - 12_000) {
    await page.goto(home, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => undefined);
    await settle(page, 1_000);
    const method = await withdrawConsent(page);
    if (!method) {
      withdrawal = { status: "NO_CONTROL", method: null, cookiesAfter: [], trackersAfter: [] };
    } else {
      await settle(page, 2_000);
      const mark = requests.length;
      await page.goto(home, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => undefined);
      await settle(page, 2_500);
      const later = new Map<string, ScannedTracker>();
      noteTrackers(requests.slice(mark), await storageNow(), "POST_CONSENT", later, await heldScripts());
      withdrawal = {
        status: "WITHDRAWN", method,
        cookiesAfter: (await context.cookies()).map((c) => ({ name: c.name.slice(0, 256), domain: c.domain.replace(/^\./, "").toLowerCase().slice(0, 255) })).slice(0, MAX_COOKIES),
        trackersAfter: [...later.values()].slice(0, 100),
      };
    }
  }

  return { cookies: [...seen.values()], consentAction: accepted ? "ACCEPTED" : "NO_BANNER_FOUND", finalUrl: home, pagesScanned, trackers: [...trackers.values()].slice(0, 200), withdrawal };
}

/** Extra pages to open after the home page: 4 normally, 2 on a small server. */
export const defaultExtraPages = () => (lowMemoryMode() ? 2 : 4);

export async function runBrowserScan(targetUrl: string, opts: { extraPages?: number; withdraw?: boolean } = {}): Promise<BrowserScanResult> {
  const pw = await loadPlaywright();
  const executablePath = pw ? chromiumPath(pw) : null;
  if (!pw || !executablePath) throw new Error("Browser scanner is not installed.");

  running++;
  const proxy = await startEgressProxy();
  const state: { browser: import("playwright-core").Browser | null } = { browser: null };
  let blockedInBrowser = 0;
  const work = (async (): Promise<BrowserScanResult> => {
    const browser = (state.browser = await pw.chromium.launch({
      headless: true,
      executablePath,
      proxy: { server: `http://127.0.0.1:${proxy.port}`, bypass: "<-loopback>", username: proxy.username, password: proxy.password },
      args: chromiumArgs(),
    }));
    const context = await browser.newContext({
      serviceWorkers: "block",
      acceptDownloads: false,
      viewport: { width: 1366, height: 900 },
      ignoreHTTPSErrors: false,
    });
    // Defence in depth: the proxy already refuses these, but never let the browser try.
    await context.route("**/*", (route) => {
      let host = "";
      try { host = new URL(route.request().url()).hostname; } catch { /* data:, blob: */ }
      if (host && isBlockedBrowserHost(host)) { blockedInBrowser++; return route.abort("blockedbyclient"); }
      return route.continue();
    });
    const page = await context.newPage();
    const result = await driveScan(page, context, targetUrl, { extraPages: opts.extraPages ?? 0, withdraw: opts.withdraw ?? false, deadline: Date.now() + SCAN_BUDGET_MS - 8_000 });
    return { ...result, blockedRequests: proxy.blocked() + blockedInBrowser };
  })();

  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Browser scan timed out.")), SCAN_BUDGET_MS); }),
    ]);
  } finally {
    clearTimeout(timer);
    // If the scan timed out while Chromium was still starting, close it as soon as it exists.
    void work.catch(() => undefined).finally(() => state.browser?.close().catch(() => undefined));
    await state.browser?.close().catch(() => undefined);
    await proxy.close();
    running--;
  }
}

/** Shared with the whole-site auditor (site-auditor.ts): same proxy, hardening and concurrency slots. */
export const scannerInternals = {
  startEgressProxy, loadPlaywright, chromiumPath, chromiumArgs, lowMemoryMode, auditPageLimit, clickAccept, settle, humanDuration, isBlockedBrowserHost,
  slotFree: () => running < MAX_CONCURRENT,
  takeSlot: (): boolean => { if (running >= MAX_CONCURRENT) return false; running++; return true; },
  releaseSlot: () => { running = Math.max(0, running - 1); },
};
