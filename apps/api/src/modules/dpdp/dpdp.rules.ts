/**
 * India's Digital Personal Data Protection Act, 2023 and DPDP Rules, 2025 (G.S.R. 846(E), notified 13 November 2025):
 * the dates, schedules and checks ANTIMORA builds on. Pure functions only (no database), so they can be tested alone.
 * These are operational aids, not legal advice.
 */
import { MORE_LABELS } from "./dpdp.templates.js";
import { humanDate } from "../../common/dates.js";

export const DPDP_DATES = {
  rulesNotified: "2025-11-13",
  consentManagers: "2026-11-13", // Rule 4
  coreDuties: "2027-05-13", // Rules 3, 5-16, 22, 23 and the matching sections of the Act
} as const;
/** The Data Protection Board of India (complaints, once Rule 3 / section 13 are in force). */
export const BOARD_URL = "https://dpbi.gov.in";

/** English plus the 22 languages of the Eighth Schedule to the Constitution (section 5(3) of the Act). */
export const NOTICE_LANGUAGES: Record<string, string> = {
  en: "English", as: "অসমীয়া (Assamese)", bn: "বাংলা (Bengali)", brx: "बड़ो (Bodo)", doi: "डोगरी (Dogri)", gu: "ગુજરાતી (Gujarati)",
  hi: "हिन्दी (Hindi)", kn: "ಕನ್ನಡ (Kannada)", ks: "کٲشُر (Kashmiri)", kok: "कोंकणी (Konkani)", mai: "मैथिली (Maithili)",
  ml: "മലയാളം (Malayalam)", mni: "ꯃꯤꯇꯩꯂꯣꯟ (Manipuri)", mr: "मराठी (Marathi)", ne: "नेपाली (Nepali)", or: "ଓଡ଼ିଆ (Odia)",
  pa: "ਪੰਜਾਬੀ (Punjabi)", sa: "संस्कृतम् (Sanskrit)", sat: "ᱥᱟᱱᱛᱟᱲᱤ (Santali)", sd: "سنڌي (Sindhi)", ta: "தமிழ் (Tamil)",
  te: "తెలుగు (Telugu)", ur: "اردو (Urdu)",
};
const RTL = new Set(["ur", "ks", "sd"]);

/** Third Schedule (Rule 8(1)): classes that must erase after three years without contact. */
export const THIRD_SCHEDULE = {
  ECOMMERCE: "E-commerce entity with at least 2 crore registered users in India",
  GAMING: "Online gaming intermediary with at least 50 lakh registered users in India",
  SOCIAL: "Social media intermediary with at least 2 crore registered users in India",
} as const;
export type ThirdScheduleClass = keyof typeof THIRD_SCHEDULE | "NONE";
/** Third Schedule period: three years from the last contact or the Rules' commencement, whichever is later. */
export const THIRD_SCHEDULE_DAYS = 1095;
export const THIRD_SCHEDULE_FLOOR = "2025-11-13T00:00:00Z";

/** Fourth Schedule (Rule 12): where the parental-consent and no-tracking duties of section 9(1) and 9(3) don't apply. */
export const FOURTH_SCHEDULE: Record<string, string> = {
  A1: "Clinical or mental health establishment, or healthcare professional: only to provide health services to the child, as far as needed for her health",
  A2: "Allied healthcare professional: only to support the child's treatment and referral plan, as far as needed for her health",
  A3: "Educational institution: only tracking and behavioural monitoring for educational activities or the safety of enrolled children",
  A4: "Crèche or child day care centre: only tracking and behavioural monitoring for the safety of children in its care",
  A5: "Transport engaged by a school, crèche or day care centre: only tracking the children's location on those trips, for their safety",
  B1: "Exercising a power or duty under Indian law in the child's interest, as far as that requires",
  B2: "Providing a subsidy, benefit, service, certificate, licence or permit for the child under law or policy, as far as that requires",
  B3: "Creating a user account limited to email communication, as far as that requires",
  B4: "Keeping information that is detrimental to the child's well-being from reaching her, as far as that requires",
  B5: "Confirming that a person is not a child, and the due diligence of Rule 10, as far as that requires",
};

