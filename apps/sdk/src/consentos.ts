import { applyPlatformConsent } from "./platform-bridge.js";
import { consentModeDefaults, consentModeUpdate, sendConsentMode } from "./consent-mode.js";
import { cookieDeletionStrings, presentCookieNames } from "./cookie-cleanup.js";
import { newest, readShared, SHARED_COOKIE, writeShared } from "./shared-consent.js";
import { buttonStyle, containerStyle, designFor, detectRegion, enabledLanguages, impliedConsent, LANGUAGE_NAMES, pickLanguage, pickVariant, ruleFor, textsFor, withVariant, type BannerSettings, type Region, type RegionRule, type Texts } from "./banner.js";

export type CookieCategory = "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING";
export interface ConsentOSOptions {
  websiteKey: string;
  apiBase?: string;
  categoryPurposeMap: Partial<Record<CookieCategory, string>>;
  privacyUrl?: string;
  storageKey?: string;
  /** Remember the visitor's choice on every subdomain of your domain (www, shop, app) with one first-party cookie. Default false. */
  shareAcrossSubdomains?: boolean;
  autoShow?: boolean;
  /** Send Google Consent Mode v2 signals ("default" at start-up, "update" on every choice). Default false. */
  googleConsentMode?: boolean;
  /** Delete cookies of categories that are not allowed, using the website's cookie inventory. Default true. */
  cleanupCookies?: boolean;
  /** Extra cookie name patterns to delete per category, e.g. { ANALYTICS: [/^_ga/] }. */
  cookiePatterns?: Partial<Record<CookieCategory, RegExp[]>>;
  /** Activate <script type="text/plain" data-consentos-category> and <iframe data-consentos-src> elements. Default true. */
  blockElements?: boolean;
  /** Banner settings published in ConsentOS: rules by region, languages, design. */
  banner?: BannerSettings;
  /** Banner language to use (otherwise the browser's language). */
  language?: string;
  /** Preview in the ConsentOS app: nothing is recorded. */
  preview?: boolean;
  /** Send anonymous banner counters (views and clicks; no cookies, no IDs). Default true. */
  analytics?: boolean;
}

/** A cookie from the website's ConsentOS inventory (what the cookie scanner found). */
export type PublicCookie = {
  name: string;
  domain: string;
  path: string;
  category: CookieCategory | "NECESSARY" | "UNCLASSIFIED";
  provider: string | null;
  purpose: string;
  duration: string | null;
};
type Purpose = { key: string; name: string; description: string; isEssential: boolean; version: number; text?: string };
type Config = { website: { name: string }; purposes: Purpose[] };
type Decision = { purpose: string; action: "grant" | "deny" | "withdraw" };
type Stored = { subjectRef: string; categories: Record<CookieCategory, boolean>; savedAt: string; versions?: Record<string, number> };
type Listener = (state: Stored | null) => void;

const VERSION = "0.4.0";
const CATEGORIES: CookieCategory[] = ["FUNCTIONAL", "ANALYTICS", "ADVERTISING"];
const LABEL: Record<CookieCategory | "NECESSARY" | "UNCLASSIFIED", string> = {
  NECESSARY: "Necessary", FUNCTIONAL: "Functional", ANALYTICS: "Analytics", ADVERTISING: "Advertising", UNCLASSIFIED: "Other",
};
const NONE: Record<CookieCategory, boolean> = { FUNCTIONAL: false, ANALYTICS: false, ADVERTISING: false };
const isCategory = (value: string | undefined): value is CookieCategory => !!value && (CATEGORIES as string[]).includes(value);
const randomSubject = () => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

/**
 * ConsentOS browser SDK. It deliberately loads no third-party scripts itself. Optional scripts are
 * only run once their category is allowed: register them with registerScript(), or mark them up as
 * <script type="text/plain" data-consentos-category="ANALYTICS">. Iframes written as
 * <iframe data-consentos-src="..." data-consentos-category="ADVERTISING"> get a placeholder.
 */
