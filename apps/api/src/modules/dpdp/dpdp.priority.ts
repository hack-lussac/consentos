/**
 * Turns DPDP checks into a risk-weighted score and a ranked list of next actions.
 *
 * Weight = how much a gap exposes the organization (3 high, 2 medium, 1 low): duties with large penalties under the
 * Schedule to the Act (security safeguards, breach intimation, children) and the core of consent (notice) weigh most.
 * A passed check earns its full weight, a warning half, a failure nothing; checks that don't apply are left out.
 * Pure functions: used by the readiness checklist and the website scanner alike.
 */

export type CheckStatus = "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE";
export interface Scored { code: string; status: CheckStatus; title: string; area: string; ref: string; summary: string; fix?: string; action?: string }
export type Priority = "High" | "Medium" | "Low";

const WEIGHTS: Record<string, number> = {
  // readiness checklist
  NOTICE: 3, NOTICE_AT_CONSENT: 3, NOTICE_LANGUAGES: 1, CONSENT_MANAGERS: 1, CONTACT: 2, GRIEVANCE: 3, BREACHES: 3,
  RETENTION_RULES: 2, THIRD_SCHEDULE: 2, ERASURE: 2, CHILDREN: 3, GUARDIANS: 2,
  SECURITY: 3, LOGS_ONE_YEAR: 1, PROCESSOR_CONTRACTS: 2, BREACH_PLAN: 2, TRANSFERS: 1, LEGITIMATE_USES: 2, CHILD_NO_TRACKING: 3,
  SDF_DPO: 3, SDF_AUDITOR: 3, SDF_DPIA: 3, SDF_ALGORITHMS: 2, SDF_LOCALISATION: 3,
  // website scan
  SITE_HTTPS: 2, SITE_BANNER: 3, SITE_TRACKERS: 3, SITE_COOKIES: 3, SITE_CONSENT_MODE: 1, SITE_NOTICE_LINK: 3,
  SITE_NOTICE_DPDP: 2, SITE_WITHDRAW: 2, SITE_RIGHTS: 2, SITE_BOARD: 1, SITE_CONTACT: 2, SITE_LANGUAGES: 1, SITE_REQUESTS: 2, SITE_CHILDREN: 1,
  SITE_HSTS: 2, SITE_HTTP_REDIRECT: 2, SITE_HEADERS: 1, SITE_COOKIE_FLAGS: 2, SITE_MIXED: 1, SITE_SECURITY_TXT: 1,
  SITE_FORMS: 3, SITE_PRECHECKED: 2, SITE_FORM_SECURITY: 2, SITE_MINIMISATION: 2, SITE_AGE_GATE: 2, SITE_REJECT: 2,
  SITE_PURPOSE: 2, SITE_CATEGORIES: 2, SITE_RETENTION: 2, SITE_SHARING: 2, SITE_TRANSFER: 1, SITE_UPDATED: 1,
};

