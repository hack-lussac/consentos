import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";
import { AppError } from "../../common/errors.js";
import { classifyCookie, matchTracker, resolvePublicTarget } from "../cookies/index.js";
import { band, nextActions, weightedScore, type CheckStatus } from "./dpdp.priority.js";
import { deepChecks, type Extras } from "./site-checks.js";

/**
 * DPDP website scan: reads a site's home page and its privacy notice the way a first-time visitor's browser receives
 * them (before any click on a banner) and checks the basics the DPDP Act and Rules ask of a website.
 *
 * It reads the HTML and response headers; it does not run the page's scripts. So it sees tags written into the page and
 * cookies the server sets, not what scripts add later. The browser-based Site audit gives the full picture.
 * Every request goes only to public addresses (DNS pinned, default ports, no credentials), like the cookie scanner.
 */

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 5;
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 ANTIMORA-DPDP-Scan/1.0";

export interface Fetched { url: string; status: number; html: string; setCookies: string[]; headers?: Record<string, string | string[] | undefined> }

async function once(url: URL): Promise<IncomingMessage> {
  const [selected] = await resolvePublicTarget(url);
  const lookup = ((_h: string, opts: number | { all?: boolean }, cb: (...a: unknown[]) => void) => {
    if (typeof opts === "object" && opts.all) cb(null, [selected]); else cb(null, selected!.address, selected!.family);
  }) as unknown as LookupFunction;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const fn = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = fn(url, {
      method: "GET", lookup, timeout: TIMEOUT_MS,
      ...(url.protocol === "https:" && !isIP(host) ? { servername: host } : {}),
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-IN,en;q=0.9,hi;q=0.6", "Accept-Encoding": "gzip, deflate, br" },
    }, resolve);
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error("The website took too long to answer.")));
    req.once("error", reject);
    req.end();
  });
}

async function readBody(res: IncomingMessage): Promise<string> {
  const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
  let stream: Readable = res;
  if (enc.includes("br")) stream = res.pipe(createBrotliDecompress());
  else if (enc.includes("gzip")) stream = res.pipe(createGunzip());
  else if (enc.includes("deflate")) stream = res.pipe(createInflate());
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of stream) {
    size += (c as Buffer).length;
    if (size > MAX_BYTES) { res.destroy(); break; }
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** GET a public page, following up to five redirects (each checked again). */
export async function fetchPage(raw: string): Promise<Fetched> {
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { throw new AppError(400, "scan_bad_url", "Enter a website address such as https://example.in."); }
  const setCookies: string[] = [];
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: IncomingMessage;
    try { res = await once(url); } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError(502, "scan_fetch_failed", `Couldn’t reach ${url.hostname}: ${e instanceof Error ? e.message : "no answer"}.`);
    }
    const sc = res.headers["set-cookie"];
    if (sc) setCookies.push(...(Array.isArray(sc) ? sc : [sc]));
    const status = res.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(status) && typeof res.headers.location === "string") {
      res.destroy();
      if (hop === MAX_REDIRECTS) throw new AppError(502, "scan_redirects", "The website redirected too many times.");
      url = new URL(res.headers.location, url);
      continue;
    }
    if (status < 200 || status >= 400) { res.destroy(); throw new AppError(502, "scan_fetch_failed", `The website answered HTTP ${status}.`); }
    return { url: url.toString(), status, html: await readBody(res), setCookies, headers: res.headers };
  }
  throw new AppError(502, "scan_redirects", "The website redirected too many times.");
}

// ------------------------------------------------------------------------------------------ HTML reading (no scripts run)

