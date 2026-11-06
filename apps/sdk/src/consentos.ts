export type CookieCategory = "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING";
export interface ConsentOSOptions {
  websiteKey: string;
  apiBase?: string;
  categoryPurposeMap: Partial<Record<CookieCategory, string>>;
  privacyUrl?: string;
  storageKey?: string;
  autoShow?: boolean;
}
type Purpose = { key: string; name: string; description: string; isEssential: boolean; version: number };
type Config = { website: { name: string }; purposes: Purpose[] };
type Decision = { purpose: string; action: "grant" | "deny" | "withdraw" };
type Stored = { subjectRef: string; categories: Record<CookieCategory, boolean>; savedAt: string };
type Listener = (state: Stored | null) => void;

const VERSION = "0.3.0";
const randomSubject = () => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

/**
 * ConsentOS browser SDK. It deliberately loads no third-party scripts itself. Integrators must
 * register optional scripts with registerScript() so the SDK can enforce category consent.
 */
export class ConsentOSClient {
  private config?: Config;
  private state: Stored | null = null;
  private listeners = new Set<Listener>();
  private deferred: Array<{ category: CookieCategory; src: string; id?: string }> = [];
  private options!: ConsentOSOptions;
  private root?: HTMLElement;

  async init(options: ConsentOSOptions): Promise<void> {
    if (!options.websiteKey || !/^[A-Za-z0-9_-]{8,120}$/.test(options.websiteKey)) throw new Error("A valid public website key is required.");
    this.options = { apiBase: "https://api.consentos.example/public/v1", autoShow: true, storageKey: "consentos:visitor", ...options };
    const url = `${this.options.apiBase!.replace(/\/$/, "")}/w/${encodeURIComponent(options.websiteKey)}/config`;
    const response = await fetch(url, { credentials: "omit", headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`ConsentOS configuration request failed (${response.status}).`);
    this.config = await response.json() as Config;
    this.state = this.readStored();
    if (this.state) this.applyDeferred();
    else if (this.options.autoShow) this.showBanner();
  }

  getConsent(): Stored | null { return this.state; }
  on(_event: "consentChanged", callback: Listener): () => void { this.listeners.add(callback); return () => this.listeners.delete(callback); }
  private emit() { for (const listener of this.listeners) listener(this.state); }

  registerScript(input: { category: CookieCategory; src: string; id?: string }): void {
    const url = new URL(input.src, location.href);
    if (url.protocol !== "https:" && url.origin !== location.origin) throw new Error("Optional scripts must use HTTPS.");
    if (this.deferred.some((s) => s.src === url.href)) return;
    this.deferred.push({ ...input, src: url.href });
    if (this.state?.categories[input.category]) this.loadScript(this.deferred[this.deferred.length - 1]!);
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
    for (const script of this.deferred) if (this.state?.categories[script.category]) this.loadScript(script);
  }

  private readStored(): Stored | null {
    try { const raw = localStorage.getItem(this.options.storageKey!); return raw ? JSON.parse(raw) as Stored : null; }
    catch { return null; }
  }

  private async save(categories: Record<CookieCategory, boolean>, method: "banner" | "preference_center") {
    if (!this.config) throw new Error("ConsentOS has not been initialized.");
    const subjectRef = this.state?.subjectRef ?? this.readStored()?.subjectRef ?? randomSubject();
    const map = this.options.categoryPurposeMap;
    const decisions: Decision[] = [];
    for (const [category, purpose] of Object.entries(map) as [CookieCategory, string][]) {
      if (!purpose) continue;
      const exists = this.config.purposes.some((p) => p.key === purpose && !p.isEssential);
      if (!exists) throw new Error(`Configured purpose '${purpose}' is missing or essential in ConsentOS.`);
      decisions.push({ purpose, action: categories[category] ? "grant" : "deny" });
    }
    if (!decisions.length) throw new Error("Map at least one optional category to a ConsentOS purpose.");
    const response = await fetch(`${this.options.apiBase!.replace(/\/$/, "")}/w/${encodeURIComponent(this.options.websiteKey)}/consents`, {
      method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subjectRef, decisions, method, sdkVersion: VERSION }),
    });
    if (!response.ok) throw new Error(`Consent could not be recorded (${response.status}).`);
    this.state = { subjectRef, categories, savedAt: new Date().toISOString() };
    try { localStorage.setItem(this.options.storageKey!, JSON.stringify(this.state)); } catch { /* server-side consent is still recorded */ }
    this.root?.remove(); this.root = undefined;
    this.applyDeferred(); this.emit();
  }

  acceptAll() { return this.save({ FUNCTIONAL: true, ANALYTICS: true, ADVERTISING: true }, "banner"); }
  rejectAll() { return this.save({ FUNCTIONAL: false, ANALYTICS: false, ADVERTISING: false }, "banner"); }
  updatePreferences(categories: Record<CookieCategory, boolean>) { return this.save(categories, "preference_center"); }
  openPreferences() { this.showBanner(); }
  async withdrawConsent() {
    if (!this.config || !this.state) return;
    const decisions = Object.values(this.options.categoryPurposeMap).filter(Boolean).map((purpose) => ({ purpose: purpose!, action: "withdraw" as const }));
    const response = await fetch(`${this.options.apiBase!.replace(/\/$/, "")}/w/${encodeURIComponent(this.options.websiteKey)}/consents`, {
      method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subjectRef: this.state.subjectRef, decisions, method: "preference_center", sdkVersion: VERSION }),
    });
    if (!response.ok) throw new Error(`Consent withdrawal failed (${response.status}).`);
    this.state = { ...this.state, categories: { FUNCTIONAL: false, ANALYTICS: false, ADVERTISING: false }, savedAt: new Date().toISOString() };
    try { localStorage.setItem(this.options.storageKey!, JSON.stringify(this.state)); } catch { /* server-side consent is still recorded */ }
    this.emit();
  }

  private showBanner() {
    if (this.root || !this.config) return;
    const root = document.createElement("section");
    root.setAttribute("aria-label", "Cookie preferences");
    root.style.cssText = "position:fixed;z-index:2147483000;left:16px;right:16px;bottom:16px;max-width:720px;margin:auto;background:#101827;color:#fff;padding:22px;border:1px solid #334155;border-radius:16px;box-shadow:0 18px 60px #0006;font:14px/1.5 system-ui";
    const title = document.createElement("h2"); title.textContent = `${this.config.website.name} uses cookies`; title.style.cssText = "font-size:18px;font-weight:700;margin:0 0 8px";
    const copy = document.createElement("p"); copy.textContent = "Necessary cookies support core site functions. Choose whether to allow optional cookies."; copy.style.cssText = "margin:0 0 16px;color:#cbd5e1";
    const actions = document.createElement("div"); actions.style.cssText = "display:flex;flex-wrap:wrap;gap:8px";
    const button = (label: string, fn: () => void, primary = false) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.style.cssText = `padding:9px 13px;border-radius:8px;border:1px solid #64748b;background:${primary ? "#2563eb" : "#1e293b"};color:white;cursor:pointer`; b.addEventListener("click", fn); actions.append(b); };
    button("Accept all", () => void this.acceptAll().catch(console.error), true);
    button("Reject optional", () => void this.rejectAll().catch(console.error));
    button("Customize", () => this.showPreferenceControls());
    root.append(title, copy, actions);
    if (this.options.privacyUrl) { const a = document.createElement("a"); a.href = this.options.privacyUrl; a.rel = "noopener noreferrer"; a.textContent = "Privacy policy"; a.style.cssText = "display:inline-block;margin-top:12px;color:#93c5fd"; root.append(a); }
    document.body.append(root); this.root = root;
  }

  private showPreferenceControls() {
    if (!this.root) return;
    this.root.replaceChildren();
    const heading = document.createElement("h2"); heading.textContent = "Cookie preferences"; heading.style.cssText = "font-size:18px;font-weight:700;margin:0 0 12px"; this.root.append(heading);
    const values: Record<CookieCategory, boolean> = { FUNCTIONAL: Boolean(this.state?.categories.FUNCTIONAL), ANALYTICS: Boolean(this.state?.categories.ANALYTICS), ADVERTISING: Boolean(this.state?.categories.ADVERTISING) };
    for (const category of Object.keys(values) as CookieCategory[]) {
      const label = document.createElement("label"); label.style.cssText = "display:flex;gap:10px;padding:8px 0;align-items:center";
      const input = document.createElement("input"); input.type = "checkbox"; input.checked = Boolean(this.state?.categories[category]); input.addEventListener("change", () => values[category] = input.checked);
      label.append(input, document.createTextNode(category[0] + category.slice(1).toLowerCase())); this.root.append(label);
    }
    const save = document.createElement("button"); save.textContent = "Save preferences"; save.style.cssText = "margin-top:12px;padding:9px 13px;border-radius:8px;background:#2563eb;color:white";
    save.addEventListener("click", () => void this.updatePreferences(values).catch(console.error)); this.root.append(save);
  }
}

export const ConsentOS = new ConsentOSClient();
