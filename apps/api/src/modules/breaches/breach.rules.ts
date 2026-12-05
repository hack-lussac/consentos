/**
 * Breach rules with no database access: stages, deadlines, assessment, severity and notice drafts.
 * Product logic based on DPDP Rules 2025 (Rule 7), GDPR Art. 33/34 and the CERT-In Directions (2022);
 * operational support, not legal advice.
 */
export const STAGES = ["REPORTED", "ASSESSING", "CONTAINING", "NOTIFYING", "REMEDIATING", "CLOSED", "NOT_REPORTABLE"] as const;
export type Stage = (typeof STAGES)[number];
export const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const DEADLINE_KINDS = ["BOARD_INITIAL", "BOARD_REPORT", "PEOPLE", "CERT_IN", "GDPR_SA"] as const;
export type DeadlineKind = (typeof DEADLINE_KINDS)[number];
export const REGULATOR_KINDS: DeadlineKind[] = ["BOARD_INITIAL", "BOARD_REPORT", "CERT_IN", "GDPR_SA"];

export const DEADLINE_LABEL: Record<DeadlineKind, string> = {
  BOARD_INITIAL: "Data Protection Board: initial intimation",
  BOARD_REPORT: "Data Protection Board: detailed report",
  PEOPLE: "Affected people",
  CERT_IN: "CERT-In incident report",
  GDPR_SA: "GDPR supervisory authority",
};

const HOUR = 3_600_000;
/**
 * Hours from "aware at" to each deadline. BOARD_REPORT and GDPR_SA are the 72 hours in the rules. The
 * rules say "without delay" for the initial intimation and for people; ConsentOS sets a 24-hour target.
 * CERT_IN is the 6 hours in the CERT-In Directions.
 */
export const DEADLINE_HOURS: Record<DeadlineKind, number> = { BOARD_INITIAL: 24, BOARD_REPORT: 72, PEOPLE: 24, CERT_IN: 6, GDPR_SA: 72 };

export function deadlinesFor(awareAt: Date, opts: { certIn: boolean; gdpr: boolean }): { kind: DeadlineKind; dueAt: Date }[] {
  return DEADLINE_KINDS.filter((k) => (k === "CERT_IN" ? opts.certIn : k === "GDPR_SA" ? opts.gdpr : true)).map((kind) => ({
    kind,
    dueAt: new Date(awareAt.getTime() + DEADLINE_HOURS[kind] * HOUR),
  }));
}

/** Allowed next stages. Conditions are checked by `transitionProblem`. */
export const NEXT: Record<Stage, Stage[]> = {
  REPORTED: ["ASSESSING"],
  ASSESSING: ["CONTAINING", "NOT_REPORTABLE"],
  CONTAINING: ["NOTIFYING"],
  NOTIFYING: ["REMEDIATING"],
  REMEDIATING: ["CLOSED"],
  CLOSED: [],
  NOT_REPORTABLE: ["ASSESSING"],
};

export interface TransitionFacts {
  reportable: boolean | null;
  requiredNotices: DeadlineKind[];
  sentNotices: DeadlineKind[];
  hasPeople: boolean;
  rootCause: string;
}

/** Why a move is not allowed, or null when it is. */
export function transitionProblem(from: Stage, to: Stage, f: TransitionFacts): string | null {
  if (!NEXT[from].includes(to)) return `A breach in stage ${from} can't move to ${to}.`;
  if (to === "CONTAINING" && f.reportable !== true) return "Record the assessment as reportable before containment and notification.";
  if (to === "NOT_REPORTABLE" && f.reportable !== false) return "Record the assessment as not reportable first, with the reasons.";
  if (to === "REMEDIATING") {
    const missing = f.requiredNotices.filter((k) => !f.sentNotices.includes(k));
    if (missing.length) return `Send these first: ${missing.map((k) => DEADLINE_LABEL[k]).join(", ")}.`;
  }
  if (to === "CLOSED" && f.rootCause.trim().length < 10) return "Write down the root cause before closing.";
  return null;
}