const attrs = (s: string) => {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([\w:-]+)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) out[m[1]!.toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? "";
  return out;
};
const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'");
export function visibleText(html: string): string {
  return decode(html.replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}
const RUNS = new Set(["", "text/javascript", "application/javascript", "module", "text/ecmascript"]);
/** A script tag held back for consent: a non-runnable type, or a consent category attribute that CMPs use. */
const gated = (a: Record<string, string>) =>
  !RUNS.has((a.type ?? "").toLowerCase()) || ["data-consentos-category", "data-category", "data-cookieconsent", "data-cookiecategory", "data-cookieyes", "data-usercentrics", "data-cmp-src", "data-cmplz-src"].some((k) => k in a) || /optanon-category|cmplz/.test(a.class ?? "");

const CMPS: [RegExp, string][] = [
  [/consentos|antimora/i, "ANTIMORA"], [/cdn-cookieyes\.com|cookieyes/i, "CookieYes"], [/cookiebot/i, "Cookiebot"],
  [/cdn\.cookielaw\.org|otsdkstub|optanon|onetrust/i, "OneTrust"], [/usercentrics/i, "Usercentrics"], [/didomi/i, "Didomi"],
  [/iubenda/i, "iubenda"], [/termly/i, "Termly"], [/cmp\.osano\.com|osano\.com/i, "Osano"], [/complianz|cmplz/i, "Complianz"],
  [/trustarc|truste\.com/i, "TrustArc"], [/quantcast\.mgr\.consensu|cmp\.quantcast|choice\.inmobi/i, "InMobi Choice"],
  [/klaro/i, "Klaro"], [/cookieconsent/i, "CookieConsent"], [/customerprivacy/i, "Shopify privacy banner"],
];
const INLINE: [RegExp, string, string][] = [
  [/gtag\(\s*['"]config['"]\s*,\s*['"](G-|UA-)/, "Google Analytics", "ANALYTICS"], [/gtag\(\s*['"]config['"]\s*,\s*['"]AW-/, "Google Ads", "ADVERTISING"],
  [/googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/, "Google Tag Manager", "ANALYTICS"], [/fbq\(\s*['"]init['"]/, "Meta Pixel", "ADVERTISING"],
  [/clarity\.ms\/tag|\(window,\s*document,\s*["']clarity["']/, "Microsoft Clarity", "ANALYTICS"], [/static\.hotjar\.com|hjid\s*:/, "Hotjar", "ANALYTICS"],
  [/_linkedin_partner_id/, "LinkedIn Insight", "ADVERTISING"], [/ttq\.load\(/, "TikTok Pixel", "ADVERTISING"], [/twq\(\s*['"]config/, "X (Twitter) Ads", "ADVERTISING"],
];
const INDIC = ["hi", "bn", "ta", "te", "mr", "gu", "kn", "ml", "pa", "or", "ur", "as"];

export interface SiteCheck { code: string; area: string; title: string; ref: string; status: CheckStatus; summary: string; details: string[] }
export interface SiteFindings {
  cmp: string | null; trackers: { vendor: string; category: string; where: string; gated: boolean }[];
  cookies: { name: string; category: string; provider: string | null }[]; privacyUrl: string | null; consentMode: "v2" | "v1" | null; languages: string[];
}

/** Finds the privacy notice link on a page. */
export function findPrivacyLink(html: string, base: string): string | null {
  let best: { href: string; score: number } | null = null;
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const a = attrs(m[1]!); const href = a.href ?? ""; const text = visibleText(m[2]!).toLowerCase();
    if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href)) continue;
    const hay = `${text} ${href.toLowerCase()}`;
    const score = /privacy[\s_-]*(policy|notice)|गोपनीयता/.test(hay) ? 3 : /privacy|data[\s_-]*protection/.test(hay) ? 2 : 0;
    if (score && (!best || score > best.score)) { try { best = { href: new URL(href, base).toString(), score }; } catch { /* skip bad link */ } }
  }
  return best?.href ?? null;
}

/** Pure: the checks for a home page (and its privacy notice, when found). */
export function analyzeSite(home: Fetched, notice: Fetched | null, noticeError: string | null = null, extras: Extras = {}) {
  const html = home.html;
  const host = new URL(home.url).hostname;
  const checks: SiteCheck[] = [];
  const add = (c: SiteCheck) => checks.push(c);

  // Consent banner (a CMP's script or markup on the page)
  const cmp = CMPS.find(([re]) => re.test(html))?.[1] ?? null;
  const hint = !cmp && /cookie/i.test(visibleText(html)) && /(accept|agree|allow)/i.test(html);

  // Trackers written into the page
  const trackers: SiteFindings["trackers"] = [];
  const tags = [
    ...[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].map((m) => ["script", m[1]!, m[2]!] as const),
    ...[...html.matchAll(/<(img|iframe)\b([^>]*)>/gi)].map((m) => [m[1]!.toLowerCase(), m[2]!, ""] as const),
  ];
  for (const m of tags) {
    const tag = m[0]; const a = attrs(m[1]);
    const src = a.src ?? a["data-src"] ?? "";
    if (src) {
      try {
        const t = matchTracker(new URL(src, home.url).toString());
        if (t) trackers.push({ vendor: t.vendor, category: t.category, where: tag === "script" ? "script tag" : tag === "img" ? "tracking pixel" : "embedded frame", gated: tag === "script" ? gated(a) : "data-src" in a && !a.src });
      } catch { /* bad URL */ }
    }
    if (tag === "script" && !src) {
      const body = m[2];
      for (const [re, vendor, category] of INLINE) if (re.test(body)) trackers.push({ vendor, category, where: "inline script", gated: gated(a) });
    }
  }
  const uniq = new Map<string, SiteFindings["trackers"][number]>();
  for (const t of trackers) { const k = `${t.vendor}|${t.gated}`; if (!uniq.has(k)) uniq.set(k, t); }
  const found = [...uniq.values()];
  const needConsent = found.filter((t) => (t.category === "ANALYTICS" || t.category === "ADVERTISING") && !t.gated);

  // Cookies the server sets on the first visit
  const cookies = home.setCookies.map((line) => {
    const name = line.split("=")[0]!.trim();
    const dom = /;\s*domain=([^;]+)/i.exec(line)?.[1] ?? host;
    const c = classifyCookie(name, dom);
    return { name, category: c?.category ?? "UNCLASSIFIED", provider: c?.provider ?? null };
  });
  const badCookies = cookies.filter((c) => c.category === "ANALYTICS" || c.category === "ADVERTISING");

  // Google Consent Mode
  const google = found.some((t) => /google/i.test(t.vendor));
  const cmDefault = /gtag\(\s*['"]consent['"]\s*,\s*['"]default['"]/.test(html) || /['"]consent['"]\s*,\s*['"]default['"]/.test(html);
  const consentMode: SiteFindings["consentMode"] = cmDefault ? (/ad_user_data|ad_personalization/.test(html) ? "v2" : "v1") : null;

  add({ code: "SITE_HTTPS", area: "Security", title: "The website uses HTTPS", ref: "s.8(5), Rule 6",
    status: home.url.startsWith("https://") ? "PASS" : "FAIL",
    summary: home.url.startsWith("https://") ? "Pages are served over an encrypted connection." : "Pages are served without encryption, so form data can be read in transit.", details: [] });
  add({ code: "SITE_BANNER", area: "Consent", title: "A consent banner is on the website", ref: "s.6, Rule 3",
    status: cmp ? "PASS" : hint ? "WARN" : needConsent.length || badCookies.length ? "FAIL" : "WARN",
    summary: cmp ? `${cmp} consent tool found.` : hint ? "Cookie wording found, but no known consent tool. Check that people can say no as easily as yes." :
      needConsent.length || badCookies.length ? "No consent banner found, yet the site uses analytics or advertising." : "No consent banner found. You need one if you use optional cookies or collect personal data for optional purposes.", details: [] });
  add({ code: "SITE_TRACKERS", area: "Consent", title: "Analytics and advertising wait for consent", ref: "s.6(1), s.7",
    status: !needConsent.length ? "PASS" : cmp ? "WARN" : "FAIL",
    summary: !needConsent.length ? (found.length ? "Tags found are held back for consent or don’t need it." : "No analytics or advertising tags found in the page.")
      : cmp ? `${needConsent.length} tag${needConsent.length === 1 ? "" : "s"} written into the page without a consent hold. ${cmp} may block them automatically: confirm with a browser site audit.`
      : `${needConsent.length} analytics or advertising tag${needConsent.length === 1 ? "" : "s"} load${needConsent.length === 1 ? "s" : ""} before anyone has agreed.`,
    details: needConsent.map((t) => `${t.vendor} (${t.where})`) });
  add({ code: "SITE_COOKIES", area: "Consent", title: "No optional cookies before consent", ref: "s.6(1)",
    status: badCookies.length ? "FAIL" : "PASS",
    summary: badCookies.length ? `The server sets ${badCookies.length} analytics or advertising cookie${badCookies.length === 1 ? "" : "s"} on the first visit.` : `${cookies.length ? `${cookies.length} cookie${cookies.length === 1 ? "" : "s"} set on the first visit, none for analytics or advertising.` : "No cookies set by the server on the first visit."} Cookies that scripts add later aren’t visible here.`,
    details: badCookies.map((c) => `${c.name}${c.provider ? ` (${c.provider})` : ""}`) });
  add({ code: "SITE_CONSENT_MODE", area: "Consent", title: "Google tags use Consent Mode v2", ref: "s.6",
    status: !google ? "NOT_APPLICABLE" : consentMode === "v2" ? "PASS" : "WARN",
    summary: !google ? "No Google tags found." : consentMode === "v2" ? "Consent Mode v2 defaults are set before Google tags run." : consentMode === "v1" ? "Consent Mode is set, but without the v2 signals (ad_user_data, ad_personalization)." : cmp ? `No Consent Mode defaults in the page. ${cmp} may set them itself: check its settings.` : "Google tags run without Consent Mode defaults.", details: [] });

  // Privacy notice
  const privacyUrl = notice?.url ?? findPrivacyLink(html, home.url);
  add({ code: "SITE_NOTICE_LINK", area: "Notice", title: "A privacy notice is linked from the page", ref: "s.5, Rule 3",
    status: notice ? "PASS" : "FAIL",
    summary: notice ? "Privacy notice found and read." : privacyUrl ? `A privacy link was found but couldn’t be read${noticeError ? `: ${noticeError}` : "."}` : "No link to a privacy notice found on the home page.", details: privacyUrl ? [privacyUrl] : [] });
  const t = notice ? visibleText(notice.html).toLowerCase() : "";
  const miss = "No privacy notice could be read, so this isn’t explained anywhere we could check.";
  const has = (re: RegExp) => re.test(t);
  const rights = [
    [/summary of (the |your )?personal data|right (of|to) access|access (to )?your (personal )?(data|information)/, "summary or access"],
    [/correct|rectif|updat(e|ing) (your )?(personal )?(data|information)|complet(e|ion) of/, "correction"],
    [/erase|erasure|delet(e|ion)/, "erasure"], [/nominat/, "nominee"], [/grievance/, "grievance"],
  ].filter(([re]) => has(re as RegExp)).map(([, l]) => l as string);
  const emails = notice ? [...new Set(visibleText(notice.html).match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? [])] : [];
  const langs = [...new Set([...`${home.html}${notice?.html ?? ""}`.matchAll(/hreflang=["']?([a-z]{2})/gi)].map((m) => m[1]!.toLowerCase()).filter((l) => INDIC.includes(l)))];
  const indicText = /[ऀ-෿]{4,}/.test(visibleText(home.html) + t) || /हिंदी|हिन्दी|தமிழ்|বাংলা|తెలుగు|मराठी|ગુજરાતી|ಕನ್ನಡ|മലയാളം/.test(home.html);
  add({ code: "SITE_NOTICE_DPDP", area: "Notice", title: "The notice is written for the DPDP Act", ref: "s.5, Rule 3",
    status: !notice ? "FAIL" : has(/digital personal data protection|\bdpdp/) ? "PASS" : "WARN",
    summary: !notice ? miss : has(/digital personal data protection|\bdpdp/) ? "The notice refers to the DPDP Act." : "The notice doesn’t mention the DPDP Act; it may be written only for GDPR or the IT Rules.", details: [] });
  add({ code: "SITE_WITHDRAW", area: "Notice", title: "The notice explains how to withdraw consent", ref: "s.6(4), Rule 3(c)(i)",
    status: !notice ? "FAIL" : has(/withdraw\w*[^.]{0,120}consent|consent[^.]{0,120}withdraw/) ? "PASS" : "FAIL",
    summary: !notice ? miss : has(/withdraw\w*[^.]{0,120}consent|consent[^.]{0,120}withdraw/) ? "Withdrawing consent is explained." : "Nothing in the notice says how to withdraw consent.", details: [] });
  add({ code: "SITE_RIGHTS", area: "Rights", title: "The notice lists people’s rights", ref: "s.11-14, Rule 3(c)(ii)",
    status: !notice ? "FAIL" : rights.length >= 4 ? "PASS" : rights.length ? "WARN" : "FAIL",
    summary: !notice ? miss : rights.length >= 4 ? `Covers ${rights.join(", ")}.` : rights.length ? `Mentions ${rights.join(", ")}; missing ${["summary or access", "correction", "erasure", "nominee", "grievance"].filter((r) => !rights.includes(r)).join(", ")}.` : "No rights are described.", details: [] });
  add({ code: "SITE_BOARD", area: "Rights", title: "The notice says how to complain to the Data Protection Board", ref: "Rule 3(c)(iii)",
    status: !notice ? "FAIL" : has(/data protection board/) ? "PASS" : "WARN",
    summary: !notice ? miss : has(/data protection board/) ? "The Data Protection Board of India is mentioned." : "The Data Protection Board isn’t mentioned.", details: [] });
  const officer = has(/grievance (redressal )?officer|data protection officer|\bdpo\b|grievance redressal/);
  add({ code: "SITE_CONTACT", area: "Rights", title: "A grievance or privacy contact is published", ref: "s.8(9)-(10), Rule 9",
    status: !notice ? "FAIL" : officer && emails.length ? "PASS" : emails.length || officer ? "WARN" : "FAIL",
    summary: !notice ? miss : officer && emails.length ? "A named grievance or privacy contact with an email is given." : emails.length ? "An email is given, but no grievance officer or DPO is named." : officer ? "A grievance officer is mentioned, but no email to reach them." : "No privacy contact found.",
    details: emails.slice(0, 3) });
  add({ code: "SITE_REQUESTS", area: "Rights", title: "People can make a privacy request", ref: "s.11-13",
    status: !notice ? "FAIL" : has(/(privacy|data|rights) request|request form|delete my (data|account)|exercise (your |these )?rights|dsar|data subject/) || /mailto:/i.test(notice.html) ? "PASS" : "WARN",
    summary: !notice ? miss : "A way to send a request was " + (has(/(privacy|data|rights) request|request form|delete my (data|account)|exercise (your |these )?rights|dsar|data subject/) || /mailto:/i.test(notice.html) ? "found." : "not clear: add a form or an address for requests."), details: [] });
  add({ code: "SITE_LANGUAGES", area: "Notice", title: "The notice is offered in an Indian language", ref: "s.5(3)",
    status: langs.length || indicText ? "PASS" : "WARN",
    summary: langs.length || indicText ? `Indian-language content found${langs.length ? ` (${langs.join(", ")})` : ""}.` : "English only. People may ask for the notice in any language of the Eighth Schedule.", details: [] });
  add({ code: "SITE_CHILDREN", area: "Children", title: "Children’s data is addressed", ref: "s.9",
    status: !notice ? "WARN" : has(/child|minor|under (the age of )?18|parent|guardian/) ? "PASS" : "WARN",
    summary: !notice ? "Couldn’t check: no privacy notice read." : has(/child|minor|under (the age of )?18|parent|guardian/) ? "The notice addresses children or parental consent." : "The notice doesn’t mention children. Needed if anyone under 18 can use the service.", details: [] });

  for (const c of deepChecks(home, notice, extras, found, cmp)) add(c);

  const findings: SiteFindings = { cmp, trackers: found, cookies, privacyUrl, consentMode, languages: langs };
  const score = weightedScore(checks);
  return { score, verdict: band(score), checks, actions: nextActions(checks), findings };
}

/** Two small extra requests: does plain http:// redirect to https://, and is a security.txt published? Failures mean "couldn't test". */
async function probeExtras(finalUrl: string): Promise<Extras> {
  const u = new URL(finalUrl);
  const out: Extras = {};
  if (u.protocol === "https:") {
    try {
      const res = await once(new URL(`http://${u.hostname}/`));
      const loc = typeof res.headers.location === "string" ? res.headers.location : "";
      res.destroy();
      out.httpRedirect = [301, 302, 307, 308].includes(res.statusCode ?? 0) && /^https:\/\//i.test(new URL(loc, `http://${u.hostname}/`).toString()) ? "https" : (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300 ? "none" : "unknown";
    } catch { out.httpRedirect = "unknown"; }
  }
  try {
    const r = await fetchPage(new URL("/.well-known/security.txt", u).toString());
    out.securityTxt = /^\s*contact:/im.test(r.html);
  } catch (e) {
    out.securityTxt = e instanceof AppError && /HTTP 40[34]/.test(e.publicMessage) ? false : null;
  }
  return out;
}

/** Fetch the home page and the privacy notice it links to, then analyze both. */
export async function scanSite(rawUrl: string) {
  const home = await fetchPage(rawUrl);
  const link = findPrivacyLink(home.html, home.url);
  let notice: Fetched | null = null, noticeError: string | null = null;
  if (link) {
    try { notice = await fetchPage(link); } catch (e) { noticeError = e instanceof AppError ? e.publicMessage : "it couldn’t be fetched"; }
  }
  const extras = await probeExtras(home.url);
  return {
    url: rawUrl, finalUrl: home.url, fetchedAt: new Date().toISOString(), ...analyzeSite(home, notice, noticeError, extras),
    limits: "Reads the home page and the privacy notice as a first-time visitor receives them, without running scripts. Run the browser Site audit to see everything scripts load and set.",
  };
}
