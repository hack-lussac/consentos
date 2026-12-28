import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Empty, Notice, Section } from "../components/ui";
import { AssessmentForm } from "../components/AssessmentForm";
import { Loading } from "../components/Loading";
import { api, ApiError } from "../lib/api";
import { unanswered, type AnswerMap, type Q } from "../lib/assessment";
import { fmtDate } from "../lib/format";

type Portal = {
  vendor: string; organization: string;
  assessments: { id: string; template: string; status: string; round: number; dueDate: string | null; overdue: boolean }[];
  findings: { id: string; title: string; severity: string; status: string; actionPlan: string; targetDate: string | null; response: string }[];
  contracts: { kind: string; title: string; endsOn: string | null; daysLeft: number | null }[];
  subprocessors: { id: string; name: string; service: string; country: string; status: string }[];
  evidence: { id: string; kind: string; title: string; issuer: string; validUntil: string | null; fileName: string; status: string; reviewNote: string }[];
};
type Detail = { id: string; template: string; status: string; round: number; dueDate: string | null; editable: boolean; questions: Q[]; answers: AnswerMap; carried?: Record<string, string>; reviewerNote: string; reviewerComments: Record<string, string> };
const TABS = ["Assessments", "Findings", "Documents", "Sub-processors", "Contracts"] as const;
const STATUS: Record<string, string> = { SENT: "To answer", CHANGES_REQUESTED: "Changes requested", SUBMITTED: "Sent, being reviewed", APPROVED: "Approved", REJECTED: "Not accepted" };
const err = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const KINDS: [string, string][] = [["CERTIFICATE", "Certificate"], ["AUDIT_REPORT", "Audit report"], ["POLICY", "Policy"], ["CONTRACT", "Contract"], ["OTHER", "Other"]];
const field = "w-full rounded-md border border-rule bg-surface px-3 py-2 text-sm";

