/**
 * Explainable vendor risk score. Every point comes from a named factor, so a reviewer can see exactly why a vendor is rated
 * the way it is. "Inherent" is the risk of the relationship before any controls; "gaps" are what is missing or open today.
 * Residual risk = inherent + gaps. Nothing here is random or learned: the same facts always give the same score.
 */
export type Criticality = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export interface Factor { kind: "inherent" | "gap"; label: string; points: number }
export interface ScoreInput {
  status: string; criticality: Criticality; country: string; dataTypes: string[]; role: string;
  agreementStatus: string; securityReview: string;
  findings: { severity: string; status: string; overdue: boolean }[];
  contracts: { kind: string; status: string; expired: boolean; hasDataClause: boolean; hasAuditRight: boolean; breachNoticeHours: number | null }[];
  subprocessors: { status: string; country: string }[];
  reviewOverdue: boolean;
}
const SENSITIVE = /health|medical|aadhaar|pan\b|card|payment|bank|financ|biometric|child|password|caste|religio|sexual|political|genetic/i;
const CRIT: Record<Criticality, number> = { LOW: 1, MEDIUM: 3, HIGH: 6, CRITICAL: 9 };
const SEV: Record<string, number> = { CRITICAL: 8, HIGH: 5, MEDIUM: 3, LOW: 1, INFO: 0 };
const isIndia = (c: string) => !c || /^(in|india)$/i.test(c.trim());

export function levelOf(points: number): RiskLevel { return points >= 26 ? "CRITICAL" : points >= 16 ? "HIGH" : points >= 8 ? "MEDIUM" : "LOW"; }

export function tprmScore(v: ScoreInput) {
  const factors: Factor[] = [];
  const inh = (label: string, points: number) => points > 0 && factors.push({ kind: "inherent", label, points });
  const gap = (label: string, points: number) => points > 0 && factors.push({ kind: "gap", label, points });
  if (v.status === "OFFBOARDED") return { inherent: 0, gaps: 0, score: 0, level: "LOW" as RiskLevel, factors };

  inh(`Business criticality: ${v.criticality.toLowerCase()}`, CRIT[v.criticality]);
  if (v.dataTypes.some((d) => SENSITIVE.test(d))) inh("Handles sensitive personal data", 4);
  else if (v.dataTypes.length) inh("Handles personal data", 2);
  if (!isIndia(v.country)) inh(`Data processed in ${v.country}`, 2);
  if (v.role === "PROCESSOR") inh("Processes data on your behalf", 1);

  const dpaActive = v.contracts.some((c) => c.kind === "DPA" && c.status === "ACTIVE" && !c.expired);
  if (v.role !== "RECIPIENT" && !dpaActive && v.agreementStatus !== "SIGNED") gap("No signed data processing agreement on file", 5);
  else if (v.role !== "RECIPIENT" && !dpaActive && v.agreementStatus === "SIGNED") gap("Agreement is signed but no DPA contract is recorded", 1);
  if (v.contracts.some((c) => c.status === "ACTIVE" && c.expired)) gap("A contract has expired", 3);
  const dpa = v.contracts.find((c) => c.kind === "DPA" && c.status === "ACTIVE");
  if (dpa) {
    if (!dpa.hasDataClause) gap("The DPA has no data protection clause", 2);
    if (!dpa.hasAuditRight) gap("The DPA gives you no audit right", 1);
    if (dpa.breachNoticeHours === null) gap("The DPA sets no breach notice time (the Board needs a report in 72 hours)", 2);
    else if (dpa.breachNoticeHours > 48) gap(`Breach notice takes up to ${dpa.breachNoticeHours} hours, too slow for the 72-hour Board report`, 2);
  }
  if (v.securityReview === "NOT_DONE") gap("Security not reviewed", 2);
  if (v.securityReview === "ISSUES") gap("Security review found problems", 4);
  if (v.reviewOverdue) gap("Periodic review is overdue", 2);

  const open = v.findings.filter((f) => f.status === "OPEN" || f.status === "IN_PROGRESS");
  for (const sev of ["CRITICAL", "HIGH", "MEDIUM", "LOW"]) {
    const n = open.filter((f) => f.severity === sev).length;
    if (n) gap(`${n} open ${sev.toLowerCase()} finding${n === 1 ? "" : "s"}`, Math.min(n, 3) * SEV[sev]!);
  }
  const od = open.filter((f) => f.overdue).length;
  if (od) gap(`${od} fix${od === 1 ? " is" : "es are"} past the target date`, Math.min(od, 3) * 2);
  const pending = v.subprocessors.filter((s) => s.status === "PENDING").length;
  if (pending) gap(`${pending} sub-processor${pending === 1 ? "" : "s"} waiting for your approval`, Math.min(pending, 3));
  const overseasSub = v.subprocessors.filter((s) => s.status !== "REJECTED" && !isIndia(s.country)).length;
  if (overseasSub) gap(`${overseasSub} sub-processor${overseasSub === 1 ? "" : "s"} outside India`, 1);

  const inherent = factors.filter((f) => f.kind === "inherent").reduce((s, f) => s + f.points, 0);
  const gaps = factors.filter((f) => f.kind === "gap").reduce((s, f) => s + f.points, 0);
  return { inherent, gaps, score: inherent + gaps, level: levelOf(inherent + gaps), factors };
}

export const APPROVAL_STEPS = ["SECURITY", "PRIVACY", "BUSINESS", "COMPLIANCE", "PROCUREMENT"] as const;
export const OFFBOARD_STEPS = ["contractTerminated", "accessRevoked", "apiKeysRevoked", "accountsDeactivated", "dataReturned", "deletionVerified", "backupsHandled", "subprocessorsNotified", "finalReview"] as const;
/** Steps that must pass before a vendor is approved: more for critical or high-risk vendors, fewer for low-risk ones. */
export function approvalStepsFor(criticality: Criticality, handlesPersonalData: boolean): (typeof APPROVAL_STEPS)[number][] {
  const steps: (typeof APPROVAL_STEPS)[number][] = ["BUSINESS"];
  if (handlesPersonalData) steps.push("PRIVACY");
  if (criticality === "HIGH" || criticality === "CRITICAL" || handlesPersonalData) steps.push("SECURITY");
  if (criticality === "CRITICAL") steps.push("COMPLIANCE");
  if (criticality === "HIGH" || criticality === "CRITICAL") steps.push("PROCUREMENT");
  return steps;
}
