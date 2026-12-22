import type { CheckStatus } from "./dpdp.priority.js";

/**
 * Deeper website checks for the DPDP scan. Everything here reads what the server really sent: response headers,
 * cookie flags, forms, links and the wording of the privacy notice. No scripts run and nothing is guessed:
 * when a fact can't be seen from the page source, the check says so instead of passing or failing.
 */
export interface Page { url: string; html: string; setCookies: string[]; headers?: Record<string, string | string[] | undefined> }
export interface DeepCheck { code: string; area: string; title: string; ref: string; status: CheckStatus; summary: string; details: string[] }
export interface Extras { httpRedirect?: "https" | "none" | "unknown"; securityTxt?: boolean | null }
export interface TrackerLite { vendor: string; category: string }

const text = (h: string) => h.replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const attrOf = (s: string) => {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([\w:-]+)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) out[m[1]!.toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? "";
  return out;
};
const header = (p: Page, name: string): string => {
  const v = p.headers?.[name];
  return (Array.isArray(v) ? v.join(", ") : v ?? "").toString();
};
const PERSONAL = /(^|[^a-z])(e-?mail|phone|mobile|tel|name|address|dob|birth|aadhaar|aadhar|pan|city|pin\s?code|zip|postal)([^a-z]|$)/i;
const SENSITIVE: [RegExp, string][] = [
  [/aadhaar|aadhar|uidai/i, "Aadhaar number"], [/\bpan\b|pan[\s_-]?(card|number)/i, "PAN"], [/passport/i, "Passport number"],
  [/voter[\s_-]?id|epic/i, "Voter ID"], [/driving[\s_-]?licen[cs]e/i, "Driving licence"], [/\bdob\b|date[\s_-]?of[\s_-]?birth|birth[\s_-]?date/i, "Date of birth"],
];
const CONSENT_WORDS = /consent|agree|accept|terms|privacy|marketing|newsletter|promotion|subscribe|updates|offers/i;

export function formsOf(html: string) {
  return [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map((m) => {
    const a = attrOf(m[1]!); const body = m[2]!;
    const inputs = [...body.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)].map((i) => attrOf(i[2]!));
    const labelText = text(body);
    return { action: a.action ?? "", method: (a.method ?? "get").toLowerCase(), inputs, body, labelText };
  });
}

/** Does this form ask for personal data? Search boxes and login-only forms don't count. */
const collects = (f: ReturnType<typeof formsOf>[number]) => {
  const fields = f.inputs.filter((i) => !["hidden", "submit", "button", "checkbox", "radio", "search", "password"].includes((i.type ?? "text").toLowerCase()));
  return fields.some((i) => ["email", "tel"].includes((i.type ?? "").toLowerCase()) || PERSONAL.test(`${i.name ?? ""} ${i.id ?? ""} ${i.placeholder ?? ""} ${i["aria-label"] ?? ""} ${i.autocomplete ?? ""}`));
};

