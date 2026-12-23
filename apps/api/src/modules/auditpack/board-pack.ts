import { Pdf, COLORS } from "../../common/pdf.js";
import type { Pack } from "./auditpack.service.js";

export interface RiskBoard {
  open: number; high: number; medium: number; low: number; accepted: number; reviewsOverdue: number;
  top: { title: string; score: number; status: string; owner: string | null; dueAt: string | null }[];
}
export interface FindingsBoard {
  total: number; stillToFix: number; overdue: number; fixedNotChecked: number; verified: number; highOpen: number; plans: number;
  late: { title: string; severity: string; owner: string | null; dueAt: string | null }[];
}
export interface BoardData { pack: Pack; risks: RiskBoard | null; findings: FindingsBoard | null }

const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : "-");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const STATUS: Record<string, string> = { OPEN: "open", IN_TREATMENT: "being handled", ACCEPTED: "accepted", CLOSED: "closed" };
const NA = "Not available for this report.";

/**
 * The privacy board pack: one short PDF for directors or a customer's review, built from the same numbers as the audit report
 * plus the risk register and the audit findings. It only summarises what is recorded in ANTIMORA. Nothing is guessed or filled in.
 */
export function boardPackPdf(d: BoardData): Buffer {
  const p = d.pack;
  const when = p.generatedAt.slice(0, 10);
  const pdf = new Pdf("Privacy board pack", `${p.organization} · ${when}`);
  pdf.h1("Privacy board pack");
  pdf.p(`${p.organization}. Period: last ${p.period.months} months, ${day(p.period.from)} to ${day(p.period.to)}.${p.generatedBy ? ` Prepared by ${p.generatedBy}.` : ""}`, { color: COLORS.muted, size: 9 });
  pdf.gap(4);
  pdf.kpis([
    { label: "DPDP readiness score", value: p.readiness ? `${p.readiness.score}%` : "-" },
    { label: "High risks still open", value: d.risks?.high ?? 0, bad: true },
    { label: "Open breaches", value: p.breaches?.open ?? 0, bad: true },
    { label: "Requests past due date", value: p.requests?.overdue ?? 0, bad: true },
  ]);

  pdf.h2("What needs the board's attention");
  if (!p.gaps.length) pdf.p("Nothing is flagged from the recorded data.");
  for (const g of p.gaps.slice(0, 8)) pdf.p(`${g.level === "HIGH" ? "High" : "Medium"} · ${g.area}: ${g.text}`, { bold: g.level === "HIGH" });
  if (p.gaps.length > 8) pdf.p(`${p.gaps.length - 8 === 1 ? "1 more item is" : `${p.gaps.length - 8} more items are`} listed in the full audit report.`, { size: 9, color: COLORS.muted });

  pdf.h2("DPDP readiness");
  if (!p.readiness) pdf.p(NA);
  else {
    pdf.p(`Score ${p.readiness.score}% as of ${p.readiness.asOf}: ${p.readiness.passing} checks passing, ${p.readiness.warnings} warnings, ${p.readiness.failing} failing.`);
    if (p.readiness.trend.length > 1) pdf.p(`Month by month: ${p.readiness.trend.map((t) => `${t.day} ${t.score}%`).join(", ")}.`, { size: 9, color: COLORS.muted });
  }

  pdf.h2("Privacy requests from people");
  if (!p.requests) pdf.p(NA);
  else {
    pdf.p(`${p.requests.total} received, ${p.requests.completed} completed, ${p.requests.open} open, ${p.requests.overdue} past the due date.${p.requests.onTimePercent !== null ? ` ${p.requests.onTimePercent}% were completed on time` : ""}${p.requests.avgDays !== null ? `, taking ${p.requests.avgDays} days on average` : ""}${p.requests.onTimePercent !== null ? "." : ""}`);
  }

  pdf.h2("Personal data breaches");
  if (!p.breaches) pdf.p(NA);
  else pdf.p(`${p.breaches.total} recorded in the period, ${p.breaches.reportable} reportable, ${p.breaches.open} still open. ${p.breaches.withoutReview === 1 ? "1 closed breach has" : `${p.breaches.withoutReview} closed breaches have`} no written lessons.`);

  pdf.h2("Privacy risk register");
  if (!d.risks) pdf.p(NA);
  else {
    const r = d.risks;
    pdf.p(`${r.open} risks are open or being handled: ${r.high} high, ${r.medium} medium, ${r.low} low. ${r.accepted} are formally accepted. ${plural(r.reviewsOverdue, "risk")} past the review date.`);
    if (r.top.length) pdf.table(["Highest open risks", "Score", "Status", "Owner", "Due"], r.top.map((x) => [x.title, String(x.score), STATUS[x.status] ?? x.status.toLowerCase(), x.owner ?? "-", day(x.dueAt)]), [0.46, 0.08, 0.16, 0.18, 0.12]);
  }

  pdf.h2("Audits and findings");
  if (!d.findings || (d.findings.total === 0 && d.findings.plans === 0)) pdf.p("No audits or findings are recorded yet.");
  else {
    const f = d.findings;
    pdf.p(`${plural(f.plans, "audit")} recorded. ${plural(f.total, "finding")}: ${f.stillToFix} still to fix (${f.overdue} past the due date, ${f.highOpen} high severity), ${f.fixedNotChecked} fixed but not yet checked, ${f.verified} fixed and checked.`);
    if (f.late.length) pdf.table(["Overdue finding", "Severity", "Owner", "Due"], f.late.map((x) => [x.title, x.severity.toLowerCase(), x.owner ?? "-", day(x.dueAt)]), [0.55, 0.13, 0.2, 0.12]);
  }

  pdf.h2("Vendors and data");
  const bits: string[] = [];
  if (p.vendors) bits.push(`${plural(p.vendors.total, "vendor")}: ${p.vendors.noAgreement} without a signed agreement, ${p.vendors.expiring} agreements ending within 30 days, ${p.vendors.notReviewed} without a security check, ${p.vendors.overseas} overseas.`);
  if (p.dataList) bits.push(`Data list: ${p.dataList.activities} entries, ${p.dataList.reviewOverdue} past review, ${p.dataList.withoutRetention} without a retention period. Impact assessments: ${p.dataList.dpias}, of which ${p.dataList.dpiasApproved} approved.`);
  if (p.discovery) bits.push(`Data discovery: ${p.discovery.sources} sources scanned, ${p.discovery.openFindings} open findings (${p.discovery.serious} serious), ${plural(p.discovery.tasksOverdue, "fix task")} overdue.`);
  if (p.training && p.training.items) bits.push(`Training and policies: ${p.training.percent ?? 0}% of required sign-offs done${p.training.overdue ? `, ${p.training.overdue} overdue` : ""}.`);
  if (!bits.length) pdf.p(NA); else for (const b of bits) pdf.p(b);

  pdf.h2("Consent and the activity log");
  if (p.consent) pdf.p(`${p.consent.websites} websites. In the period: ${p.consent.granted} consents given, ${p.consent.denied} refused, ${p.consent.withdrawn} withdrawn, from ${p.consent.people} people.`);
  const t = p.auditTrail;
  pdf.p(t.intact === false ? `The activity log FAILED its tamper check at entry ${t.brokenAtSeq}. Find out why before relying on it.` : `${t.entries} activity log entries${t.intact ? `, tamper check passed on ${t.checked} entries` : ""}.`, { bold: t.intact === false });

  pdf.gap(6);
  pdf.p("This pack summarises what is recorded in ANTIMORA on the date above. It is not legal advice and does not prove compliance with the law by itself. Keep the full audit report with it as supporting evidence.", { size: 8, color: COLORS.muted });
  return pdf.build();
}
