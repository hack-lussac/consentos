import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { iabAssets } from "../iab/index.js";

/**
 * Builds the one-line snippet script (/public/v1/c/<key>.js): the compiled browser SDK (apps/sdk/dist)
 * joined into one classic script, plus a small start-up block with the website's settings.
 * Classic, not a module, so it runs synchronously at the top of <head> and can install the automatic
 * blocker before the page's own tags are parsed. Built once and rebuilt when the SDK files change.
 */
const SDK_FILES = ["trackers.js", "auto-block.js", "consent-mode.js", "platform-bridge.js", "cookie-cleanup.js", "shared-consent.js", "banner.js", "consentos.js"] as const;

export interface LoaderSettings {
  websiteKey: string;
  categoryPurposeMap: Partial<Record<"FUNCTIONAL" | "ANALYTICS" | "ADVERTISING", string>>;
  googleConsentMode: boolean;
  cookiePatterns: { category: string; source: string; flags: string }[];
  privacyUrl?: string | null;
  /** Published banner settings (regions, languages, design); null = built-in defaults. */
  banner?: Record<string, unknown> | null;
  /** IAB TCF / GPP for this website, or null when both are off. */
  iab?: { tcf: boolean; gpp: boolean; cmpId: number; cmpVersion: number; tcfRegions: string[]; gppStateSections: boolean; v: string } | null;
  /** India DPDP notice ("/w/<key>/notice") linked from the banner, when one is published. */
  noticePath?: string | null;
}

export function sdkDistDir(): string {
  // apps/api/{dist|src}/modules/consent -> apps/sdk/dist
  return process.env.CONSENTOS_SDK_DIST ?? fileURLToPath(new URL("../../../../sdk/dist/", import.meta.url));
}

let cache: { key: string; body: string } | null = null;

/** The SDK files as one script body (no import/export statements). Throws if the SDK is not built. */
export function sdkBundle(dir = sdkDistDir()): string {
  const stamps = SDK_FILES.map((f) => {
    try { return `${f}:${statSync(join(dir, f)).mtimeMs}`; }
    catch { throw new Error(`ANTIMORA SDK file ${f} is missing in ${dir}. Run: pnpm --filter @consentos/sdk build`); }
  }).join("|");
  if (cache?.key === stamps) return cache.body;
  const parts = SDK_FILES.map((f) => {
    const src = readFileSync(join(dir, f), "utf8")
      .replace(/^\s*import\s[^;]*?\sfrom\s+["']\.\/[^"']+["'];?[ \t]*$/gm, "")
      .replace(/^\s*import\s+["']\.\/[^"']+["'];?[ \t]*$/gm, "")
      .replace(/^export\s*\{[^}]*\}\s*(from\s+["'][^"']+["'])?;?[ \t]*$/gm, "")
      .replace(/^export\s+(?=(async\s+)?(function|class|const|let|var)\b)/gm, "")
      .replace(/^\/\/# sourceMappingURL=.*$/gm, "");
    if (/^\s*(import|export)\s/m.test(src)) throw new Error(`ANTIMORA SDK file ${f} has an import/export the loader cannot join.`);
    return `// ---- ${f}\n${src}`;
  });
  cache = { key: stamps, body: parts.join("\n") };
  return cache.body;
}