export function deepChecks(home: Page, notice: Page | null, extras: Extras, trackers: TrackerLite[], cmp: string | null): DeepCheck[] {
  const out: DeepCheck[] = [];
  const add = (c: DeepCheck) => out.push(c);
  const https = home.url.startsWith("https://");
  const host = new URL(home.url).hostname;
  const nt = notice ? text(notice.html).toLowerCase() : "";
  const miss = "No privacy notice could be read, so this isn’t explained anywhere we could check.";
  const has = (re: RegExp) => re.test(nt);

  // ---- Security safeguards (s.8(5), Rule 6)
  const hsts = header(home, "strict-transport-security");
  const maxAge = Number(/max-age=(\d+)/i.exec(hsts)?.[1] ?? 0);
  add({ code: "SITE_HSTS", area: "Security", title: "Browsers are told to always use HTTPS (HSTS)", ref: "s.8(5), Rule 6",
    status: !https || !home.headers ? "NOT_APPLICABLE" : maxAge >= 15_552_000 ? "PASS" : hsts ? "WARN" : "FAIL",
    summary: !https ? "The site isn’t on HTTPS, so HSTS can’t apply yet." : maxAge >= 15_552_000 ? `HSTS is on for ${Math.round(maxAge / 86_400)} days.` : hsts ? `HSTS is on but only for ${Math.round(maxAge / 86_400)} days. Use at least 180.` : "No Strict-Transport-Security header. A visitor on public Wi-Fi can be pushed to an unencrypted copy of the site.", details: [] });
  add({ code: "SITE_HTTP_REDIRECT", area: "Security", title: "The plain http:// address redirects to https://", ref: "s.8(5), Rule 6",
    status: extras.httpRedirect === "https" ? "PASS" : extras.httpRedirect === "none" ? "FAIL" : "NOT_APPLICABLE",
    summary: extras.httpRedirect === "https" ? "http:// visitors are sent to the encrypted site." : extras.httpRedirect === "none" ? "http://" + host + " opens without encryption instead of redirecting." : "Couldn’t test the http:// address.", details: [] });
  const wanted: [string, boolean][] = [
    ["Content-Security-Policy", !!header(home, "content-security-policy")],
    ["X-Content-Type-Options: nosniff", /nosniff/i.test(header(home, "x-content-type-options"))],
    ["Clickjacking protection (X-Frame-Options or frame-ancestors)", !!header(home, "x-frame-options") || /frame-ancestors/i.test(header(home, "content-security-policy"))],
    ["Referrer-Policy", !!header(home, "referrer-policy")],
  ];
  const missing = wanted.filter(([, ok]) => !ok).map(([n]) => n);
  add({ code: "SITE_HEADERS", area: "Security", title: "Standard protective headers are set", ref: "s.8(5), Rule 6",
    status: !home.headers ? "NOT_APPLICABLE" : missing.length === 0 ? "PASS" : missing.length === wanted.length ? "FAIL" : "WARN",
    summary: !home.headers ? "Headers weren’t captured." : missing.length === 0 ? "All four protective headers are present." : `${wanted.length - missing.length} of ${wanted.length} present. Missing: ${missing.join("; ")}.`, details: missing });
  const cookieInfo = home.setCookies.map((line) => {
    const name = line.split("=")[0]!.trim();
    return { name, secure: /;\s*secure/i.test(line), httpOnly: /;\s*httponly/i.test(line), sameSite: /;\s*samesite=/i.test(line), session: /sess|auth|token|sid|jwt|login|csrf|xsrf/i.test(name) };
  });
  const weak = cookieInfo.flatMap((c) => [
    ...(https && !c.secure ? [`${c.name}: no Secure flag`] : []),
    ...(c.session && !c.httpOnly ? [`${c.name}: no HttpOnly flag`] : []),
    ...(!c.sameSite ? [`${c.name}: no SameSite setting`] : []),
  ]);
  add({ code: "SITE_COOKIE_FLAGS", area: "Security", title: "Cookies the site sets are locked down", ref: "s.8(5), Rule 6",
    status: !cookieInfo.length ? "NOT_APPLICABLE" : !weak.length ? "PASS" : weak.some((w) => /Secure|HttpOnly/.test(w)) ? "FAIL" : "WARN",
    summary: !cookieInfo.length ? "The server set no cookies on the first visit." : !weak.length ? `All ${cookieInfo.length} cookies have Secure, HttpOnly (where it matters) and SameSite.` : `${weak.length} weak cookie setting${weak.length === 1 ? "" : "s"} found.`, details: weak.slice(0, 8) });
  const mixed = https ? [...home.html.matchAll(/<(script|iframe|img|link)\b([^>]*)>/gi)].flatMap((m) => {
    const a = attrOf(m[2]!); const u = a.src ?? (m[1]!.toLowerCase() === "link" && /stylesheet/i.test(a.rel ?? "") ? a.href : undefined);
    return u && /^http:\/\//i.test(u) ? [{ tag: m[1]!.toLowerCase(), u }] : [];
  }) : [];
  add({ code: "SITE_MIXED", area: "Security", title: "No unencrypted files on an encrypted page", ref: "s.8(5), Rule 6",
    status: !https ? "NOT_APPLICABLE" : !mixed.length ? "PASS" : mixed.some((m) => m.tag !== "img") ? "FAIL" : "WARN",
    summary: !https ? "Not applicable on an http:// site." : !mixed.length ? "Every file the page loads uses https://." : `${mixed.length} file${mixed.length === 1 ? "" : "s"} load over plain http:// and can be read or changed on the way.`, details: mixed.slice(0, 6).map((m) => m.u) });
  add({ code: "SITE_SECURITY_TXT", area: "Security", title: "A way to report security problems is published", ref: "s.8(5), Rule 7",
    status: extras.securityTxt === true ? "PASS" : extras.securityTxt === false ? "WARN" : "NOT_APPLICABLE",
    summary: extras.securityTxt === true ? "/.well-known/security.txt is published." : extras.securityTxt === false ? "No /.well-known/security.txt. Researchers who find a leak have nowhere to send it." : "Couldn’t test /.well-known/security.txt.", details: [] });

  // ---- Forms: where personal data is collected
  const forms = formsOf(home.html).filter(collects);
  const withConsent = forms.filter((f) => f.inputs.some((i) => (i.type ?? "").toLowerCase() === "checkbox" && /consent|agree|accept|terms|privacy/i.test(`${i.name ?? ""} ${i.id ?? ""}`)) || /privacy|terms|consent|by (submitting|clicking|continuing)/i.test(f.labelText));
  add({ code: "SITE_FORMS", area: "Consent", title: "Forms that collect personal data point to the notice", ref: "s.5, s.6(1)",
    status: !forms.length ? "NOT_APPLICABLE" : withConsent.length === forms.length ? "PASS" : withConsent.length ? "WARN" : "FAIL",
    summary: !forms.length ? "No sign-up, contact or checkout forms found on the home page." : withConsent.length === forms.length ? `All ${forms.length} form${forms.length === 1 ? "" : "s"} link the notice or ask for consent at the point of collection.` : `${forms.length - withConsent.length} of ${forms.length} form${forms.length === 1 ? "" : "s"} collect personal data without a consent line or link to the privacy notice.`, details: [] });
  const pre = forms.flatMap((f) => f.inputs.filter((i) => (i.type ?? "").toLowerCase() === "checkbox" && "checked" in i && CONSENT_WORDS.test(`${i.name ?? ""} ${i.id ?? ""} ${i.value ?? ""}`)).map((i) => i.name || i.id || "checkbox"));
  add({ code: "SITE_PRECHECKED", area: "Consent", title: "No consent boxes are ticked for the visitor", ref: "s.6(1)",
    status: !forms.length ? "NOT_APPLICABLE" : pre.length ? "FAIL" : "PASS",
    summary: !forms.length ? "No data-collection forms found." : pre.length ? `${pre.length} consent or marketing box${pre.length === 1 ? " is" : "es are"} ticked already. Consent must be a clear action by the person.` : "No consent boxes are pre-ticked.", details: pre.slice(0, 6) });
  const insecure = forms.filter((f) => https && /^http:\/\//i.test(f.action));
  add({ code: "SITE_FORM_SECURITY", area: "Security", title: "Forms send data securely", ref: "s.8(5), Rule 6",
    status: !forms.length ? "NOT_APPLICABLE" : insecure.length ? "FAIL" : "PASS",
    summary: !forms.length ? "No data-collection forms found." : insecure.length ? `${insecure.length} form${insecure.length === 1 ? " sends" : "s send"} data to an http:// address.` : "Forms submit to https:// addresses or to the same page.", details: insecure.map((f) => f.action).slice(0, 4) });
  const asked = new Set<string>();
  for (const f of forms) for (const i of f.inputs) for (const [re, label] of SENSITIVE) if (re.test(`${i.name ?? ""} ${i.id ?? ""} ${i.placeholder ?? ""} ${i["aria-label"] ?? ""}`)) asked.add(label);
  add({ code: "SITE_MINIMISATION", area: "Consent", title: "Forms ask only for what they need", ref: "s.6(1), s.8(7)",
    status: !forms.length ? "NOT_APPLICABLE" : asked.size ? "WARN" : "PASS",
    summary: !forms.length ? "No data-collection forms found." : asked.size ? `Forms ask for ${[...asked].join(", ")}. Keep these only where a law or the service truly needs them, and say why in the notice.` : "No government ID or date-of-birth fields found.", details: [...asked] });
  const asksAge = [...asked].includes("Date of birth") || forms.some((f) => /\bage\b|under 18|18\+|are you (over|above)/i.test(f.labelText));
  add({ code: "SITE_AGE_GATE", area: "Children", title: "Age questions are paired with parental consent", ref: "s.9, Rule 10",
    status: !asksAge ? "NOT_APPLICABLE" : has(/parent|guardian|verifiable consent/) ? "PASS" : "WARN",
    summary: !asksAge ? "No age or date-of-birth question found." : has(/parent|guardian|verifiable consent/) ? "The notice covers parental consent for children." : "A form asks about age, but the notice doesn’t explain parental consent for under-18s.", details: [] });

  // ---- Banner quality
  const rejects = /reject( all)?|decline|deny|only (strictly )?necessary|necessary only|essential only|refuse/i.test(text(home.html));
  add({ code: "SITE_REJECT", area: "Consent", title: "The banner lets people say no as easily as yes", ref: "s.6(1), s.6(4)",
    status: !cmp ? "NOT_APPLICABLE" : rejects ? "PASS" : "WARN",
    summary: !cmp ? "No consent tool found to check." : rejects ? "A reject or necessary-only choice is written into the page." : `${cmp} may draw its buttons later with scripts, so a reject button can’t be seen here. Confirm one is shown with the browser site audit.`, details: [] });

  // ---- What the notice has to contain (Rule 3)
  add({ code: "SITE_PURPOSE", area: "Notice", title: "The notice states what the data is used for", ref: "s.5(1), Rule 3(a)",
    status: !notice ? "FAIL" : has(/purpose|we (use|process) (your|the) (personal )?(data|information)|used (to|for)|why we (collect|use)/) ? "PASS" : "WARN",
    summary: !notice ? miss : has(/purpose|we (use|process) (your|the) (personal )?(data|information)|used (to|for)|why we (collect|use)/) ? "Purposes of use are described." : "No clear statement of why each kind of data is collected.", details: [] });
  add({ code: "SITE_CATEGORIES", area: "Notice", title: "The notice lists the data collected", ref: "s.5(1), Rule 3(a)",
    status: !notice ? "FAIL" : has(/(personal )?(data|information) (we|that we) collect|categories of|types of (personal )?(data|information)|information (you|we)/) ? "PASS" : "WARN",
    summary: !notice ? miss : has(/(personal )?(data|information) (we|that we) collect|categories of|types of (personal )?(data|information)|information (you|we)/) ? "The kinds of data collected are listed." : "The notice doesn’t itemise the personal data it collects.", details: [] });
  add({ code: "SITE_RETENTION", area: "Notice", title: "The notice says how long data is kept", ref: "s.8(7), Rule 8",
    status: !notice ? "FAIL" : has(/retain|retention|as long as|kept for|stored for|delete.{0,40}after/) ? "PASS" : "WARN",
    summary: !notice ? miss : has(/retain|retention|as long as|kept for|stored for|delete.{0,40}after/) ? "Retention is described." : "No retention period or rule is mentioned.", details: [] });
  const externalHosts = new Set([...home.html.matchAll(/<(?:script|iframe|img|link)\b[^>]*?(?:src|href)=["'](https?:)?\/\/([^/"'?#]+)/gi)].map((m) => m[2]!.toLowerCase()).filter((h) => h !== host && !h.endsWith("." + host.replace(/^www\./, ""))));
  const shares = has(/third[\s-]?part|share|disclose|service provider|processor|partners/);
  add({ code: "SITE_SHARING", area: "Notice", title: "The notice says who data is shared with", ref: "s.5(1), s.8(2)",
    status: !notice ? "FAIL" : shares ? "PASS" : externalHosts.size || trackers.length ? "FAIL" : "WARN",
    summary: !notice ? miss : shares ? "Sharing with third parties or processors is described." : externalHosts.size || trackers.length ? `The page loads files from ${externalHosts.size} other site${externalHosts.size === 1 ? "" : "s"}, yet the notice says nothing about sharing.` : "The notice doesn’t say whether data is shared.", details: [...externalHosts].slice(0, 8) });
  const foreign = trackers.length > 0;
  add({ code: "SITE_TRANSFER", area: "Notice", title: "Transfers outside India are disclosed", ref: "s.16, Rule 15",
    status: !foreign ? "NOT_APPLICABLE" : !notice ? "FAIL" : has(/outside india|cross[\s-]?border|international transfer|transfer(red)? (of )?(your )?(personal )?(data|information) (to|outside)|other countr/) ? "PASS" : "WARN",
    summary: !foreign ? "No overseas analytics or advertising tools found." : !notice ? miss : has(/outside india|cross[\s-]?border|international transfer|transfer(red)? (of )?(your )?(personal )?(data|information) (to|outside)|other countr/) ? "The notice discloses transfers abroad." : `Tools such as ${[...new Set(trackers.map((t) => t.vendor))].slice(0, 3).join(", ")} send visitor data to overseas servers, but the notice doesn’t say so.`, details: [] });
  add({ code: "SITE_UPDATED", area: "Notice", title: "The notice shows when it was last updated", ref: "s.5, Rule 3",
    status: !notice ? "FAIL" : has(/(last )?(updated|revised|effective)( on| date)?:?\s*(\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|version \d/) ? "PASS" : "WARN",
    summary: !notice ? miss : has(/(last )?(updated|revised|effective)( on| date)?:?\s*(\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|version \d/) ? "A date or version is shown." : "No “last updated” date. People can’t tell if the notice is current.", details: [] });
  return out;
}
