import { useState, type ReactNode } from "react";
import { AgencyBrand, AgencyFooter } from "./consultant";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Notice, PageHeader, SelectField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { downloadBlob } from "../lib/assessment";
import { fmtDate, fmtDateTime } from "../lib/format";
import "./dpdp-report.css";

type Pack = {
  organization: string; generatedAt: string; generatedBy: string | null; period: { key: string; from: string; to: string; months: number };
  readiness: { score: number; passing: number; warnings: number; failing: number; asOf: string; trend: { day: string; score: number }[] } | null;
  consent: { websites: number; granted: number; denied: number; withdrawn: number; people: number } | null;
  requests: { total: number; completed: number; open: number; overdue: number; avgDays: number | null; onTimePercent: number | null; byType: { type: string; n: number }[] } | null;
  breaches: { total: number; reportable: number; open: number; closed: number; withoutReview: number } | null;
  dataList: { activities: number; reviewOverdue: number; withoutRetention: number; dpias: number; dpiasApproved: number; dpiasOpen: number } | null;
  guardians: { requests: number; verified: number; pending: number } | null;
  vendors: { total: number; noAgreement: number; expiring: number; notReviewed: number; overseas: number } | null;
  discovery: { sources: number; openFindings: number; serious: number; tasksOpen: number; tasksOverdue: number; tasksDone: number; lastScanAt: string | null } | null;
  training: { items: number; assigned: number; done: number; overdue: number; percent: number | null } | null;
  auditTrail: { entries: number; firstAt: string | null; lastAt: string | null; intact: boolean | null; checked: number | null; brokenAtSeq: string | null };
  gaps: { area: string; text: string; level: "HIGH" | "MEDIUM" }[];
};
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const TYPE: Record<string, string> = { ACCESS: "Access", ERASURE: "Erasure", CORRECTION: "Correction", PORTABILITY: "Portability", OBJECTION: "Objection", WITHDRAW_CONSENT: "Consent withdrawal", GRIEVANCE: "Grievance", NOMINATION: "Nomination" };
const num = (n: number) => n.toLocaleString("en-IN");

