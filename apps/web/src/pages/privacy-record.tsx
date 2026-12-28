import { useEffect } from "react";
import { AgencyBrand, AgencyFooter } from "./consultant";
import { DocumentLibrary } from "./documents";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Button, Notice, PageHeader } from "../components/ui";
import { api } from "../lib/api";
import { fmtDate, fmtDateTime } from "../lib/format";

interface Rec {
  generatedAt: string; organization: string;
  request: { reference: string; typeLabel: string; status: string; name: string; email: string; description: string; receivedAt: string; dueAt: string | null; completedAt: string | null; resolutionNote: string | null; assignee: string | null; identityRequired: boolean };
  deadline: { stage: string | null; originalDueAt: string | null; dueAt: string | null; completedAt: string | null; onTime: boolean | null; open: boolean; daysTaken: number | null; pausedHours: number; extensions: { days: number; reason: string; status: string; from: string; to: string; personTold: boolean }[] };
  identity: { method: string; reference: string | null; at: string; decision: string | null; note: string | null; decidedAt: string | null; reviewer: string | null }[];
  tasks: { title: string; system: string | null; status: string; completedAt: string | null; assignee: string | null }[];
  approvals: { stage: string; status: string; decidedAt: string | null; decidedBy: string | null; note: string | null }[];
  fulfillment: { status: string; notes: string | null; verifiedAt: string | null; verifiedBy: string | null; exceptionBasis: string | null; deletionConfirmedAt: string | null } | null;
  evidence: { file: string; category: string; sizeBytes: number; sha256: string; at: string; removed: boolean }[];
  messages: { direction: string; kind: string; internal: boolean; delivery: string; at: string; body: string }[];
  audit: { entriesForRequest: number; organizationEntriesChecked: number; chainValid: boolean };
  timeline: { at: string; what: string }[];
}
const w = (s: string) => s.toLowerCase().replace(/_/g, " ");
const H = ({ children }: { children: string }) => <h2 className="border-b border-rule pb-1 text-lg font-semibold">{children}</h2>;