/** Notices a reportable breach must have sent before remediation. */
export function requiredNotices(i: { certInApplies: boolean; gdprApplies: boolean; gdprNotifyAuthority: boolean; hasPeople: boolean }): DeadlineKind[] {
  const out: DeadlineKind[] = ["BOARD_INITIAL", "BOARD_REPORT"];
  if (i.hasPeople) out.push("PEOPLE");
  if (i.certInApplies) out.push("CERT_IN");
  if (i.gdprApplies && i.gdprNotifyAuthority) out.push("GDPR_SA");
  return out;
}

// ---------------------------------------------------------------------------------------- assessment
export interface AssessmentAnswers {
  personalData: boolean;
  /** Confidentiality: disclosed or accessed. Integrity: altered. Availability: lost or unavailable. */
  impact: { confidentiality: boolean; integrity: boolean; availability: boolean };
  sensitiveData: boolean;
  childrenData: boolean;
  /** Data was strongly encrypted and the key was not exposed. */
  encrypted: boolean;
  likelyHarm: "NONE" | "LOW" | "MEDIUM" | "HIGH";
  peopleEstimate: number | null;
  notes: string;
}

export interface AssessmentResult {
  reportable: boolean;
  severity: Severity;
  gdprNotifyAuthority: boolean;
  gdprNotifyPeople: boolean;
  reasons: string[];
}

export function assess(a: AssessmentAnswers, gdprApplies: boolean): AssessmentResult {
  const reasons: string[] = [];
  const any = a.impact.confidentiality || a.impact.integrity || a.impact.availability;
  // DPDP: every personal data breach is reported to the Board and the affected people; there is no risk threshold.
  const reportable = a.personalData && any;
  if (!a.personalData) reasons.push("No personal data was involved, so this is not a personal data breach.");
  else if (!any) reasons.push("Personal data was not disclosed, altered or lost, so no breach of it occurred.");
  else reasons.push("Personal data was affected. Under the DPDP Rules every personal data breach is reported to the Board and to the people affected.");

  let severity: Severity = "LOW";
  const n = a.peopleEstimate ?? 0;
  if (a.likelyHarm === "MEDIUM" || n > 100) severity = "MEDIUM";
  if (a.likelyHarm === "HIGH" || a.sensitiveData || a.childrenData || n > 10_000) severity = "HIGH";
  if ((a.likelyHarm === "HIGH" && (a.sensitiveData || a.childrenData)) || n > 100_000) severity = "CRITICAL";
  if (a.encrypted && severity !== "LOW") {
    severity = severity === "CRITICAL" ? "HIGH" : severity === "HIGH" ? "MEDIUM" : "LOW";
    reasons.push("The data was encrypted and the key was not exposed, which lowers the severity.");
  }
  if (a.sensitiveData) reasons.push("Sensitive data (such as financial, health or identity numbers) was involved.");
  if (a.childrenData) reasons.push("Children's data was involved.");
  if (n) reasons.push(`About ${n.toLocaleString("en-IN")} people may be affected.`);

  // GDPR Art. 33: notify unless unlikely to result in a risk. Art. 34: tell people when the risk is high.
  const gdprNotifyAuthority = gdprApplies && reportable && !(a.likelyHarm === "NONE" && a.encrypted);
  const gdprNotifyPeople = gdprApplies && reportable && (a.likelyHarm === "HIGH" || severity === "CRITICAL") && !a.encrypted;
  if (gdprApplies && reportable) {
    reasons.push(gdprNotifyAuthority ? "GDPR applies: the supervisory authority must be notified within 72 hours." : "GDPR applies, but the breach is unlikely to result in a risk; record it without notifying the authority.");
  }
  return { reportable, severity, gdprNotifyAuthority, gdprNotifyPeople, reasons };
}

// ---------------------------------------------------------------------------------------- notice drafts
export interface NoticeFacts {
  orgName: string;
  reference: string;
  title: string;
  description: string;
  beganAt: Date | null;
  awareAt: Date;
  containedAt: Date | null;
  systems: string[];
  dataCategories: string[];
  peopleEstimate: number | null;
  severity: Severity;
  mitigation: string;
  rootCause: string;
  contactDetails: string;
}