export class ConsentOSClient {
  private config?: Config;
  private state: Stored | null = null;
  private listeners = new Set<Listener>();
  private deferred: Array<{ category: CookieCategory; src: string; id?: string }> = [];
  private options!: ConsentOSOptions;
  private root: HTMLElement | undefined;
  private cookieList: PublicCookie[] | null = null;
  private observer?: MutationObserver;
  private placeholders = new WeakMap<HTMLIFrameElement, HTMLElement>();
  private scanQueued = false;
  private region: Region = "OTHER";
  private rule!: RegionRule;
  /** Opt-out and notice regions: what is on before the visitor chooses (null = nothing, opt-in). */
  private implied: Record<CookieCategory, boolean> | null = null;
  private lang = "en";
  private variant: "A" | "B" = "A";
  private abTest = "";
  private viewSent = false;

  async init(options: ConsentOSOptions): Promise<void> {
    if (!options.websiteKey || !/^[A-Za-z0-9_-]{8,120}$/.test(options.websiteKey)) throw new Error("A valid public website key is required.");
    this.options = { apiBase: "https://api.consentos.example/public/v1", autoShow: true, storageKey: "consentos:visitor", cleanupCookies: true, blockElements: true, ...options };
    this.state = this.readStored();
    this.region = detectRegion();
    this.rule = ruleFor(this.options.banner, this.region);
    this.implied = this.state ? null : impliedConsent(this.rule);
    let savedLang: string | null = null;
    try { savedLang = localStorage.getItem("consentos:lang"); } catch { /* none */ }
    this.lang = pickLanguage(this.options.banner, this.rule, this.options.language ?? savedLang);
    // A/B test: version B changes only the look and wording, never the rules.
    const ab = this.options.preview ? { variant: "A" as const, test: "" } : pickVariant(this.options.banner);
    this.variant = ab.variant; this.abTest = ab.test;
    const shown = withVariant(this.options.banner, ab.variant);
    if (shown) this.options = { ...this.options, banner: shown };
    // Consent Mode defaults must be in place before Google tags run, so send them before any network call.
    if (this.options.googleConsentMode) {
      sendConsentMode(window as never, "default", consentModeDefaults());
      const current = this.state?.categories ?? this.implied;
      if (current) sendConsentMode(window as never, "update", consentModeUpdate(current));
    }
    if (this.options.blockElements) this.watchElements();

    const url = `${this.base()}/config`;
    const response = await fetch(url, { credentials: "omit", headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`ANTIMORA configuration request failed (${response.status}).`);
    this.config = await response.json() as Config;

    if (this.state || this.implied) this.applyDeferred();
    if (this.options.cleanupCookies) void this.loadCookies().then(() => this.cleanupCookies()).catch(() => undefined);
    const quietNotice = !this.state && !!this.implied && this.noticeSeen() && !this.options.preview;
    if ((!this.state || this.needsReconsent()) && this.options.autoShow && !quietNotice) this.showBanner();
  }

  getConsent(): Stored | null { return this.state; }
  /** True when the visitor allowed this category. */
  hasConsent(category: CookieCategory): boolean { return (this.state?.categories ?? this.implied)?.[category] === true; }
  on(_event: "consentChanged", callback: Listener): () => void { this.listeners.add(callback); return () => this.listeners.delete(callback); }
  private emit() { for (const listener of this.listeners) listener(this.state); }
  private base() { return `${this.options.apiBase!.replace(/\/$/, "")}/w/${encodeURIComponent(this.options.websiteKey)}`; }

  registerScript(input: { category: CookieCategory; src: string; id?: string }): void {
    const url = new URL(input.src, location.href);
    if (url.protocol !== "https:" && url.origin !== location.origin) throw new Error("Optional scripts must use HTTPS.");
    if (this.deferred.some((s) => s.src === url.href)) return;
    this.deferred.push({ ...input, src: url.href });
    if (this.hasConsent(input.category)) this.loadScript(this.deferred[this.deferred.length - 1]!);
  }

  private loadScript(script: { category: CookieCategory; src: string; id?: string }) {
    if (Array.from(document.scripts).some((node) => node.dataset.consentosSrc === script.src)) return;
    const node = document.createElement("script");
    node.src = script.src;
    node.async = true;
    node.dataset.consentosSrc = script.src;
    if (script.id) node.id = script.id;
    document.head.append(node);
  }

  private applyDeferred() {
    for (const script of this.deferred) if (this.hasConsent(script.category)) this.loadScript(script);
    this.activateElements();
  }

  // ------------------------------------------------------------------ declarative blocking

  private watchElements() {
    this.activateElements();
    if (typeof MutationObserver === "undefined" || this.observer) return;
    this.observer = new MutationObserver(() => {
      if (this.scanQueued) return;
      this.scanQueued = true;
      queueMicrotask(() => { this.scanQueued = false; this.activateElements(); });
    });
    this.observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  /** Runs allowed <script type="text/plain"> tags and loads allowed iframes; shows placeholders for the rest. */
  private activateElements() {
    if (!this.options?.blockElements || typeof document === "undefined") return;
    document.querySelectorAll<HTMLScriptElement>('script[type="text/plain"][data-consentos-category]:not([data-consentos-activated])').forEach((placeholder) => {
      const category = placeholder.dataset.consentosCategory;
      if (!isCategory(category) || !this.hasConsent(category)) return;
      const script = document.createElement("script");
      for (const attr of Array.from(placeholder.attributes)) {
        if (attr.name === "type" || attr.name.startsWith("data-consentos")) continue;
        script.setAttribute(attr.name, attr.value);
      }
      const type = placeholder.dataset.consentosType;
      if (type) script.type = type;
      if (!placeholder.src) script.textContent = placeholder.textContent;
      placeholder.dataset.consentosActivated = "true";
      placeholder.after(script);
    });
    document.querySelectorAll<HTMLIFrameElement>("iframe[data-consentos-src][data-consentos-category]").forEach((frame) => {
      const category = frame.dataset.consentosCategory;
      if (!isCategory(category)) return;
      const existing = this.placeholders.get(frame);
      if (this.hasConsent(category)) {
        existing?.remove();
        this.placeholders.delete(frame);
        frame.style.removeProperty("display");
        let src: URL | null = null;
        try { src = new URL(frame.dataset.consentosSrc!, location.href); } catch { /* invalid URL: leave blocked */ }
        if (src && (src.protocol === "https:" || src.origin === location.origin) && frame.src !== src.href) frame.src = src.href;
        return;
      }
      if (existing) return;
      frame.style.display = "none";
      const box = document.createElement("div");
      box.dataset.consentosPlaceholder = category;
      box.style.cssText = `display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;padding:20px;background:#f1f5f9;color:#0f172a;border:1px dashed #94a3b8;border-radius:12px;font:14px/1.5 system-ui;min-height:${Math.max(120, Number(frame.getAttribute("height")) || 200)}px;width:${frame.getAttribute("width") ? `${Number(frame.getAttribute("width"))}px` : "100%"};max-width:100%;box-sizing:border-box`;
      const text = document.createElement("p");
      text.style.margin = "0";
      text.textContent = frame.dataset.consentosText ?? `This content is blocked because it uses ${LABEL[category].toLowerCase()} cookies.`;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `Allow ${LABEL[category].toLowerCase()} cookies and load`;
      button.style.cssText = "padding:8px 12px;border-radius:8px;border:0;background:#2563eb;color:#fff;cursor:pointer";
      button.addEventListener("click", () => void this.allowCategory(category).catch(console.error));
      box.append(text, button);
      frame.before(box);
      this.placeholders.set(frame, box);
    });
  }

  // ------------------------------------------------------------------ cookie cleanup + policy

  /** The website's cookie list from ConsentOS (what the scanner found), cached for the page. */
  async getCookies(): Promise<PublicCookie[]> { return this.loadCookies(); }

  private async loadCookies(): Promise<PublicCookie[]> {
    if (this.cookieList) return this.cookieList;
    const response = await fetch(`${this.base()}/cookies`, { credentials: "omit", headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`ANTIMORA cookie list request failed (${response.status}).`);
    const body = await response.json() as { cookies?: PublicCookie[] };
    this.cookieList = Array.isArray(body.cookies) ? body.cookies : [];
    return this.cookieList;
  }

  /** Deletes readable cookies of every category the visitor has not allowed. HttpOnly cookies cannot be removed by a script. */
  private cleanupCookies() {
    if (!this.options.cleanupCookies || typeof document === "undefined") return;
    const present = presentCookieNames(document.cookie);
    present.delete(SHARED_COOKIE); // the shared record of the choice is never cleaned up as a tracker
    if (!present.size) return;
    const remove = (name: string, cookie?: PublicCookie) => {
      for (const assignment of cookieDeletionStrings(name, {
        hostname: location.hostname, cookieDomain: cookie?.domain, cookiePath: cookie?.path, currentPath: location.pathname, secure: location.protocol === "https:",
      })) document.cookie = assignment;
    };
    for (const cookie of this.cookieList ?? []) {
      if (isCategory(cookie.category) && !this.hasConsent(cookie.category) && present.has(cookie.name)) remove(cookie.name, cookie);
    }
    for (const category of CATEGORIES) {
      if (this.hasConsent(category)) continue;
      const patterns = this.options.cookiePatterns?.[category] ?? [];
      for (const name of present) if (patterns.some((p) => p.test(name))) remove(name);
    }
  }

  /** Renders the website's cookie list as a table, grouped by category, for a cookie policy page. */
  async renderCookieTable(target: HTMLElement | string): Promise<void> {
    const host = typeof target === "string" ? document.querySelector<HTMLElement>(target) : target;
    if (!host) throw new Error("Cookie table target element not found.");
    const cookies = await this.loadCookies();
    const order: PublicCookie["category"][] = ["NECESSARY", "FUNCTIONAL", "ANALYTICS", "ADVERTISING", "UNCLASSIFIED"];
    const wrap = document.createElement("div");
    wrap.className = "consentos-cookie-table";
    for (const category of order) {
      const rows = cookies.filter((c) => c.category === category);
      if (!rows.length) continue;
      const heading = document.createElement("h3");
      heading.textContent = `${LABEL[category]} cookies (${rows.length})`;
      const table = document.createElement("table");
      table.style.cssText = "width:100%;border-collapse:collapse;margin:0 0 20px;font-size:14px";
      const head = table.createTHead().insertRow();
      for (const title of ["Cookie", "Provider", "Purpose", "Duration"]) {
        const th = document.createElement("th");
        th.textContent = title;
        th.style.cssText = "text-align:left;border-bottom:2px solid #cbd5e1;padding:6px 8px";
        head.append(th);
      }
      const body = table.createTBody();
      for (const c of rows) {
        const tr = body.insertRow();
        for (const value of [c.name, c.provider ?? (c.domain || "-"), c.purpose || "-", c.duration ?? "-"]) {
          const td = tr.insertCell();
          td.textContent = value;
          td.style.cssText = "border-bottom:1px solid #e2e8f0;padding:6px 8px;vertical-align:top";
        }
      }
      wrap.append(heading, table);
    }
    if (!wrap.childElementCount) {
      const p = document.createElement("p");
      p.textContent = "No cookies have been recorded for this website yet.";
      wrap.append(p);
    }
    host.replaceChildren(wrap);
  }

  // ------------------------------------------------------------------ consent

  private readStored(): Stored | null {
    let local: Stored | null = null;
    try { const raw = localStorage.getItem(this.options.storageKey!); local = raw ? JSON.parse(raw) as Stored : null; } catch { local = null; }
    if (!this.options.shareAcrossSubdomains) return local;
    // The newest of this site's copy and the one shared with the other subdomains wins, so a withdrawal anywhere holds everywhere.
    const shared = readShared(document.cookie) as Stored | null;
    const best = newest(local, shared);
    if (best && best !== local) { try { localStorage.setItem(this.options.storageKey!, JSON.stringify(best)); } catch { /* shared copy still applies */ } }
    return best;
  }

  /** The text of a mapped purpose was republished since the visitor decided: ask again. */
  private needsReconsent(): boolean {
    if (!this.state?.versions || !this.config) return false;
    for (const purpose of Object.values(this.options.categoryPurposeMap)) {
      if (!purpose) continue;
      const current = this.config.purposes.find((p) => p.key === purpose);
      if (current && this.state.versions[purpose] !== current.version) return true;
    }
    return false;
  }

  private mappedVersions(): Record<string, number> {
    const versions: Record<string, number> = {};
    for (const purpose of Object.values(this.options.categoryPurposeMap)) {
      const p = purpose && this.config?.purposes.find((x) => x.key === purpose);
      if (p) versions[p.key] = p.version;
    }
    return versions;
  }

  private async save(categories: Record<CookieCategory, boolean>, method: "banner" | "preference_center") {
    if (!this.config) throw new Error("ANTIMORA has not been initialized.");
    if (this.options.preview) {  // preview in the ConsentOS app: apply locally, record nothing
      this.root?.remove(); this.root = undefined;
      this.commit({ subjectRef: "preview", categories, savedAt: new Date().toISOString() });
      return;
    }
    const previous = this.state ?? this.readStored();
    const subjectRef = previous?.subjectRef ?? randomSubject();
    const map = this.options.categoryPurposeMap;
    const decisions: Decision[] = [];
    for (const [category, purpose] of Object.entries(map) as [CookieCategory, string][]) {
      if (!purpose) continue;
      const exists = this.config.purposes.some((p) => p.key === purpose && !p.isEssential);
      if (!exists) throw new Error(`Configured purpose '${purpose}' is missing or essential in ANTIMORA.`);
      // Turning off something that was allowed is a withdrawal, not a first refusal.
      decisions.push({ purpose, action: categories[category] ? "grant" : previous?.categories[category] ? "withdraw" : "deny" });
    }
    if (!decisions.length) throw new Error("Map at least one optional category to an ANTIMORA purpose.");
    const response = await fetch(`${this.base()}/consents`, {
      method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subjectRef, decisions, method, sdkVersion: VERSION }),
    });
    if (!response.ok) throw new Error(`Consent could not be recorded (${response.status}).`);
    this.commit({ subjectRef, categories, savedAt: new Date().toISOString(), versions: this.mappedVersions() });
    this.root?.remove(); this.root = undefined;
  }

  /** Stores the new state and applies it everywhere: scripts, iframes, Consent Mode, cookie cleanup, listeners. */
  private commit(state: Stored) {
    this.state = state;
    try { localStorage.setItem(this.options.storageKey!, JSON.stringify(this.state)); } catch { /* server-side consent is still recorded */ }
    if (this.options.shareAcrossSubdomains) writeShared(state, location.hostname, { get: () => document.cookie, set: (v) => { document.cookie = v; } }, location.protocol === "https:");
    if (this.options.googleConsentMode) sendConsentMode(window as never, "update", consentModeUpdate(state.categories));
    if (!this.options.preview) applyPlatformConsent(window as never, state.categories);
    this.applyDeferred();
    if (this.options.cleanupCookies) {
      this.cleanupCookies();
      if (!this.cookieList) void this.loadCookies().then(() => this.cleanupCookies()).catch(() => undefined);
    }
    this.emit();
  }

  acceptAll() { return this.save({ FUNCTIONAL: true, ANALYTICS: true, ADVERTISING: true }, "banner"); }
  rejectAll() { return this.save({ ...NONE }, "banner"); }
  updatePreferences(categories: Record<CookieCategory, boolean>) { return this.save(categories, "preference_center"); }
  /** Allows one more category, keeping the others as they are (used by iframe placeholders). */
  allowCategory(category: CookieCategory) { return this.save({ ...NONE, ...(this.state?.categories ?? {}), [category]: true }, "preference_center"); }
  openPreferences() { this.root?.remove(); this.root = undefined; this.showBanner(); this.showPreferenceControls(); }
  async withdrawConsent() {
    if (!this.config || !this.state) return;
    const decisions = Object.values(this.options.categoryPurposeMap).filter(Boolean).map((purpose) => ({ purpose: purpose!, action: "withdraw" as const }));
    const response = await fetch(`${this.base()}/consents`, {
      method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subjectRef: this.state.subjectRef, decisions, method: "preference_center", sdkVersion: VERSION }),
    });
    if (!response.ok) throw new Error(`Consent withdrawal failed (${response.status}).`);
    this.commit({ ...this.state, categories: { ...NONE }, savedAt: new Date().toISOString(), versions: this.mappedVersions() });
  }

  // ------------------------------------------------------------------ banner

  /** Where the visitor is and which rule applies (see banner.ts). */
  getRegion(): { region: Region; mode: RegionRule["mode"]; language: string } { return { region: this.region, mode: this.rule.mode, language: this.lang }; }
  /** Opt-out regions: keep everything except the sale/sharing of personal data (advertising). */
  optOutOfSale() { return this.save({ FUNCTIONAL: true, ANALYTICS: true, ADVERTISING: false }, "banner"); }
  private texts(): Texts { return textsFor(this.options.banner, this.lang, this.config?.website.name ?? ""); }
  private noticeSeen(): boolean { try { return localStorage.getItem("consentos:notice") === "1"; } catch { return false; } }
  private dismissNotice() { try { localStorage.setItem("consentos:notice", "1"); } catch { /* shown again next visit */ } this.root?.remove(); this.root = undefined; }

  /** Anonymous banner counters for analytics and A/B tests: no cookies, no visitor ID, the API stores day totals only. */
  private track(ev: "view" | "accept" | "reject" | "custom" | "optout" | "ok" | "prefs") {
    if (this.options.preview || this.options.analytics === false) return;
    if (ev === "view") { if (this.viewSent) return; this.viewSent = true; }
    const q = new URLSearchParams({ ev, v: this.variant, t: this.abTest, r: this.region, l: this.lang,
      m: this.state ? "RECONSENT" : this.rule.mode, p: location.pathname.slice(0, 120) });
    try { void fetch(`${this.base()}/e?${q.toString()}`, { mode: "no-cors", credentials: "omit", keepalive: true }).catch(() => undefined); } catch { /* ignore */ }
  }

  private frame(): HTMLElement {
    const d = designFor(this.options.banner);
    const root = document.createElement("section");
    root.setAttribute("aria-label", this.texts().preferences);
    root.setAttribute("role", "dialog");
    root.setAttribute("lang", this.lang);
    root.dataset.consentosBanner = "";
    root.dataset.consentosRegion = this.region;
    root.dataset.consentosMode = this.rule.mode;
    root.style.cssText = containerStyle(d);
    return root;
  }

  private footer(root: HTMLElement, rerender: () => void) {
    const t = this.texts(), d = designFor(this.options.banner);
    const row = document.createElement("div"); row.style.cssText = "display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-top:12px";
    if (this.options.privacyUrl) {
      const a = document.createElement("a"); a.href = this.options.privacyUrl; a.rel = "noopener noreferrer"; a.textContent = t.privacy;
      a.style.cssText = `color:${d.text};text-decoration:underline`; row.append(a);
    }
    const langs = enabledLanguages(this.options.banner);
    if (langs.length > 1) {
      const select = document.createElement("select");
      select.setAttribute("aria-label", t.language);
      select.style.cssText = `background:transparent;color:${d.text};border:1px solid ${d.border};border-radius:6px;padding:4px 6px;font:inherit`;
      for (const l of langs) { const o = document.createElement("option"); o.value = l; o.textContent = LANGUAGE_NAMES[l] ?? l; o.style.color = "#111"; select.append(o); }
      select.value = this.lang;
      select.addEventListener("change", () => {
        this.lang = select.value;
        try { localStorage.setItem("consentos:lang", this.lang); } catch { /* not remembered */ }
        rerender();
      });
      row.append(select);
    }
    if (row.childElementCount) root.append(row);
  }

  private showBanner() {
    if (this.root || !this.config) return;
    const t = this.texts(), d = designFor(this.options.banner);
    const root = this.frame();
    // A visitor who has chosen before always gets the full choice again when re-consent is needed.
    const mode = this.state ? "OPT_IN" : this.rule.mode;
    const title = document.createElement("h2"); title.textContent = t.title; title.style.cssText = "font-size:18px;font-weight:700;margin:0 0 8px;color:inherit";
    const copy = document.createElement("p");
    copy.textContent = this.state && this.needsReconsent() ? t.reconsent : mode === "OPT_OUT" ? t.optOutBody : mode === "NOTICE" ? t.noticeBody : t.body;
    copy.style.cssText = "margin:0 0 16px;opacity:.85";
    const actions = document.createElement("div"); actions.style.cssText = "display:flex;flex-wrap:wrap;gap:8px";
    const button = (label: string, fn: () => void, primary: boolean) => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.style.cssText = buttonStyle(d, primary);
      b.addEventListener("click", fn); actions.append(b);
    };
    if (mode === "OPT_IN") {
      button(t.accept, () => { this.track("accept"); void this.acceptAll().catch(console.error); }, true);
      // Refusing is as easy and as visible as accepting.
      if (this.rule.showReject) button(t.reject, () => { this.track("reject"); void this.rejectAll().catch(console.error); }, true);
      button(t.customize, () => { this.track("prefs"); this.showPreferenceControls(); }, false);
    } else {
      button(t.ok, () => { this.track("ok"); this.dismissNotice(); }, true);
      if (mode === "OPT_OUT") button(t.doNotSell, () => { this.track("optout"); void this.optOutOfSale().catch(console.error); }, false);
      button(t.customize, () => { this.track("prefs"); this.showPreferenceControls(); }, false);
    }
    root.append(title, copy, actions);
    this.footer(root, () => { this.root?.remove(); this.root = undefined; this.showBanner(); });
    document.body.append(root); this.root = root;
    this.track("view");
  }

  private showPreferenceControls() {
    if (!this.root) return;
    const t = this.texts(), d = designFor(this.options.banner);
    this.root.replaceChildren();
    const heading = document.createElement("h2"); heading.textContent = t.preferences; heading.style.cssText = "font-size:18px;font-weight:700;margin:0 0 12px;color:inherit"; this.root.append(heading);
    const values: Record<CookieCategory, boolean> = { FUNCTIONAL: this.hasConsent("FUNCTIONAL"), ANALYTICS: this.hasConsent("ANALYTICS"), ADVERTISING: this.hasConsent("ADVERTISING") };
    for (const category of CATEGORIES) {
      const purposeKey = this.options.categoryPurposeMap[category];
      if (!purposeKey) continue;
      const purpose = this.config?.purposes.find((p) => p.key === purposeKey);
      const label = document.createElement("label"); label.style.cssText = `display:flex;gap:10px;padding:8px 0;align-items:flex-start;border-top:1px solid ${d.border}`;
      const input = document.createElement("input"); input.type = "checkbox"; input.checked = values[category]; input.style.marginTop = "4px"; input.style.accentColor = d.accent;
      input.addEventListener("change", () => { values[category] = input.checked; });
      const text = document.createElement("span");
      const name = document.createElement("strong"); name.textContent = purpose?.name ?? LABEL[category];
      const desc = document.createElement("span"); desc.textContent = purpose?.description ? ` - ${purpose.description}` : ""; desc.style.opacity = ".8";
      text.append(name, desc);
      label.append(input, text); this.root.append(label);
    }
    const save = document.createElement("button"); save.type = "button"; save.textContent = t.save; save.style.cssText = `margin-top:12px;${buttonStyle(d, true)}`;
    save.addEventListener("click", () => { this.track("custom"); void this.updatePreferences(values).catch(console.error); }); this.root.append(save);
    this.footer(this.root, () => this.showPreferenceControls());
  }
}

export const ConsentOS = new ConsentOSClient();