// ---------------------------------------------------------------------------------------------- notice

export interface NoticeDataItem { id: string; label: string; detail?: string }
export interface NoticePurpose {
  id: string; name: string; description: string; dataItemIds: string[];
  basis: "CONSENT" | "LEGITIMATE_USE"; optional: boolean; retention: string;
}
export interface NoticeLabels {
  title: string; data: string; purposes: string; dataUsed: string; retention: string; withdraw: string; rights: string;
  complaints: string; contact: string; version: string; consent: string; legitimateUse: string; optional: string; needed: string;
  grievance: string; board: string; dpo: string; contactPerson: string; languages: string;
}
export interface NoticeTranslation {
  title?: string; intro?: string; withdraw?: string; rights?: string;
  dataItems?: Record<string, { label?: string; detail?: string }>;
  purposes?: Record<string, { name?: string; description?: string; retention?: string }>;
  labels?: Partial<NoticeLabels>;
}
export interface NoticeDraft {
  title: string;
  intro: string;
  dataItems: NoticeDataItem[];
  purposes: NoticePurpose[];
  withdraw: string;
  withdrawUrl: string;
  rights: string;
  rightsUrl: string;
  complaintUrl: string;
  translations: Record<string, NoticeTranslation>;
}
export interface NoticeContact {
  fiduciary: string; name: string; role: "DPO" | "CONTACT"; email: string; phone: string; address: string; grievanceUrl: string; grievanceDays: number;
}
/** What a published version stores: the draft plus the contact details as they were at publishing. */
export interface PublishedNotice extends NoticeDraft { contact: NoticeContact; websiteName: string }

export const LABELS: Record<string, NoticeLabels> & Record<"en" | "hi", NoticeLabels> = {
  en: {
    title: "Privacy notice", data: "Personal data we process", purposes: "Why we use it", dataUsed: "Data used", retention: "How long we keep it",
    withdraw: "Withdraw your consent", rights: "Your rights", complaints: "Grievances and complaints", contact: "Contact", version: "Version",
    consent: "With your consent", legitimateUse: "Legitimate use (section 7)", optional: "Optional", needed: "Needed for the service",
    grievance: "We respond to grievances within {days} days.",
    board: "If you are not satisfied with our response, you can complain to the Data Protection Board of India.",
    dpo: "Data Protection Officer", contactPerson: "Contact for questions about your personal data", languages: "Read this notice in",
  },
  hi: {
    title: "गोपनीयता सूचना", data: "हम कौन-सा व्यक्तिगत डेटा संसाधित करते हैं", purposes: "हम इसका उपयोग क्यों करते हैं", dataUsed: "उपयोग किया गया डेटा",
    retention: "हम इसे कब तक रखते हैं", withdraw: "अपनी सहमति वापस लें", rights: "आपके अधिकार", complaints: "शिकायत और परिवाद", contact: "संपर्क",
    version: "संस्करण", consent: "आपकी सहमति से", legitimateUse: "वैध उपयोग (धारा 7)", optional: "वैकल्पिक", needed: "सेवा के लिए आवश्यक",
    grievance: "हम शिकायतों का उत्तर {days} दिनों के भीतर देते हैं।",
    board: "यदि आप हमारे उत्तर से संतुष्ट नहीं हैं, तो आप भारतीय डेटा संरक्षण बोर्ड से शिकायत कर सकते हैं।",
    dpo: "डेटा संरक्षण अधिकारी", contactPerson: "आपके व्यक्तिगत डेटा से जुड़े प्रश्नों के लिए संपर्क", languages: "यह सूचना इस भाषा में पढ़ें",
  },  ...MORE_LABELS,
};

export const emptyNotice = (): NoticeDraft => ({
  title: "", intro: "", dataItems: [], purposes: [], withdraw: "", withdrawUrl: "", rights: "", rightsUrl: "", complaintUrl: BOARD_URL, translations: {},
});