const BOOT = `
// ---- start-up
var self = document.currentScript;
var apiBase = settings.apiBase || (self && self.src ? new URL(self.src, location.href).origin + "/public/v1" : "");
// Preview inside the ANTIMORA app: settings come from the editor and nothing is recorded.
var preview = window.__consentosPreview || null;
if (preview && preview.banner) settings.banner = preview.banner;
if (preview && preview.region) window.ConsentOSRegion = preview.region;
var storeKey = preview ? "consentos:preview" : "consentos:visitor";
if (preview) { try { localStorage.removeItem(storeKey); } catch (e) { /* ignore */ } }
var stored = null;
try { stored = JSON.parse(localStorage.getItem(storeKey) || "null"); } catch (e) { stored = null; }
// Opt-in: <script data-share-subdomains> keeps the visitor's choice on every subdomain through one first-party cookie.
var shareSubdomains = !preview && !!(self && self.hasAttribute && self.hasAttribute("data-share-subdomains"));
if (shareSubdomains) stored = newest(stored, readShared(document.cookie));
// Opt-out / notice regions run optional tags until the visitor objects (advertising stays off under GPC).
var implied = stored ? null : impliedConsent(ruleFor(settings.banner || undefined, detectRegion()));
var allowed = (stored && stored.categories) || implied || {};
// IAB TCF / GPP (websites that switch them on): the official IAB stubs are installed above this block.
var iab = settings.iab || null, tcfApplies = false;
if (iab) {
  tcfApplies = !!(iab.tcf && iab.tcfRegions.indexOf(detectRegion()) >= 0);
  try { if (window.__tcfapi) window.__tcfapi("setGdprApplies", 2, function () {}, tcfApplies); } catch (e) { /* stub missing */ }
  window.__consentosIab = { apiBase: apiBase, websiteKey: settings.websiteKey, cmpId: iab.cmpId, cmpVersion: iab.cmpVersion, tcf: iab.tcf, gpp: iab.gpp,
    tcfApplies: tcfApplies, gppStateSections: iab.gppStateSections, siteName: "", privacyUrl: settings.privacyUrl || undefined, design: designFor(settings.banner || undefined) };
  if (!preview) {
    var iabScript = document.createElement("script");
    iabScript.async = true; iabScript.src = apiBase + "/iab/consentos-iab.js?v=" + iab.v;
    (document.head || document.documentElement).appendChild(iabScript);
  }
}
var late = countLateTrackers(self);
if (late) console.warn("ANTIMORA: " + late + " tracking script(s) are placed before the ANTIMORA snippet and could not be blocked. Put the snippet first in <head>.");
if (settings.googleConsentMode) {
  sendConsentMode(window, "default", consentModeDefaults());
  if (stored && stored.categories) sendConsentMode(window, "update", consentModeUpdate(stored.categories));
  else if (implied) sendConsentMode(window, "update", consentModeUpdate(implied));
}
// DPDP section 9(3): no tracking, behavioural monitoring or targeted advertising directed at children.
// The website calls ConsentOS.setChild(true) for a signed-in child; analytics and advertising then stay off.
var childKey = "consentos:child", isChild = false;
try { isChild = localStorage.getItem(childKey) === "1"; } catch (e) { /* not remembered */ }
function childSafe(c) { var o = {}; for (var k in c) o[k] = c[k]; o.ANALYTICS = false; o.ADVERTISING = false; return o; }
if (isChild) allowed = childSafe(allowed);
// Shopify and WordPress get the visitor's earlier choice on every page load, so their own scripts respect it.
if (!preview && ((stored && stored.categories) || implied)) applyPlatformConsent(window, allowed);
var blocker = installAutoBlocker(allowed);
var plainAccept = ConsentOS.acceptAll.bind(ConsentOS), plainUpdate = ConsentOS.updatePreferences.bind(ConsentOS);
ConsentOS.acceptAll = function () { return isChild ? plainUpdate({ FUNCTIONAL: true, ANALYTICS: false, ADVERTISING: false }) : plainAccept(); };
ConsentOS.updatePreferences = function (c) { return plainUpdate(isChild ? childSafe(c || {}) : c); };
ConsentOS.isChild = function () { return isChild; };
ConsentOS.setChild = function (on) {
  isChild = !!on;
  try { if (isChild) localStorage.setItem(childKey, "1"); else localStorage.removeItem(childKey); } catch (e) { /* not remembered */ }
  var cur = ConsentOS.getConsent();
  if (isChild && cur && cur.categories && (cur.categories.ANALYTICS || cur.categories.ADVERTISING)) return plainUpdate(childSafe(cur.categories));
  return Promise.resolve();
};
window.ConsentOS = ConsentOS;
window.ConsentOSBlocker = blocker;
// The product is called ANTIMORA: the same object under that name (the old names keep working).
window.Antimora = ConsentOS;
window.AntimoraBlocker = blocker;
ConsentOS.on("consentChanged", function (state) { blocker.release((state && state.categories) || {}); });
var patterns = {};
(settings.cookiePatterns || []).forEach(function (p) {
  try { (patterns[p.category] = patterns[p.category] || []).push(new RegExp(p.source, p.flags)); } catch (e) { /* skip */ }
});
function ping() {
  try {
    var last = Number(sessionStorage.getItem("consentos:ping") || 0);
    if (Date.now() - last < 600000) return;
    sessionStorage.setItem("consentos:ping", String(Date.now()));
  } catch (e) { /* storage blocked: ping anyway */ }
  var url = apiBase + "/w/" + encodeURIComponent(settings.websiteKey) + "/ping?o=" + encodeURIComponent(location.origin) + "&late=" + late + "&v=" + VERSION;
  try { fetch(url, { mode: "no-cors", credentials: "omit", keepalive: true }).catch(function () {}); } catch (e) { /* ignore */ }
}
function start() {
  if (window.AntimoraRegion && !window.ConsentOSRegion) window.ConsentOSRegion = window.AntimoraRegion;
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-consentos-open],[data-antimora-open]") : null;
    if (t) { e.preventDefault(); ConsentOS.openPreferences(); }
  });
  ConsentOS.init({
    websiteKey: settings.websiteKey, apiBase: apiBase, categoryPurposeMap: settings.categoryPurposeMap,
    googleConsentMode: settings.googleConsentMode, cookiePatterns: patterns,
    privacyUrl: settings.privacyUrl || (settings.noticePath && !preview ? apiBase + settings.noticePath : undefined),
    banner: settings.banner || undefined, storageKey: storeKey, shareAcrossSubdomains: shareSubdomains, preview: !!preview, language: (preview && preview.language) || undefined,
    autoShow: !(tcfApplies && !preview),
  }).then(function () {
    // TCF visitors get the IAB banner; if that module can't load, fall back to the ANTIMORA choices.
    if (tcfApplies && !preview) setTimeout(function () { if (!window.__consentosIabLoaded && !ConsentOS.getConsent()) ConsentOS.openPreferences(); }, 8000);
    document.querySelectorAll("[data-consentos-cookie-policy],[data-antimora-cookie-policy]").forEach(function (el) { ConsentOS.renderCookieTable(el).catch(function () {}); });
  }).catch(function (e) { console.warn("ANTIMORA:", e && e.message ? e.message : e); });
  if (!preview) ping();
}
if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
`;

/** The full snippet script for one website. */
export function buildLoader(settings: LoaderSettings & { apiBase?: string }): string {
  const json = JSON.stringify(settings).replace(/</g, "\\u003c");
  return asciiOnly(`/*! ANTIMORA snippet. Place this script first in <head>. */
${settings.iab ? iabAssets().stubs : ""}(function () {
"use strict";
if (window.__consentosLoaded) return;
window.__consentosLoaded = true;
var settings = ${json};
${sdkBundle()}
${BOOT}
})();
`);
}

/** Non-ASCII characters (banner translations) as \u escapes, so the snippet reads correctly even if a proxy drops the charset. */
function asciiOnly(js: string): string {
  return js.replace(/[\u0080-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}