/** What to do about a failed or open check, in one imperative line. */
const ACTIONS: Record<string, string> = {
  NOTICE: "Publish a DPDP privacy notice for each website",
  NOTICE_AT_CONSENT: "Link the privacy notice from the consent banner",
  NOTICE_LANGUAGES: "Add a Hindi or other Indian-language version of the notice",
  CONSENT_MANAGERS: "Fix the Consent Manager connection",
  CONTACT: "Publish a contact person or Data Protection Officer for privacy questions",
  GRIEVANCE: "Answer the privacy requests and grievances that are overdue",
  BREACHES: "Report the overdue breach to the Board and the people affected",
  RETENTION_RULES: "Set how long each kind of personal data is kept",
  THIRD_SCHEDULE: "Switch on three-year erasure for inactive users",
  ERASURE: "Make sure people can be told 48 hours before their data is erased",
  CHILDREN: "Get verifiable parental consent before using children’s data",
  GUARDIANS: "Verify lawful guardians against their appointment",
  SITE_HTTPS: "Serve the website over HTTPS only",
  SITE_BANNER: "Add a consent banner before any optional tracking runs",
  SITE_TRACKERS: "Hold analytics and advertising tags until the visitor agrees",
  SITE_COOKIES: "Stop setting optional cookies before consent",
  SITE_CONSENT_MODE: "Turn on Google Consent Mode v2 for Google tags",
  SITE_NOTICE_LINK: "Link a privacy notice from every page",
  SITE_NOTICE_DPDP: "Update the privacy notice for the DPDP Act",
  SITE_WITHDRAW: "Explain in the notice how to withdraw consent, as easily as it was given",
  SITE_RIGHTS: "List people’s rights in the notice: summary, correction, erasure, nominee, grievance",
  SITE_BOARD: "Say in the notice how to complain to the Data Protection Board",
  SITE_CONTACT: "Publish a grievance officer or DPO contact in the notice",
  SITE_LANGUAGES: "Offer the notice in Hindi or another Indian language",
  SITE_REQUESTS: "Give people a form or address to make privacy requests",
  SITE_CHILDREN: "Say how children’s data is handled and how parents give consent",
  SITE_HSTS: "Send a Strict-Transport-Security header of at least 180 days",
  SITE_HTTP_REDIRECT: "Redirect every http:// address to https://",
  SITE_HEADERS: "Add the standard protective headers (CSP, nosniff, clickjacking, Referrer-Policy)",
  SITE_COOKIE_FLAGS: "Add Secure, HttpOnly and SameSite to the cookies your server sets",
  SITE_MIXED: "Load every script, frame and image over https://",
  SITE_SECURITY_TXT: "Publish /.well-known/security.txt with a contact for security reports",
  SITE_FORMS: "Add a consent line and a privacy notice link to every form that collects personal data",
  SITE_PRECHECKED: "Untick pre-ticked consent and marketing boxes",
  SITE_FORM_SECURITY: "Send form data only to https:// addresses",
  SITE_MINIMISATION: "Remove ID and date-of-birth fields you don’t truly need, and explain the rest in the notice",
  SITE_AGE_GATE: "Explain parental consent in the notice wherever you ask about age",
  SITE_REJECT: "Show a reject or necessary-only button as prominent as accept",
  SITE_PURPOSE: "State in the notice what each kind of data is used for",
  SITE_CATEGORIES: "List the personal data you collect in the notice",
  SITE_RETENTION: "Say in the notice how long data is kept",
  SITE_SHARING: "Say in the notice who your data is shared with",
  SITE_TRANSFER: "Disclose transfers of data outside India in the notice",
  SITE_UPDATED: "Show a last-updated date on the notice",
};

export const weightOf = (code: string) => WEIGHTS[code] ?? 2;
export const priorityOf = (code: string): Priority => (weightOf(code) >= 3 ? "High" : weightOf(code) === 2 ? "Medium" : "Low");
const CREDIT: Record<CheckStatus, number> = { PASS: 1, WARN: 0.5, FAIL: 0, NOT_APPLICABLE: 0 };

/** 0–100, weighted by risk; null when nothing applies. */
export function weightedScore(checks: Pick<Scored, "code" | "status">[]): number | null {
  const counted = checks.filter((c) => c.status !== "NOT_APPLICABLE");
  const total = counted.reduce((n, c) => n + weightOf(c.code), 0);
  if (!total) return null;
  return Math.round((counted.reduce((n, c) => n + weightOf(c.code) * CREDIT[c.status], 0) / total) * 100);
}

export interface NextAction { code: string; action: string; why: string; priority: Priority; status: "FAIL" | "WARN"; area: string; ref: string; fix: string; gain: number }

/**
 * Open checks, most urgent first: failures before warnings at the same weight, heavier before lighter.
 * `gain` = score points the organization would gain by fixing it.
 */
export function nextActions(checks: Scored[]): NextAction[] {
  const counted = checks.filter((c) => c.status !== "NOT_APPLICABLE");
  const total = counted.reduce((n, c) => n + weightOf(c.code), 0) || 1;
  return checks
    .filter((c): c is Scored & { status: "FAIL" | "WARN" } => c.status === "FAIL" || c.status === "WARN")
    .map((c) => ({
      code: c.code, action: c.action ?? ACTIONS[c.code] ?? (c.status === "WARN" ? `Confirm: ${c.title}` : c.title),
      why: c.summary, priority: priorityOf(c.code), status: c.status, area: c.area, ref: c.ref, fix: c.fix ?? "",
      gain: Math.max(1, Math.round((weightOf(c.code) * (1 - CREDIT[c.status]) / total) * 100)),
      rank: weightOf(c.code) * (c.status === "FAIL" ? 2 : 1),
    }))
    .sort((a, b) => b.rank - a.rank || b.gain - a.gain)
    .map(({ rank: _rank, ...a }) => a);
}

/** A short verdict for the score. */
export function band(score: number | null): { label: string; tone: "good" | "fair" | "poor" } {
  if (score === null) return { label: "Not enough to score yet", tone: "fair" };
  if (score >= 85) return { label: "Largely ready", tone: "good" };
  if (score >= 60) return { label: "Partly ready", tone: "fair" };
  return { label: "Not ready", tone: "poor" };
}