const when = (d: Date | null) => (d ? d.toISOString().replace("T", " ").slice(0, 16) + " UTC" : "not yet known");
const listOr = (xs: string[], none: string) => (xs.length ? xs.join(", ") : none);

/** A first draft for each notice, filled from the incident. People edit and approve before sending. */
export function draftNotice(kind: DeadlineKind, f: NoticeFacts): { subject: string; body: string } {
  const contact = f.contactDetails.trim() || `[Add the contact person for questions about this breach at ${f.orgName}]`;
  const mitigation = f.mitigation.trim() || "[Describe the steps taken to contain the breach and reduce its effects]";
  if (kind === "PEOPLE") {
    return {
      subject: `Important: a data security incident at ${f.orgName} that may affect you`,
      body: [
        `We are writing to tell you about a security incident at ${f.orgName} that involved some of your personal data.`,
        ``,
        `What happened: ${f.description.trim() || f.title}`,
        `When: it began ${when(f.beganAt)} and we became aware of it ${when(f.awareAt)}.`,
        `What information was involved: ${listOr(f.dataCategories, "[list the kinds of personal data involved]")}.`,
        ``,
        `What this could mean for you: [describe the likely consequences in plain words].`,
        ``,
        `What we are doing: ${mitigation}`,
        ``,
        `What you can do: [for example, change your password, watch for suspicious messages or transactions, and do not share one-time codes with anyone].`,
        ``,
        `Questions: ${contact}`,
        ``,
        `Reference: ${f.reference}`,
      ].join("\n"),
    };
  }
  const regulator =
    kind === "CERT_IN" ? "CERT-In" : kind === "GDPR_SA" ? "the supervisory authority" : "the Data Protection Board of India";
  const header = [
    `Data fiduciary: ${f.orgName}`,
    `Breach reference: ${f.reference}`,
    `Title: ${f.title}`,
    `Began: ${when(f.beganAt)}`,
    `Became aware: ${when(f.awareAt)}`,
    `Contained: ${when(f.containedAt)}`,
    `Systems: ${listOr(f.systems, "not yet known")}`,
    `Personal data involved: ${listOr(f.dataCategories, "not yet known")}`,
    `People affected (estimate): ${f.peopleEstimate ?? "not yet known"}`,
    `Severity (internal): ${f.severity.toLowerCase()}`,
  ];
  if (kind === "BOARD_INITIAL") {
    return {
      subject: `Intimation of personal data breach ${f.reference} – ${f.orgName}`,
      body: [
        `To ${regulator},`,
        ``,
        `${f.orgName} intimates a personal data breach. Description, nature, extent, timing and location:`,
        f.description.trim() || f.title,
        ``,
        ...header,
        ``,
        `Likely impact: [describe the likely impact on the people affected].`,
        ``,
        `A detailed report will follow within 72 hours of becoming aware of the breach.`,
        ``,
        `Contact: ${contact}`,
      ].join("\n"),
    };
  }
  return {
    subject: `${kind === "BOARD_REPORT" ? "Detailed report" : "Report"} on personal data breach ${f.reference} – ${f.orgName}`,
    body: [
      `To ${regulator},`,
      ``,
      ...header,
      ``,
      `1. Description of the breach: ${f.description.trim() || f.title}`,
      `2. Facts and circumstances: [add the broad facts and the events that led to the breach].`,
      `3. Measures to mitigate risk: ${mitigation}`,
      `4. Findings on the person who caused the breach, if known: ${f.rootCause.trim() || "[add once known]"}`,
      `5. Remedial measures to prevent recurrence: [add].`,
      `6. Intimations to the people affected: [summarise when and how they were told].`,
      ``,
      `Contact: ${contact}`,
    ].join("\n"),
  };
}

/** Keyed fingerprint of an email address (the same person is stored once per incident). */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}