export interface Problem { level: "error" | "warning"; field: string; message: string }

/** Rule 3 checks before publishing. Errors block publishing; warnings don't. */
export function checkNotice(d: NoticeDraft, contact: NoticeContact): Problem[] {
  const out: Problem[] = [];
  const err = (field: string, message: string) => out.push({ level: "error", field, message });
  const warn = (field: string, message: string) => out.push({ level: "warning", field, message });
  if (d.intro.trim().length < 20) err("intro", "Write a short introduction: who you are and what this notice covers.");
  if (!d.dataItems.length) err("dataItems", "List each item of personal data you process (Rule 3(b)(i): an itemised description).");
  if (!d.purposes.length) err("purposes", "Add at least one purpose (Rule 3(b)(ii)).");
  const ids = new Set(d.dataItems.map((x) => x.id));
  const used = new Set<string>();
  for (const p of d.purposes) {
    if (!p.name.trim()) err(`purposes.${p.id}`, "A purpose has no name.");
    if (p.description.trim().length < 20) err(`purposes.${p.id}`, `"${p.name || "Purpose"}": describe the goods, services or uses this processing enables (Rule 3(b)(ii)).`);
    const mine = p.dataItemIds.filter((x) => ids.has(x));
    if (!mine.length) err(`purposes.${p.id}`, `"${p.name || "Purpose"}": choose the personal data it uses.`);
    mine.forEach((x) => used.add(x));
    if (!p.retention.trim()) warn(`purposes.${p.id}`, `"${p.name || "Purpose"}": say how long the data is kept.`);
  }
  for (const x of d.dataItems) {
    if (!x.label.trim()) err(`dataItems.${x.id}`, "A data item has no name.");
    else if (!used.has(x.id)) warn(`dataItems.${x.id}`, `"${x.label}" is not used by any purpose. Remove it or link it to a purpose.`);
  }
  if (!d.withdraw.trim() && !d.withdrawUrl.trim()) err("withdraw", "Explain how to withdraw consent, as easily as it was given (Rule 3(c)(i)).");
  if (!d.rights.trim() && !d.rightsUrl.trim()) err("rights", "Explain how to exercise rights: access, correction, erasure, grievance, nomination (Rule 3(c)(ii)).");
  if (!d.complaintUrl.trim()) err("complaintUrl", "Link to the Data Protection Board for complaints (Rule 3(c)(iii)).");
  if (!contact.email.trim() && !contact.phone.trim()) err("contact", "Add the contact person's email or phone in DPDP settings (section 8(9), Rule 9).");
  if (!contact.name.trim()) warn("contact", "Name the Data Protection Officer or contact person in DPDP settings.");
  for (const [lang, t] of Object.entries(d.translations)) {
    if (!NOTICE_LANGUAGES[lang] || lang === "en") { err(`translations.${lang}`, `Unknown language "${lang}".`); continue; }
    const missing = [
      !t.intro?.trim() && "introduction",
      d.dataItems.some((x) => !t.dataItems?.[x.id]?.label?.trim()) && "data items",
      d.purposes.some((p) => !t.purposes?.[p.id]?.name?.trim() || !t.purposes?.[p.id]?.description?.trim()) && "purposes",
    ].filter(Boolean);
    if (missing.length) warn(`translations.${lang}`, `${NOTICE_LANGUAGES[lang]}: ${missing.join(", ")} not translated yet; English is shown there.`);
  }
  return out;
}