/** Everything about how one privacy request was handled, on one printable page. */
export function PrivacyRecordPage() {
  const { orgId = "", requestId = "" } = useParams();
  const q = useQuery({ queryKey: ["privacy-record", orgId, requestId], queryFn: () => api.get<Rec>(`/organizations/${orgId}/privacy/requests/${requestId}/record`) });
  useEffect(() => { document.title = "Request record · ANTIMORA"; }, []);
  const r = q.data;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <PageHeader title="Request record">The full story of one privacy request, for a regulator, an auditor or your lawyer. Print it or save it as a PDF.</PageHeader>
        <div className="flex gap-2"><Link to={`/o/${orgId}/privacy`}><Button variant="secondary">Back to requests</Button></Link><Button onClick={() => window.print()} disabled={!r}>Print or save as PDF</Button></div>
      </div>
      <div className="print:hidden"><DocumentLibrary orgId={orgId} linkType="privacy_request" linkId={requestId} title="Documents for this request" description="Letters, identity proofs and other files kept with this request. Each file is checked before it is saved." /></div>
      {q.isError && <Notice tone="error">Could not build the record.</Notice>}
      {q.isLoading && <p className="text-sm text-muted">Building the record…</p>}
      {r && (
        <article className="mx-auto flex w-full max-w-4xl flex-col gap-6 rounded-2xl border border-rule bg-surface p-8 text-sm print:max-w-none print:border-0 print:p-0">
          <AgencyBrand />
          <header className="border-b border-rule pb-4">
            <p className="text-muted">{r.organization} · privacy request record</p>
            <h1 className="text-3xl font-bold">Reference {r.request.reference}</h1>
            <p className="text-muted">Prepared {fmtDateTime(r.generatedAt)}</p>
          </header>
          <section className="grid gap-1">
            <H>The request</H>
            <p><b>{r.request.name}</b> ({r.request.email}) made a <b>{r.request.typeLabel}</b> request on {fmtDate(r.request.receivedAt)}. Status: <b>{w(r.request.status)}</b>{r.request.assignee ? `, handled by ${r.request.assignee}` : ""}.</p>
            {r.request.description && <p className="whitespace-pre-wrap text-muted">{r.request.description}</p>}
            {r.request.resolutionNote && <p><b>Outcome:</b> {r.request.resolutionNote}</p>}
          </section>
          <section className="grid gap-1">
            <H>Deadline</H>
            <p>Due {fmtDate(r.deadline.dueAt)}{r.deadline.originalDueAt && r.deadline.originalDueAt !== r.deadline.dueAt ? ` (originally ${fmtDate(r.deadline.originalDueAt)})` : ""}.{" "}
              {r.deadline.completedAt ? <>Closed {fmtDate(r.deadline.completedAt)} after {r.deadline.daysTaken} days: <b>{r.deadline.onTime ? "on time" : "late"}</b>.</> : r.deadline.open ? "Still open." : "Closed."}
              {r.deadline.pausedHours > 0 ? ` The clock was paused for ${r.deadline.pausedHours} hours while waiting for the person.` : ""}</p>
            {r.deadline.extensions.map((x, i) => <p key={i} className="text-muted">Extended by {x.days} days ({w(x.status)}): {x.reason}. {x.personTold ? "The person was told." : "The person was not told."}</p>)}
          </section>
          <section className="grid gap-1">
            <H>Identity check</H>
            {r.identity.length === 0 ? <p className="text-muted">{r.request.identityRequired ? "Required, but no check has been recorded." : "No identity check was needed or recorded."}</p> : r.identity.map((i, k) => <p key={k}>{fmtDate(i.at)}: {w(i.method)}{i.reference ? ` (${i.reference})` : ""}. {i.decision ? <>Decision: <b>{w(i.decision)}</b>{i.reviewer ? ` by ${i.reviewer}` : ""} on {fmtDate(i.decidedAt)}.{i.note ? ` ${i.note}` : ""}</> : "Waiting for a decision."}</p>)}
          </section>
          {r.tasks.length > 0 && <section className="grid gap-1"><H>Systems and tasks</H>{r.tasks.map((t, i) => <p key={i}>{t.title}{t.system ? ` (${t.system})` : ""}: <b>{w(t.status)}</b>{t.completedAt ? ` on ${fmtDate(t.completedAt)}` : ""}{t.assignee ? `, ${t.assignee}` : ""}</p>)}</section>}
          {(r.approvals.length > 0 || r.fulfillment) && (
            <section className="grid gap-1"><H>Approval and completion</H>
              {r.approvals.map((a, i) => <p key={i}>{w(a.stage)}: <b>{w(a.status)}</b>{a.decidedBy ? ` by ${a.decidedBy}` : ""}{a.decidedAt ? ` on ${fmtDate(a.decidedAt)}` : ""}{a.note ? `. ${a.note}` : ""}</p>)}
              {r.fulfillment && <p>Fulfilment: <b>{w(r.fulfillment.status)}</b>{r.fulfillment.verifiedBy ? `, checked by ${r.fulfillment.verifiedBy}` : ""}{r.fulfillment.deletionConfirmedAt ? `, deletion confirmed ${fmtDate(r.fulfillment.deletionConfirmedAt)}` : ""}.{r.fulfillment.exceptionBasis ? ` Kept because: ${r.fulfillment.exceptionBasis}.` : ""}{r.fulfillment.notes ? ` ${r.fulfillment.notes}` : ""}</p>}
            </section>
          )}
          {r.evidence.length > 0 && <section className="grid gap-1"><H>Files kept as proof</H>{r.evidence.map((e, i) => <p key={i} className="break-all">{e.file} ({w(e.category)}, {fmtDate(e.at)}){e.removed ? " removed" : ""}<br /><span className="text-xs text-muted">fingerprint {e.sha256}</span></p>)}</section>}
          <section className="grid gap-2">
            <H>Messages</H>
            {r.messages.length === 0 ? <p className="text-muted">No messages.</p> : r.messages.map((m, i) => (
              <div key={i} className="rounded-md border border-rule p-3">
                <p className="text-xs text-muted">{m.direction === "INBOUND" ? "From the person" : m.internal ? "Internal note" : "To the person"} · {w(m.kind)} · {fmtDateTime(m.at)}{!m.internal && m.direction === "OUTBOUND" ? ` · ${w(m.delivery)}` : ""}</p>
                <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
              </div>
            ))}
          </section>
          <section className="grid gap-1">
            <H>What happened, in order</H>
            {r.timeline.map((t, i) => <p key={i}><span className="tabular-nums text-muted">{fmtDateTime(t.at)}</span> {t.what}</p>)}
          </section>
          <section className="grid gap-1">
            <H>Tamper check</H>
            <p>{r.audit.chainValid ? <>The activity log is <b>intact</b>: {r.audit.organizationEntriesChecked} {r.audit.organizationEntriesChecked === 1 ? "entry was" : "entries were"} checked and none has been changed or removed. {r.audit.entriesForRequest} concern this request.</> : <b>The activity log does not check out. An entry may have been changed or removed. Do not rely on this record until that is explained.</b>}</p>
          </section>
          <AgencyFooter />
        </article>
      )}
    </div>
  );
}