/** What a vendor sees from its private link. No account and no menu: only its own requests, documents and answers. */
export function VendorPortalPage() {
  const { token = "" } = useParams();
  const base = `/public/vendor-portal/${token}`;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["vp", token], queryFn: () => api.get<Portal>(base), retry: false });
  const [tab, setTab] = useState<(typeof TABS)[number]>("Assessments");
  const [open, setOpen] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  useEffect(() => { document.title = "Vendor portal"; }, []);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["vp", token] });
  const say = (text: string) => setFlash({ tone: "success", text });
  const fail = (e: unknown) => setFlash({ tone: "error", text: err(e) });
  const d = q.data;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-5 px-4 py-8">
      {q.isLoading && <Loading />}
      {q.isError && <Notice tone="error">This link is not valid any more. Ask the person who sent it for a new one.</Notice>}
      {d && (
        <>
          <header>
            <p className="text-sm text-muted">{d.organization}</p>
            <h1 className="text-display">{d.vendor}</h1>
            <p className="mt-1 text-sm text-muted">Your secure space with {d.organization}. Only {d.vendor} can see what is here. Please keep this link private.</p>
          </header>
          {flash && <Notice tone={flash.tone === "success" ? "success" : "error"}>{flash.text}</Notice>}
          <div role="tablist" aria-label="Portal sections" className="flex flex-wrap gap-1 border-b border-rule">
            {TABS.map((t) => {
              const n = t === "Assessments" ? d.assessments.filter((a) => a.status === "SENT" || a.status === "CHANGES_REQUESTED").length : t === "Findings" ? d.findings.length : 0;
              return <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setOpen(null); }} className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t ? "border-notary text-ink" : "border-transparent text-muted hover:text-ink"}`}>{t}{n ? ` (${n})` : ""}</button>;
            })}
          </div>
          {tab === "Assessments" && (open
            ? <AnswerPage token={token} id={open} docs={d.evidence} onBack={() => { setOpen(null); refresh(); }} say={say} fail={fail} />
            : <Section title="Assessments" description="Questions from your customer. Save as you go, then send when everything is answered.">
                {!d.assessments.length ? <Empty title="Nothing to answer">When your customer sends an assessment it will appear here.</Empty> : (
                  <ul className="flex flex-col divide-y divide-rule">
                    {d.assessments.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                        <div><b>{a.template}</b><div className="text-sm text-muted">{a.dueDate ? `Due ${fmtDate(a.dueDate)}` : "No due date"}{a.round > 1 ? ` · round ${a.round}` : ""}</div></div>
                        <div className="flex items-center gap-2"><Badge tone={a.status === "APPROVED" ? "good" : a.status === "REJECTED" ? "danger" : a.overdue || a.status === "CHANGES_REQUESTED" ? "caution" : "neutral"}>{a.overdue ? "Overdue" : STATUS[a.status] ?? a.status}</Badge>
                          <Button variant="secondary" onClick={() => setOpen(a.id)}>{a.status === "SENT" || a.status === "CHANGES_REQUESTED" ? "Answer" : "View"}</Button></div>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>)}
          {tab === "Findings" && <Findings base={base} items={d.findings} onDone={() => { refresh(); say("Your response was sent."); }} fail={fail} />}
          {tab === "Documents" && <Documents base={base} items={d.evidence} onDone={() => { refresh(); say("Uploaded. Your customer will review it."); }} fail={fail} />}
          {tab === "Sub-processors" && <Subs base={base} items={d.subprocessors} onDone={() => { refresh(); say("Added. Your customer will review it."); }} fail={fail} />}
          {tab === "Contracts" && (
            <Section title="Your contracts" description="Agreements that are in force with this customer.">
              {!d.contracts.length ? <Empty title="No active contracts listed" /> : (
                <ul className="flex flex-col divide-y divide-rule">{d.contracts.map((c, i) => (
                  <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-3"><div><b>{c.title}</b><div className="text-sm text-muted">{c.kind}</div></div>
                    <Badge tone={c.daysLeft !== null && c.daysLeft < 0 ? "danger" : c.daysLeft !== null && c.daysLeft <= 60 ? "caution" : "neutral"}>{c.endsOn ? `Ends ${fmtDate(c.endsOn)}` : "No end date"}</Badge></li>
                ))}</ul>
              )}
            </Section>
          )}
        </>
      )}
    </main>
  );
}

function AnswerPage({ token, id, docs, onBack, say, fail }: { token: string; id: string; docs: Portal["evidence"]; onBack: () => void; say: (t: string) => void; fail: (e: unknown) => void }) {
  const base = `/public/vendor-portal/${token}/assessments/${id}`;
  const q = useQuery({ queryKey: ["vp-a", token, id], queryFn: () => api.get<Detail>(base), retry: false });
  const [ans, setAns] = useState<AnswerMap | null>(null);
  const [by, setBy] = useState("");
  const [dirty, setDirty] = useState(false);
  const seeded = useRef(false);
  useEffect(() => { if (q.data && !seeded.current) { seeded.current = true; setAns(q.data.answers ?? {}); } }, [q.data]);
  const save = useMutation({ mutationFn: () => api.put(base, { answers: ans }), onSuccess: () => { setDirty(false); say("Saved. You can come back to this later."); }, onError: fail });
  const send = useMutation({ mutationFn: () => api.post(base + "/submit", { answers: ans, by }), onSuccess: () => { say("Thank you. Your answers were sent for review."); onBack(); }, onError: fail });
  if (q.isLoading || !ans) return <Loading />;
  if (!q.data) return <Notice tone="error">This assessment could not be loaded.</Notice>;
  const a = q.data; const left = unanswered(a.questions, ans);
  return (
    <div className="flex flex-col gap-4">
      <div><button className="text-sm underline" onClick={onBack}>All assessments</button><h2 className="text-lg font-semibold">{a.template}</h2><p className="text-sm text-muted">{a.dueDate ? `Due ${fmtDate(a.dueDate)}` : ""}{a.round > 1 ? ` · round ${a.round}` : ""}</p></div>
      {a.reviewerNote && <Notice tone="warning">Your customer asked for changes: {a.reviewerNote}</Notice>}
      {a.status === "CHANGES_REQUESTED" && !a.reviewerNote && <Notice tone="warning">Your customer asked for changes. See the comments below.</Notice>}
      {!a.editable && <Notice tone="info">{STATUS[a.status] ?? a.status}. These answers can't be changed now.</Notice>}
      <AssessmentForm qs={a.questions} answers={ans} onChange={(x) => { setAns(x); setDirty(true); }} docs={docs.filter((d) => d.status !== "REJECTED").map((d) => ({ id: d.id, title: d.title, kind: d.kind, validUntil: d.validUntil }))} editable={a.editable} reviewerComments={a.reviewerComments} carried={a.carried} />
      {a.editable && (
        <div className="flex flex-col gap-3 rounded-xl border border-rule bg-surface p-4">
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Your name
            <input className={`${field} font-normal`} value={by} onChange={(e) => setBy(e.target.value)} maxLength={120} autoComplete="name" />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" disabled={save.isPending || !dirty} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : dirty ? "Save and finish later" : "Saved"}</Button>
            <Button disabled={send.isPending || left.length > 0 || by.trim().length < 2} onClick={() => send.mutate()}>{send.isPending ? "Sending…" : "Send for review"}</Button>
            {left.length > 0 && <span className="text-sm text-muted">{left.length} required question{left.length === 1 ? "" : "s"} left</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function Findings({ base, items, onDone, fail }: { base: string; items: Portal["findings"]; onDone: () => void; fail: (e: unknown) => void }) {
  const [t, setT] = useState<Record<string, string>>({});
  const send = useMutation({ mutationFn: (id: string) => api.post(`${base}/findings/${id}/response`, { text: t[id] ?? "" }), onSuccess: onDone, onError: fail });
  return (
    <Section title="Findings to fix" description="Gaps your customer found. Tell them what you have done or plan to do.">
      {!items.length ? <Empty title="Nothing open">There are no open findings for you.</Empty> : (
        <ul className="flex flex-col divide-y divide-rule">{items.map((f) => (
          <li key={f.id} className="flex flex-col gap-2 py-3">
            <div className="flex flex-wrap items-center gap-2"><b>{f.title}</b><Badge tone={f.severity === "CRITICAL" || f.severity === "HIGH" ? "danger" : "caution"}>{f.severity.toLowerCase()}</Badge>{f.targetDate && <span className="text-sm text-muted">Fix by {fmtDate(f.targetDate)}</span>}</div>
            {f.actionPlan && <p className="text-sm text-muted">Agreed plan: {f.actionPlan}</p>}
            {f.response && <p className="rounded-md bg-paper px-3 py-2 text-sm"><b>Your last response:</b> {f.response}</p>}
            <textarea aria-label={`Response to ${f.title}`} className={`${field} min-h-16`} maxLength={2000} placeholder="What have you done, or when will it be done?" value={t[f.id] ?? ""} onChange={(e) => setT({ ...t, [f.id]: e.target.value })} />
            <div><Button variant="secondary" disabled={!(t[f.id] ?? "").trim() || send.isPending} onClick={() => send.mutate(f.id)}>Send response</Button></div>
          </li>
        ))}</ul>
      )}
    </Section>
  );
}

function Documents({ base, items, onDone, fail }: { base: string; items: Portal["evidence"]; onDone: () => void; fail: (e: unknown) => void }) {
  const [m, setM] = useState({ kind: "CERTIFICATE", title: "", issuer: "", validUntil: "" });
  const [file, setFile] = useState<File | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const up = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.set("kind", m.kind); fd.set("title", m.title.trim()); fd.set("issuer", m.issuer); fd.set("validUntil", m.validUntil); fd.set("file", file!); return api.post(`${base}/evidence`, fd); },
    onSuccess: () => { setM({ kind: "CERTIFICATE", title: "", issuer: "", validUntil: "" }); setFile(null); if (ref.current) ref.current.value = ""; onDone(); }, onError: fail,
  });
  return (
    <div className="flex flex-col gap-5">
      <Section title="Upload a document" description="Certificates, audit reports and policies. PDF, PNG, JPG, DOCX or XLSX, up to 10 MB.">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Type<select className={`${field} font-normal`} value={m.kind} onChange={(e) => setM({ ...m, kind: e.target.value })}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Title<input className={`${field} font-normal`} value={m.title} maxLength={200} onChange={(e) => setM({ ...m, title: e.target.value })} placeholder="ISO 27001 certificate" /></label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Issued by (optional)<input className={`${field} font-normal`} value={m.issuer} maxLength={120} onChange={(e) => setM({ ...m, issuer: e.target.value })} /></label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Valid until (optional)<input type="date" className={`${field} font-normal`} value={m.validUntil} onChange={(e) => setM({ ...m, validUntil: e.target.value })} /></label>
        </div>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">File<input ref={ref} type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" className="text-sm font-normal" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <div><Button disabled={!file || !m.title.trim() || up.isPending} onClick={() => up.mutate()}>{up.isPending ? "Uploading…" : "Upload"}</Button></div>
      </Section>
      <Section title="Your documents">
        {!items.length ? <Empty title="No documents yet" /> : (
          <ul className="flex flex-col divide-y divide-rule">{items.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><div><b>{e.title}</b><div className="text-sm text-muted">{e.fileName}{e.validUntil ? ` · valid until ${fmtDate(e.validUntil)}` : ""}{e.reviewNote ? ` · ${e.reviewNote}` : ""}</div></div>
              <Badge tone={e.status === "ACCEPTED" ? "good" : e.status === "REJECTED" ? "danger" : "caution"}>{e.status === "PENDING_REVIEW" ? "Being reviewed" : e.status === "ACCEPTED" ? "Accepted" : "Not accepted"}</Badge></li>
          ))}</ul>
        )}
      </Section>
    </div>
  );
}

function Subs({ base, items, onDone, fail }: { base: string; items: Portal["subprocessors"]; onDone: () => void; fail: (e: unknown) => void }) {
  const [s, setS] = useState({ name: "", service: "", country: "" });
  const add = useMutation({ mutationFn: () => api.post(`${base}/subprocessors`, { name: s.name.trim(), service: s.service, country: s.country }), onSuccess: () => { setS({ name: "", service: "", country: "" }); onDone(); }, onError: fail });
  return (
    <div className="flex flex-col gap-5">
      <Section title="List a sub-processor" description="Another company that handles this customer's data for you. Your customer approves each one.">
        <div className="grid gap-3 md:grid-cols-3">
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Name<input className={`${field} font-normal`} value={s.name} maxLength={120} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">What they do<input className={`${field} font-normal`} value={s.service} maxLength={300} onChange={(e) => setS({ ...s, service: e.target.value })} /></label>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Country<input className={`${field} font-normal`} value={s.country} maxLength={60} onChange={(e) => setS({ ...s, country: e.target.value })} /></label>
        </div>
        <div><Button disabled={!s.name.trim() || add.isPending} onClick={() => add.mutate()}>Add sub-processor</Button></div>
      </Section>
      <Section title="Your sub-processors">
        {!items.length ? <Empty title="None listed yet" /> : (
          <ul className="flex flex-col divide-y divide-rule">{items.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><div><b>{x.name}</b><div className="text-sm text-muted">{[x.service, x.country].filter(Boolean).join(" · ")}</div></div>
              <Badge tone={x.status === "APPROVED" ? "good" : x.status === "REJECTED" ? "danger" : "caution"}>{x.status === "PENDING" ? "Waiting for approval" : x.status.toLowerCase()}</Badge></li>
          ))}</ul>
        )}
      </Section>
    </div>
  );
}