/** Normalises a draft from the editor: trims, drops unknown ids, caps sizes. */
export function cleanNotice(d: NoticeDraft): NoticeDraft {
  const s = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  const dataItems = d.dataItems.slice(0, 200).map((x) => ({ id: s(x.id, 40), label: s(x.label, 200), ...(x.detail?.trim() ? { detail: s(x.detail, 500) } : {}) }));
  const ids = new Set(dataItems.map((x) => x.id));
  const purposes = d.purposes.slice(0, 100).map((p) => ({
    id: s(p.id, 40), name: s(p.name, 200), description: s(p.description, 2000), dataItemIds: [...new Set(p.dataItemIds)].filter((x) => ids.has(x)),
    basis: p.basis === "LEGITIMATE_USE" ? "LEGITIMATE_USE" as const : "CONSENT" as const, optional: !!p.optional, retention: s(p.retention, 500),
  }));
  const translations: Record<string, NoticeTranslation> = {};
  for (const [lang, t] of Object.entries(d.translations ?? {})) {
    if (!NOTICE_LANGUAGES[lang] || lang === "en") continue;
    const items: NoticeTranslation["dataItems"] = {}, ps: NoticeTranslation["purposes"] = {};
    for (const x of dataItems) { const v = t.dataItems?.[x.id]; if (v?.label?.trim() || v?.detail?.trim()) items[x.id] = { label: s(v.label, 200), detail: s(v.detail, 500) }; }
    for (const p of purposes) { const v = t.purposes?.[p.id]; if (v) ps[p.id] = { name: s(v.name, 200), description: s(v.description, 2000), retention: s(v.retention, 500) }; }
    const labels: Partial<NoticeLabels> = {};
    for (const [k, v] of Object.entries(t.labels ?? {})) if (k in LABELS.en && String(v ?? "").trim()) labels[k as keyof NoticeLabels] = s(v, 300);
    translations[lang] = { title: s(t.title, 200), intro: s(t.intro, 4000), withdraw: s(t.withdraw, 2000), rights: s(t.rights, 2000), dataItems: items, purposes: ps, labels };
  }
  return {
    title: s(d.title, 200), intro: s(d.intro, 4000), dataItems, purposes, withdraw: s(d.withdraw, 2000), withdrawUrl: s(d.withdrawUrl, 500),
    rights: s(d.rights, 2000), rightsUrl: s(d.rightsUrl, 500), complaintUrl: s(d.complaintUrl, 500) || BOARD_URL, translations,
  };
}

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const safeUrl = (u: string) => (/^https?:\/\//i.test(u.trim()) ? u.trim() : /^mailto:[^\s]+$/i.test(u.trim()) ? u.trim() : "");
const para = (t: string) => esc(t).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");

/** The notice in one language as plain data (for the JSON endpoint and the guardian page). */
export function localise(n: PublishedNotice, lang: string) {
  const t = (lang !== "en" && n.translations[lang]) || {};
  const L: NoticeLabels = { ...LABELS.en, ...(lang !== "en" ? LABELS[lang] ?? {} : {}), ...(t.labels ?? {}) };
  return {
    lang, labels: L,
    title: t.title || (lang !== "en" && (!n.title || n.title === LABELS.en.title) ? L.title : n.title || L.title), intro: t.intro || n.intro,
    dataItems: n.dataItems.map((x) => ({ id: x.id, label: t.dataItems?.[x.id]?.label || x.label, detail: t.dataItems?.[x.id]?.detail || x.detail || "" })),
    purposes: n.purposes.map((p) => ({
      id: p.id, name: t.purposes?.[p.id]?.name || p.name, description: t.purposes?.[p.id]?.description || p.description,
      retention: t.purposes?.[p.id]?.retention || p.retention, basis: p.basis, optional: p.optional, dataItemIds: p.dataItemIds,
    })),
    withdraw: t.withdraw || n.withdraw, withdrawUrl: n.withdrawUrl, rights: t.rights || n.rights, rightsUrl: n.rightsUrl,
    complaintUrl: n.complaintUrl, contact: n.contact, websiteName: n.websiteName,
  };
}

/** The public notice page: standalone, readable without anything else (Rule 3(a)), with a language menu. */
/** Styles for the public notice page, served as a file so a strict Content-Security-Policy (style-src 'self') applies. */
export const NOTICE_CSS = `body{margin:0;background:#f6f7f9;color:#1b2430;font:16px/1.6 system-ui,-apple-system,"Segoe UI","Noto Sans",sans-serif}
main{max-width:760px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:1.7rem;line-height:1.25;margin:0 0 4px}h2{font-size:1.15rem;margin:32px 0 8px;padding-top:16px;border-top:1px solid #dde2e8}
.meta{color:#5b6573;font-size:.9rem}.card{background:#fff;border:1px solid #dde2e8;border-radius:10px;padding:14px 16px;margin:10px 0}
.card h3{margin:0 0 4px;font-size:1rem}.tag{display:inline-block;font-size:.78rem;border:1px solid #c5ccd5;border-radius:99px;padding:0 8px;margin-inline-end:6px;color:#3b4652}
ul{padding-inline-start:20px}a{color:#0b5cad}nav{margin:12px 0 0;font-size:.9rem}nav a{margin-inline-end:10px}
table{border-collapse:collapse;width:100%;font-size:.95rem}td,th{text-align:start;border-bottom:1px solid #e6e9ee;padding:6px 4px;vertical-align:top}
`;

export function renderNoticeHtml(n: PublishedNotice, o: { lang: string; version: number; publishedAt: Date; selfUrl: string; cssHref: string }): string {
  const v = localise(n, o.lang);
  const L = v.labels;
  const langs = ["en", ...Object.keys(n.translations).filter((l) => NOTICE_LANGUAGES[l])];
  const label = new Map(v.dataItems.map((x) => [x.id, x.label]));
  const link = (u: string, text: string) => (safeUrl(u) ? `<a href="${esc(safeUrl(u))}" rel="noopener noreferrer">${esc(text)}</a>` : "");
  const c = v.contact;
  const sep = o.selfUrl.includes("?") ? "&" : "?";
  return `<!doctype html>
<html lang="${esc(o.lang)}"${RTL.has(o.lang) ? ' dir="rtl"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(v.title)} – ${esc(c.fiduciary)}</title>
<link rel="stylesheet" href="${esc(o.cssHref)}"></head><body><main>
<h1>${esc(v.title)}</h1>
<p class="meta">${esc(c.fiduciary)}${v.websiteName ? ` · ${esc(v.websiteName)}` : ""} · ${esc(L.version)} ${o.version} · ${humanDate(o.publishedAt)}</p>
${langs.length > 1 ? `<nav aria-label="${esc(L.languages)}">${esc(L.languages)}: ${langs.map((l) => l === o.lang ? `<strong>${esc(NOTICE_LANGUAGES[l])}</strong>` : `<a href="${esc(`${o.selfUrl}${sep}lang=${l}`)}" hreflang="${l}">${esc(NOTICE_LANGUAGES[l])}</a>`).join(" ")}</nav>` : ""}
${para(v.intro)}
<h2>${esc(L.data)}</h2>
<table><tbody>${v.dataItems.map((x) => `<tr><th scope="row">${esc(x.label)}</th><td>${esc(x.detail)}</td></tr>`).join("")}</tbody></table>
<h2>${esc(L.purposes)}</h2>
${v.purposes.map((p) => `<div class="card"><h3>${esc(p.name)}</h3>
<p><span class="tag">${esc(p.basis === "CONSENT" ? L.consent : L.legitimateUse)}</span><span class="tag">${esc(p.optional ? L.optional : L.needed)}</span></p>
${para(p.description)}
<p><strong>${esc(L.dataUsed)}:</strong> ${p.dataItemIds.map((id) => esc(label.get(id) ?? "")).filter(Boolean).join(", ")}</p>
${p.retention ? `<p><strong>${esc(L.retention)}:</strong> ${esc(p.retention)}</p>` : ""}</div>`).join("\n")}
<h2>${esc(L.withdraw)}</h2>
${para(v.withdraw)}${v.withdrawUrl ? `<p>${link(v.withdrawUrl, v.withdrawUrl)}</p>` : ""}
<h2>${esc(L.rights)}</h2>
${para(v.rights)}${v.rightsUrl ? `<p>${link(v.rightsUrl, v.rightsUrl)}</p>` : ""}
<h2>${esc(L.complaints)}</h2>
<p>${esc(L.grievance.replace("{days}", String(c.grievanceDays)))}${c.grievanceUrl ? ` ${link(c.grievanceUrl, c.grievanceUrl)}` : ""}</p>
<p>${esc(L.board)} ${link(v.complaintUrl, v.complaintUrl)}</p>
<h2>${esc(L.contact)}</h2>
<p><strong>${esc(c.role === "DPO" ? L.dpo : L.contactPerson)}</strong><br>${[c.name, c.email && link(`mailto:${c.email}`, c.email), esc(c.phone), esc(c.address)].filter(Boolean).map((x) => (x === c.name ? esc(x) : x)).join("<br>")}</p>
</main></body></html>`;
}

// ---------------------------------------------------------------------------------------------- retention

export interface RetentionRule { anchor: "LAST_ACTIVITY" | "PURPOSE_END" | "COLLECTED"; periodDays: number; lawDays: number | null; thirdSchedule: boolean }
export interface RetentionDates { collectedAt: Date; lastActivityAt: Date; purposeEndedAt: Date | null }
const DAY_MS = 86_400_000;

/**
 * When the data must be erased: the rule's period from its anchor date, kept longer when a law requires it
 * (section 8(7)); for Third Schedule classes never earlier than three years after the Rules' commencement.
 * null = no date yet (waiting for the purpose to end).
 */
export function erasureDueAt(rule: RetentionRule, d: RetentionDates): Date | null {
  const anchor = rule.anchor === "LAST_ACTIVITY" ? d.lastActivityAt : rule.anchor === "PURPOSE_END" ? d.purposeEndedAt : d.collectedAt;
  if (!anchor) return null;
  const days = Math.max(rule.periodDays, rule.lawDays ?? 0);
  let due = anchor.getTime() + days * DAY_MS;
  if (rule.thirdSchedule) due = Math.max(due, Date.parse(THIRD_SCHEDULE_FLOOR) + THIRD_SCHEDULE_DAYS * DAY_MS);
  return new Date(due);
}

/** Rule 8(2): the person is told at least 48 hours before erasure; we send 50 hours ahead to absorb worker delays. */
export const NOTICE_LEAD_MS = 50 * 3_600_000;
export const NOTICE_MIN_MS = 48 * 3_600_000;

export function erasureNoticeText(o: { orgName: string; purpose: string; dueAt: Date }) {
  const when = o.dueAt.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  return {
    subject: `Your data with ${o.orgName} will be erased on ${humanDate(o.dueAt)}`,
    body: `We keep your personal data for "${o.purpose}" only as long as needed. Because you have not used this service or contacted us for some time, `
      + `we will erase this data on ${when}.\n\nIf you want us to keep it, log in to your account or contact us before then. `
      + `You don't need to do anything if you are happy for it to be erased.`,
  };
}

// ---------------------------------------------------------------------------------------------- guardians

export const ID_TYPES = { PAN: "PAN card", PASSPORT: "Passport", DRIVING_LICENCE: "Driving licence", VOTER_ID: "Voter ID", AADHAAR: "Aadhaar (masked: last 4 digits only)", OTHER: "Other government ID" } as const;
export const ORDER_AUTHORITIES = { COURT: "Court of law", DESIGNATED_AUTHORITY: "Designated authority", LOCAL_LEVEL_COMMITTEE: "Local level committee" } as const;

/** Age in whole years on a date (for the "adult" test of Rule 10(2)(a): eighteen years completed). */
export function ageOn(dob: string, at = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const born = new Date(Date.UTC(y, mo - 1, d));
  if (born.getUTCMonth() !== mo - 1 || born.getTime() > at.getTime() || y < 1900) return null;
  let age = at.getUTCFullYear() - y;
  if (at.getUTCMonth() < mo - 1 || (at.getUTCMonth() === mo - 1 && at.getUTCDate() < d)) age--;
  return age;
}

// ---------------------------------------------------------------------------------------------- readiness

/** Things only a person can confirm. `when` limits an item to organizations it applies to. */
export interface Attestation { code: string; area: string; title: string; help: string; ref: string; when?: (s: { isSdf: boolean; children: string; thirdSchedule: string; disability: boolean }) => boolean }
export const ATTESTATIONS: Attestation[] = [
  { code: "SECURITY", area: "Security", ref: "s.8(5), Rule 6", title: "Reasonable security safeguards are in place",
    help: "Encryption, masking or tokenisation of personal data; access control; logs and monitoring of access; backups; and these measures written into contracts with processors." },
  { code: "LOGS_ONE_YEAR", area: "Security", ref: "Rule 6(1)(e), Rule 8(3)", title: "Processing logs and related personal data are kept for at least one year",
    help: "Keep access logs and traffic data for a year from processing (for the purposes in the Seventh Schedule), then erase them unless a law needs them longer. ANTIMORA keeps its own consent and audit records for longer than a year." },
  { code: "PROCESSOR_CONTRACTS", area: "Security", ref: "s.8(2), Rule 6(1)(f)", title: "Data processors work under a contract",
    help: "Every vendor that processes personal data for you has a valid contract that includes security safeguards and erasure." },
  { code: "BREACH_PLAN", area: "Breaches", ref: "s.8(6), Rule 7", title: "Staff know how to report a breach internally",
    help: "Anyone who notices a breach knows to report it at once, so the people affected and the Board can be told without delay and the full report sent within 72 hours." },
  { code: "TRANSFERS", area: "Transfers", ref: "s.16, Rule 15", title: "Transfers outside India are reviewed",
    help: "You know which personal data leaves India and check government orders that restrict transfers to particular countries or for particular data." },
  { code: "LEGITIMATE_USES", area: "Notice and consent", ref: "s.7", title: "Processing without consent is limited to legitimate uses",
    help: "Where you rely on section 7 (for example data the person gave voluntarily for a specific purpose, employment, legal duties or emergencies), it is recorded and the person was not refused a service for not consenting to unrelated purposes (s.6(1))." },
  { code: "CHILD_NO_TRACKING", area: "Children and guardians", ref: "s.9(3)", title: "No tracking, behavioural monitoring or targeted advertising directed at children",
    help: "Mark signed-in children with ConsentOS.setChild(true) on your website so analytics and advertising stay off for them, and switch off ad targeting of children elsewhere.",
    when: (s) => s.children !== "NO" },
  { code: "SDF_DPO", area: "Significant Data Fiduciary", ref: "s.10(2)(a)", title: "A Data Protection Officer based in India is appointed",
    help: "Responsible to the Board of Directors, and the point of contact for grievances.", when: (s) => s.isSdf },
  { code: "SDF_AUDITOR", area: "Significant Data Fiduciary", ref: "s.10(2)(b)", title: "An independent data auditor is appointed", help: "", when: (s) => s.isSdf },
  { code: "SDF_DPIA", area: "Significant Data Fiduciary", ref: "s.10(2)(c), Rule 13(1)", title: "DPIA and audit done in the last 12 months, report given to the Board",
    help: "Once every twelve months, with the significant observations reported to the Data Protection Board.", when: (s) => s.isSdf },
  { code: "SDF_ALGORITHMS", area: "Significant Data Fiduciary", ref: "Rule 13(3)", title: "Technical measures, including algorithms, are checked for risks to people's rights",
    help: "Due diligence that algorithmic software used for processing does not pose a risk to the rights of Data Principals.", when: (s) => s.isSdf },
  { code: "SDF_LOCALISATION", area: "Significant Data Fiduciary", ref: "Rule 13(4)", title: "Data the government specifies stays in India",
    help: "Personal data and related traffic data specified by the committee under Rule 13(4) is processed only in India.", when: (s) => s.isSdf },
];