function Block({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="break-inside-avoid border-t border-rule pt-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      {note && <p className="mt-0.5 text-sm text-muted">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}
function Figures({ rows }: { rows: [string, ReactNode, boolean?][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
      {rows.map(([label, value, bad]) => (
        <div key={label}><dd className={`text-xl font-semibold ${bad ? "text-danger" : ""}`}>{value}</dd><dt className="text-sm text-muted">{label}</dt></div>
      ))}
    </dl>
  );
}
const Missing = () => <p className="text-sm text-muted">This part of ANTIMORA is not set up here, so there is nothing to report.</p>;

export function AuditPackPage() {
  const { orgId = "" } = useParams();
  const [period, setPeriod] = useState("12m");
  const [board, setBoard] = useState(false);
  const [boardError, setBoardError] = useState("");
  const q = useQuery({ queryKey: ["audit-pack", orgId, period], queryFn: () => api.get<Pack>(`/organizations/${orgId}/audit-pack?period=${period}`) });
  const p = q.data;
  return (
    <div className="flex flex-col gap-6">
      <div className="no-print flex flex-col gap-4">
        <PageHeader title="Audit report">
          One report with the evidence from every part of ANTIMORA: readiness, consent, privacy requests, breaches, your data list, vendors, data discovery, training and the tamper check on the activity log. Print it or save it as a PDF for an auditor, a customer's security review or your board.
        </PageHeader>
        <div className="flex flex-wrap items-end gap-3">
          <SelectField label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="3m">Last 3 months</option><option value="6m">Last 6 months</option><option value="12m">Last 12 months</option></SelectField>
          <Button disabled={!p} onClick={() => window.print()}>Print or save as PDF</Button>
          <Button variant="secondary" disabled={board} onClick={() => { setBoard(true); setBoardError(""); void api.getBlob(`/organizations/${orgId}/audit-pack/board.pdf?period=${period}`).then((b) => downloadBlob(b, "board-pack.pdf")).catch((e) => setBoardError(errorText(e))).finally(() => setBoard(false)); }}>{board ? "Preparing the board pack…" : "Download board pack (PDF)"}</Button>
        </div>
        {boardError && <Notice tone="error">{boardError}</Notice>}
        {q.isError && <Notice tone="error">{errorText(q.error)}</Notice>}
      </div>
      {!p && !q.isError && <p className="text-sm text-muted">Collecting the evidence…</p>}
      {p && (
        <article className="flex flex-col gap-6">
          <AgencyBrand />
          <header>
            <p className="text-sm text-muted">Privacy compliance evidence report</p>
            <h1 className="text-3xl font-semibold">{p.organization}</h1>
            <p className="mt-1 text-sm text-muted">Covers {fmtDate(p.period.from)} to {fmtDate(p.period.to)} · Prepared {fmtDateTime(p.generatedAt)}{p.generatedBy ? ` by ${p.generatedBy}` : ""} from ANTIMORA</p>
          </header>

          <Block title="What needs attention first" note="Worked out from the figures below. An auditor is likely to raise these.">
            {!p.gaps.length ? <Notice tone="success">Nothing stands out. Every area with data is in good order.</Notice> : (
              <ul className="flex flex-col gap-2">
                {p.gaps.map((g, i) => <li key={i} className="flex items-start gap-2 text-sm"><Badge tone={g.level === "HIGH" ? "danger" : "caution"}>{g.level === "HIGH" ? "High" : "Medium"}</Badge><span><strong>{g.area}.</strong> {g.text}</span></li>)}
              </ul>
            )}
          </Block>

          <Block title="DPDP readiness" note="The latest recorded result of the readiness checks.">
            {!p.readiness ? <Missing /> : <>
              <Figures rows={[["Readiness score", `${p.readiness.score}%`], ["Passing", p.readiness.passing], ["Warnings", p.readiness.warnings], ["Failing", p.readiness.failing, p.readiness.failing > 0]]} />
              <p className="mt-2 text-xs text-muted">As of {fmtDate(p.readiness.asOf)}.{p.readiness.trend.length > 1 ? ` Month by month: ${p.readiness.trend.map((t) => `${t.day} ${t.score}%`).join(", ")}.` : ""}</p>
            </>}
          </Block>

          <Block title="Consent" note="Choices recorded by your cookie banner and consent tools. Each is time-stamped in a tamper-evident chain.">
            {!p.consent ? <Missing /> : <Figures rows={[["Websites", p.consent.websites], ["Consents given", num(p.consent.granted)], ["Choices refused", num(p.consent.denied)], ["Consents withdrawn", num(p.consent.withdrawn)]]} />}
          </Block>

          <Block title="Privacy requests" note="Requests from people to see, correct or erase their data, and complaints.">
            {!p.requests ? <Missing /> : <>
              <Figures rows={[["Received", p.requests.total], ["Completed", p.requests.completed], ["Still open", p.requests.open], ["Past the due date", p.requests.overdue, p.requests.overdue > 0], ["Average days to complete", p.requests.avgDays ?? "–"], ["Completed on time", p.requests.onTimePercent === null ? "–" : `${p.requests.onTimePercent}%`]]} />
              {p.requests.byType.length > 0 && <p className="mt-2 text-sm text-muted">By type: {p.requests.byType.map((t) => `${TYPE[t.type] ?? t.type} ${t.n}`).join(", ")}.</p>}
            </>}
          </Block>

          <Block title="Personal data breaches">
            {!p.breaches ? <Missing /> : <Figures rows={[["Recorded", p.breaches.total], ["Reportable", p.breaches.reportable], ["Still open", p.breaches.open, p.breaches.open > 0], ["Closed", p.breaches.closed], ["Closed without lessons written", p.breaches.withoutReview, p.breaches.withoutReview > 0]]} />}
          </Block>

          <Block title="Data list and impact assessments" note="Records of what personal data you handle, why, who gets it and how long you keep it.">
            {!p.dataList ? <Missing /> : <Figures rows={[["Entries in the data list", p.dataList.activities], ["Past their review date", p.dataList.reviewOverdue, p.dataList.reviewOverdue > 0], ["Without a retention period", p.dataList.withoutRetention, p.dataList.withoutRetention > 0], ["Impact assessments", p.dataList.dpias], ["Approved", p.dataList.dpiasApproved], ["Not yet approved", p.dataList.dpiasOpen, p.dataList.dpiasOpen > 0]]} />}
          </Block>

          {p.guardians && p.guardians.requests > 0 && (
            <Block title="Children's data" note="Parent or guardian consent for people under 18.">
              <Figures rows={[["Requests", p.guardians.requests], ["Verified", p.guardians.verified], ["Waiting", p.guardians.pending]]} />
            </Block>
          )}

          <Block title="Vendors and processors">
            {!p.vendors ? <Missing /> : <Figures rows={[["Vendors listed", p.vendors.total], ["Without a signed agreement", p.vendors.noAgreement, p.vendors.noAgreement > 0], ["Agreement ending within 30 days", p.vendors.expiring, p.vendors.expiring > 0], ["Security not checked", p.vendors.notReviewed, p.vendors.notReviewed > 0], ["Outside India", p.vendors.overseas]]} />}
          </Block>

          <Block title="Data discovery" note="Where personal data was found in your databases, files and website forms.">
            {!p.discovery ? <Missing /> : <>
              <Figures rows={[["Sources scanned", p.discovery.sources], ["Open findings", p.discovery.openFindings], ["Serious findings", p.discovery.serious, p.discovery.serious > 0], ["Fix tasks open", p.discovery.tasksOpen], ["Fix tasks overdue", p.discovery.tasksOverdue, p.discovery.tasksOverdue > 0], ["Fix tasks done", p.discovery.tasksDone]]} />
              {p.discovery.lastScanAt && <p className="mt-2 text-xs text-muted">Last scan {fmtDateTime(p.discovery.lastScanAt)}.</p>}
            </>}
          </Block>

          <Block title="Staff training and policies" note="Signed policies and finished trainings.">
            {!p.training || !p.training.items ? <Missing /> : <Figures rows={[["Policies and trainings", p.training.items], ["Signatures given", `${p.training.done} of ${p.training.assigned}`], ["Signed", p.training.percent === null ? "–" : `${p.training.percent}%`], ["Overdue", p.training.overdue, p.training.overdue > 0]]} />}
          </Block>

          <Block title="Activity log" note="Every change in ANTIMORA is written to a log where each entry is chained to the one before, so an edit or deletion shows up.">
            <Figures rows={[["Entries", num(p.auditTrail.entries)], ["First entry", p.auditTrail.firstAt ? fmtDate(p.auditTrail.firstAt) : "–"], ["Latest entry", p.auditTrail.lastAt ? fmtDate(p.auditTrail.lastAt) : "–"], ["Tamper check", p.auditTrail.intact === null ? "Not run" : p.auditTrail.intact ? "Passed" : "FAILED", p.auditTrail.intact === false]]} />
            {p.auditTrail.checked !== null && <p className="mt-2 text-xs text-muted">{num(p.auditTrail.checked)} entries were checked just now{p.auditTrail.intact === false ? `; the chain breaks at entry ${p.auditTrail.brokenAtSeq}` : ""}.</p>}
          </Block>

          <footer className="border-t border-rule pt-4 text-xs text-muted">
            This report is a summary of what is recorded in ANTIMORA. It is not legal advice, and it does not prove compliance with the law by itself. Keep it with your supporting records: the sign-off log, the data map and vendor register downloads, and the activity log export.
          </footer>
          <AgencyFooter />
        </article>
      )}
    </div>
  );
}
