import { Pdf } from "../../common/pdf.js";
import type { breachReport } from "./breach-report.js";

type Report = Awaited<ReturnType<typeof breachReport>>;
const day = (s: string | null | undefined) => (s ? s.slice(0, 16).replace("T", " ") + " UTC" : "-");

/** The incident report as a PDF for the Data Protection Board, CERT-In, an insurer or an auditor. Affected people's contact details are never included. */
export function breachPdf(r: Report): Buffer {
  const b = r.breach;
  const pdf = new Pdf(`Breach report ${b.reference}`, `${r.organization} · generated ${day(r.generatedAt)}`);
  pdf.h1(b.title);
  pdf.kpis([
    { label: "Stage", value: b.stage.replace(/_/g, " ").toLowerCase() },
    { label: "Severity", value: b.severity.toLowerCase(), bad: b.severity === "HIGH" || b.severity === "CRITICAL" },
    { label: "People affected (estimate)", value: b.peopleEstimate ?? "not known" },
    { label: "Hours to contain", value: b.hoursToContain ?? "not yet" },
  ]);
  pdf.h2("What happened");
  pdf.p(b.description || "No description recorded.");
  pdf.p(`Began: ${day(b.beganAt)}   Became aware: ${day(b.awareAt)}   Contained: ${day(b.containedAt)}`, { size: 9 });
  pdf.p(`Systems: ${b.systems.join(", ") || "-"}   Data: ${b.dataCategories.join(", ") || "-"}${b.sensitive ? "   Sensitive data involved" : ""}${b.children ? "   Children's data involved" : ""}`, { size: 9 });
  pdf.h2("Decision on reporting");
  pdf.p(r.decision.reportable === null ? "Not decided yet." : r.decision.reportable ? "Reportable." : "Not reportable.", { bold: true });
  if (r.decision.reasons) pdf.p(r.decision.reasons);
  pdf.h2("Deadlines");
  pdf.table(["Notice", "Due", "Sent", "Outcome"], r.deadlines.map((d) => [d.kind, day(d.dueAt), day(d.metAt), d.outcome]), [0.34, 0.26, 0.26, 0.14]);
  pdf.h2("Notices");
  pdf.table(["Notice", "Status", "Sent", "Approved by"], r.notices.map((n) => [n.kind, n.status, day(n.sentAt), n.approvedBy ?? "-"]), [0.34, 0.16, 0.28, 0.22]);
  pdf.p(`Affected people: ${r.people.recorded} recorded, ${r.people.told} told, ${r.people.waiting} waiting, ${r.people.failed} not reached.`, { size: 9 });
  pdf.h2("Response actions");
  pdf.table(["Action", "Type", "Owner", "Due", "Status"], r.response.actions.map((a) => [a.title, a.kind.toLowerCase(), a.owner ?? "-", a.dueAt ? day(a.dueAt).slice(0, 10) : "-", a.status.toLowerCase() + (a.overdue ? " (overdue)" : "")]), [0.38, 0.14, 0.18, 0.15, 0.15]);
  if (r.response.vendors.length) {
    pdf.h2("Vendors involved");
    pdf.table(["Vendor", "Role", "Note"], r.response.vendors.map((v) => [v.name, v.role.toLowerCase(), v.note || "-"]), [0.32, 0.16, 0.52]);
  }
  pdf.h2("Root cause and lessons");
  pdf.p(`Root cause: ${r.after.rootCause || "not recorded"}`);
  pdf.p(`What was done: ${r.after.mitigation || "not recorded"}`);
  pdf.p(`Lessons learned: ${r.after.lessons || "not recorded"}`);
  pdf.h2("Evidence kept");
  pdf.table(["File", "Added", "SHA-256 (start)"], r.evidence.map((e) => [e.file, day(e.at).slice(0, 10), e.sha256.slice(0, 16)]), [0.5, 0.2, 0.3]);
  if (r.gaps.length) { pdf.h2("Gaps to fix"); for (const g of r.gaps) pdf.p(`• ${g}`); }
  pdf.h2("Timeline");
  pdf.table(["When", "What", "By"], r.timeline.map((t) => [day(t.at), t.what, t.by ?? "system"]), [0.3, 0.5, 0.2]);
  return pdf.build();
}
