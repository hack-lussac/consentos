import { useState, type ReactNode } from "react";
import { DocumentLibrary } from "./documents";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, TextField } from "../components/ui";
import { Loading } from "../components/Loading";
import { AssessmentsTab, EvidenceTab, PortalTab } from "../components/VendorPortalTabs";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { fmtDate, fmtDateTime } from "../lib/format";
import { downloadBlob } from "../lib/assessment";
import { DataTab } from "../components/VendorDataTab";

type Level = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
type Factor = { kind: "inherent" | "gap"; label: string; points: number };
type Finding = { id: string; title: string; severity: string; status: string; rootCause: string; actionPlan: string; ownerName: string | null; targetDate: string | null; overdue: boolean; closureNote: string; acceptedReason: string };
type Contract = { id: string; kind: string; title: string; version: string; signedAt: string | null; expiresAt: string | null; daysLeft: number | null; autoRenews: boolean; status: string; hasDataClause: boolean; hasAuditRight: boolean; hasTerminationClause: boolean; breachNoticeHours: number | null; documentUrl: string };
type Sub = { id: string; name: string; service: string; country: string; dataAccess: string; status: string };
type Approval = { id: string; step: string; status: string; comment: string; decidedAt: string | null; decidedBy: string | null; round: number };
type Profile = {
  vendor: { id: string; name: string; role: string; service: string; country: string; status: string; criticality: string; onboardingStatus: string; ownerName: string | null; dataTypes: string[] };
  risk: { inherent: number; gaps: number; score: number; level: Level; factors: Factor[] };
  findings: Finding[]; contracts: Contract[]; subprocessors: Sub[]; approvals: Approval[]; offboarding: Record<string, boolean>; questionnaires: { sent: number; answered: number };
  activity: { id: string; kind: string; detail: string; at: string; actor: string | null }[];
};
const TABS = ["Overview", "Findings", "Assessments", "Evidence", "Documents", "Contracts", "Sub-processors", "Data", "Approval", "Portal", "Offboarding", "Timeline"] as const;
const lvlTone = (l: string) => (l === "CRITICAL" || l === "HIGH" ? "danger" : l === "MEDIUM" ? "caution" : "neutral") as "danger" | "caution" | "neutral";
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const STEP: Record<string, string> = { SECURITY: "Security", PRIVACY: "Privacy", BUSINESS: "Business owner", COMPLIANCE: "Compliance", PROCUREMENT: "Procurement" };
const OFF: Record<string, string> = { contractTerminated: "Contract ended", accessRevoked: "Their access to our systems removed", apiKeysRevoked: "API keys revoked", accountsDeactivated: "Accounts deactivated", dataReturned: "Our data returned", deletionVerified: "Deletion confirmed in writing", backupsHandled: "Backups handled", subprocessorsNotified: "Their sub-processors told", finalReview: "Final risk review done" };
const ONB: Record<string, string> = { DRAFT: "Draft", IN_REVIEW: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected" };

export function VendorProfilePage() {
  const { orgId = "", id = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const qc = useQueryClient();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const base = `/organizations/${orgId}/vendors/${id}`;
  const q = useQuery({ queryKey: ["vendor-profile", orgId, id], queryFn: () => api.get<Profile>(`${base}/profile`) });
  const done = (text?: string) => { void qc.invalidateQueries({ queryKey: ["vendor-profile", orgId, id] }); void qc.invalidateQueries({ queryKey: ["vendor-dashboard", orgId] }); if (text) setFlash({ tone: "success", text }); };
  const fail = (e: unknown) => setFlash({ tone: "error", text: errorText(e) });
  const run = useMutation({ mutationFn: (f: () => Promise<unknown>) => f(), onSuccess: () => done("Saved."), onError: fail });
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Notice tone="error">This vendor could not be loaded. <Link to={`/o/${orgId}/vendors`} className="underline">Back to vendors</Link></Notice>;
  const p = q.data; const v = p.vendor;
  const act = (f: () => Promise<unknown>) => run.mutate(f);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={v.name}>
        <p className="text-sm text-muted"><Link to={`/o/${orgId}/vendors`} className="underline">Vendors</Link> · {v.service || "No description yet"}{v.country ? ` · ${v.country}` : ""}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={lvlTone(p.risk.level)}>Risk: {p.risk.level.toLowerCase()} ({p.risk.score})</Badge>
          <Badge>Criticality: {v.criticality.toLowerCase()}</Badge>
          <Badge tone={v.onboardingStatus === "APPROVED" ? "good" : v.onboardingStatus === "REJECTED" ? "danger" : "caution"}>{ONB[v.onboardingStatus]}</Badge>
          {v.status === "OFFBOARDED" && <Badge>Stopped using</Badge>}
          <Button variant="secondary" onClick={() => void api.getBlob(`${base}/report.pdf`).then((x) => downloadBlob(x, `${v.name.replace(/[^A-Za-z0-9 _-]/g, "").trim() || "vendor"}.pdf`)).catch(fail)}>Download PDF</Button>
        </div>
      </PageHeader>
      {flash && <Notice tone={flash.tone === "success" ? "success" : "error"}>{flash.text}</Notice>}
      <div role="tablist" aria-label="Vendor sections" className="flex flex-wrap gap-1 border-b border-rule">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t ? "border-notary text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {t}{t === "Findings" && p.findings.filter((f) => f.status === "OPEN" || f.status === "IN_PROGRESS").length > 0 ? ` (${p.findings.filter((f) => f.status === "OPEN" || f.status === "IN_PROGRESS").length})` : ""}
          </button>
        ))}
      </div>

      {tab === "Overview" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Section title="Why this risk rating" description="Every point comes from a fact below. Fix a gap and the score drops.">
            <div className="flex flex-wrap gap-4 text-sm"><span>Relationship risk <b>{p.risk.inherent}</b></span><span>Open gaps <b>{p.risk.gaps}</b></span><span>Total <b>{p.risk.score}</b></span></div>
            <ul className="flex flex-col divide-y divide-rule text-sm">
              {p.risk.factors.map((f) => <li key={f.label} className="flex items-start justify-between gap-3 py-2"><span>{f.label}<span className="ml-2 text-xs text-muted">{f.kind === "gap" ? "gap" : "relationship"}</span></span><b>+{f.points}</b></li>)}
              {!p.risk.factors.length && <li className="py-2 text-muted">Nothing adds to the score.</li>}
            </ul>
          </Section>
          <Section title="Details">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted">Role</dt><dd>{v.role.toLowerCase()}</dd>
              <dt className="text-muted">Business owner</dt><dd>{v.ownerName ?? "Not set"}</dd>
              <dt className="text-muted">Personal data</dt><dd>{v.dataTypes.join(", ") || "None listed"}</dd>
              <dt className="text-muted">Security questionnaires</dt><dd>{p.questionnaires.answered} answered, {p.questionnaires.sent} waiting</dd>
              <dt className="text-muted">Open findings</dt><dd>{p.findings.filter((f) => f.status === "OPEN" || f.status === "IN_PROGRESS").length}</dd>
              <dt className="text-muted">Active contracts</dt><dd>{p.contracts.filter((c) => c.status === "ACTIVE").length}</dd>
            </dl>
            {manage && (
              <SelectField label="How critical is this vendor to your business?" value={v.criticality} onChange={(e) => act(() => api.put(`${base}/criticality`, { criticality: e.target.value }))}>
                <option value="LOW">Low: easy to replace</option><option value="MEDIUM">Medium</option><option value="HIGH">High: important service</option><option value="CRITICAL">Critical: business stops without them</option>
              </SelectField>
            )}
          </Section>
        </div>
      )}

      {tab === "Findings" && <FindingsTab p={p} manage={manage} base={base} act={act} />}
      {tab === "Assessments" && <AssessmentsTab base={base} orgId={orgId} manage={manage} onChanged={() => done()} />}
      {tab === "Evidence" && <EvidenceTab base={base} orgId={orgId} manage={manage} onChanged={() => done()} />}
      {tab === "Data" && <DataTab base={base} orgId={orgId} manage={manage} onChanged={() => done()} />}
      {tab === "Portal" && <PortalTab base={base} orgId={orgId} manage={manage} onChanged={() => done()} />}
      {tab === "Documents" && <DocumentLibrary orgId={orgId} linkType="vendor" linkId={id} title="Documents for this vendor" description="Agreements, certificates and reports for this vendor. Each file is checked before it is saved, and you get emails before one expires." />}
      {tab === "Contracts" && <ContractsTab p={p} manage={manage} base={base} act={act} />}
      {tab === "Sub-processors" && <SubsTab p={p} manage={manage} base={base} act={act} />}
      {tab === "Approval" && <ApprovalTab p={p} manage={manage} base={base} act={act} />}
      {tab === "Offboarding" && (
        <Section title="Offboarding checklist" description="The vendor is marked as stopped only when every step is confirmed.">
          <ul className="flex flex-col gap-2">
            {Object.keys(OFF).map((k) => (
              <li key={k}><label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-4 w-4" disabled={!manage || run.isPending || v.status === "OFFBOARDED"} checked={p.offboarding[k] === true} onChange={(e) => act(() => api.put(`${base}/offboarding`, { [k]: e.target.checked }))} />{OFF[k]}</label></li>
            ))}
          </ul>
        </Section>
      )}
      {tab === "Timeline" && (
        <Section title="Everything that has happened" description="Newest first. Each change is also written to the audit trail.">
          {!p.activity.length ? <Empty title="No activity yet">Changes to this vendor will show up here.</Empty> : (
            <ol className="flex flex-col gap-3 border-l border-rule pl-4">
              {p.activity.map((x) => <li key={x.id} className="text-sm"><div>{x.detail}</div><div className="text-xs text-muted">{fmtDateTime(x.at)}{x.actor ? ` · ${x.actor}` : ""}</div></li>)}
            </ol>
          )}
        </Section>
      )}
    </div>
  );
}

type TabProps = { p: Profile; manage: boolean; base: string; act: (f: () => Promise<unknown>) => void };
const Row = ({ children }: { children: ReactNode }) => <li className="flex flex-col gap-2 py-3">{children}</li>;

function FindingsTab({ p, manage, base, act }: TabProps) {
  const [f, setF] = useState({ title: "", severity: "MEDIUM", targetDate: "", actionPlan: "" });
  return (
    <div className="flex flex-col gap-5">
      {manage && (
        <Section title="Add a finding" description="A problem found in a review, audit or questionnaire.">
          <div className="grid gap-3 md:grid-cols-4">
            <TextField label="What is wrong" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} className="md:col-span-2" />
            <SelectField label="Severity" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>{["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"].map((s) => <option key={s} value={s}>{s[0] + s.slice(1).toLowerCase()}</option>)}</SelectField>
            <TextField label="Fix by" type="date" value={f.targetDate} onChange={(e) => setF({ ...f, targetDate: e.target.value })} />
            <TextField label="Plan to fix it" value={f.actionPlan} onChange={(e) => setF({ ...f, actionPlan: e.target.value })} maxLength={2000} className="md:col-span-4" />
          </div>
          <div><Button disabled={!f.title.trim()} onClick={() => { act(() => api.post(`${base}/findings`, { title: f.title.trim(), severity: f.severity, actionPlan: f.actionPlan, targetDate: f.targetDate || null })); setF({ title: "", severity: "MEDIUM", targetDate: "", actionPlan: "" }); }}>Add finding</Button></div>
        </Section>
      )}
      <Section title="Findings and fixes">
        {!p.findings.length ? <Empty title="No findings">Nothing has been recorded against this vendor.</Empty> : (
          <ul className="flex flex-col divide-y divide-rule">
            {p.findings.map((x) => <FindingRow key={x.id} x={x} manage={manage} base={base} act={act} />)}
          </ul>
        )}
      </Section>
    </div>
  );
}
function FindingRow({ x, manage, base, act }: { x: Finding; manage: boolean; base: string; act: TabProps["act"] }) {
  const [note, setNote] = useState("");
  const open = x.status === "OPEN" || x.status === "IN_PROGRESS";
  const patch = (b: object) => act(() => api.patch(`${base}/findings/${x.id}`, b));
  return (
    <Row>
      <div className="flex flex-wrap items-center gap-2"><b>{x.title}</b><Badge tone={x.severity === "CRITICAL" || x.severity === "HIGH" ? "danger" : x.severity === "MEDIUM" ? "caution" : "neutral"}>{x.severity.toLowerCase()}</Badge><Badge tone={x.status === "CLOSED" ? "good" : "neutral"}>{x.status.toLowerCase().replace("_", " ")}</Badge>{x.overdue && <Badge tone="danger">overdue</Badge>}</div>
      <div className="text-sm text-muted">{x.targetDate ? `Fix by ${fmtDate(x.targetDate)}` : "No target date"}{x.ownerName ? ` · ${x.ownerName}` : ""}{x.actionPlan ? ` · ${x.actionPlan}` : ""}</div>
      {x.closureNote && <div className="text-sm">Closed: {x.closureNote}</div>}
      {x.acceptedReason && <div className="text-sm">Risk accepted: {x.acceptedReason}</div>}
      {manage && open && (
        <div className="flex flex-wrap items-end gap-2">
          {x.status === "OPEN" && <Button variant="secondary" onClick={() => patch({ status: "IN_PROGRESS" })}>Start work</Button>}
          <TextField label="Closure note or reason" value={note} onChange={(e) => setNote(e.target.value)} className="min-w-[14rem] flex-1" />
          <Button variant="secondary" disabled={!note.trim()} onClick={() => patch({ status: "CLOSED", closureNote: note })}>Close: fixed</Button>
          <Button variant="quiet" disabled={!note.trim()} onClick={() => patch({ status: "ACCEPTED", acceptedReason: note })}>Accept the risk</Button>
        </div>
      )}
      {manage && !open && <div><Button variant="quiet" onClick={() => patch({ status: "OPEN" })}>Reopen</Button> <Button variant="quiet" onClick={() => { if (window.confirm("Delete this finding?")) act(() => api.del(`${base}/findings/${x.id}`)); }}>Delete</Button></div>}
    </Row>
  );
}

function ContractsTab({ p, manage, base, act }: TabProps) {
  const [c, setC] = useState({ kind: "DPA", title: "", version: "1.0", signedAt: "", expiresAt: "", breach: "", data: false, audit: false, term: false, url: "" });
  return (
    <div className="flex flex-col gap-5">
      {manage && (
        <Section title="Add a contract" description="The DPA matters most: it must cover data protection, audit rights and how fast the vendor tells you about a breach.">
          <div className="grid gap-3 md:grid-cols-4">
            <SelectField label="Type" value={c.kind} onChange={(e) => setC({ ...c, kind: e.target.value })}>{["MSA", "NDA", "DPA", "SLA", "SECURITY", "PRIVACY", "OTHER"].map((k) => <option key={k} value={k}>{k === "SECURITY" ? "Security addendum" : k === "PRIVACY" ? "Privacy addendum" : k}</option>)}</SelectField>
            <TextField label="Title" value={c.title} onChange={(e) => setC({ ...c, title: e.target.value })} className="md:col-span-2" maxLength={200} />
            <TextField label="Version" value={c.version} onChange={(e) => setC({ ...c, version: e.target.value })} maxLength={30} />
            <TextField label="Signed on" type="date" value={c.signedAt} onChange={(e) => setC({ ...c, signedAt: e.target.value })} />
            <TextField label="Ends on" type="date" value={c.expiresAt} onChange={(e) => setC({ ...c, expiresAt: e.target.value })} />
            <TextField label="Breach notice (hours)" type="number" min={1} value={c.breach} onChange={(e) => setC({ ...c, breach: e.target.value })} />
            <TextField label="Link to the document (https://)" value={c.url} onChange={(e) => setC({ ...c, url: e.target.value })} maxLength={500} />
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={c.data} onChange={(e) => setC({ ...c, data: e.target.checked })} /> Data protection clause</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={c.audit} onChange={(e) => setC({ ...c, audit: e.target.checked })} /> Audit right</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={c.term} onChange={(e) => setC({ ...c, term: e.target.checked })} /> Termination clause</label>
          </div>
          <div><Button disabled={!c.title.trim()} onClick={() => { act(() => api.post(`${base}/contracts`, { kind: c.kind, title: c.title.trim(), version: c.version || "1.0", signedAt: c.signedAt || null, expiresAt: c.expiresAt || null, breachNoticeHours: c.breach ? Number(c.breach) : null, hasDataClause: c.data, hasAuditRight: c.audit, hasTerminationClause: c.term, documentUrl: c.url })); setC({ ...c, title: "", signedAt: "", expiresAt: "", breach: "", url: "" }); }}>Add contract</Button></div>
        </Section>
      )}
      <Section title="Contracts">
        {!p.contracts.length ? <Empty title="No contracts recorded">Add the agreement you have with this vendor so renewals and missing clauses are tracked.</Empty> : (
          <ul className="flex flex-col divide-y divide-rule">
            {p.contracts.map((x) => (
              <Row key={x.id}>
                <div className="flex flex-wrap items-center gap-2"><b>{x.title}</b><Badge>{x.kind}</Badge><span className="text-xs text-muted">v{x.version}</span>
                  {x.daysLeft !== null && <Badge tone={x.daysLeft < 0 ? "danger" : x.daysLeft <= 60 ? "caution" : "neutral"}>{x.daysLeft < 0 ? "expired" : `${x.daysLeft} days left`}</Badge>}</div>
                <div className="text-sm text-muted">{x.signedAt ? `Signed ${fmtDate(x.signedAt)}` : "Not signed yet"}{x.expiresAt ? ` · ends ${fmtDate(x.expiresAt)}` : ""} · {x.hasDataClause ? "data clause" : "no data clause"} · {x.hasAuditRight ? "audit right" : "no audit right"} · {x.breachNoticeHours ? `breach notice ${x.breachNoticeHours}h` : "no breach notice time"}</div>
                {x.documentUrl && <a href={x.documentUrl} target="_blank" rel="noopener noreferrer" className="text-sm underline">Open document</a>}
                {manage && <div><Button variant="quiet" onClick={() => { if (window.confirm("Delete this contract?")) act(() => api.del(`${base}/contracts/${x.id}`)); }}>Delete</Button></div>}
              </Row>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function SubsTab({ p, manage, base, act }: TabProps) {
  const [s, setS] = useState({ name: "", service: "", country: "" });
  return (
    <div className="flex flex-col gap-5">
      {manage && (
        <Section title="Add a sub-processor" description="A company your vendor uses to handle your data. Approve or reject each one.">
          <div className="grid gap-3 md:grid-cols-3">
            <TextField label="Name" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} maxLength={120} />
            <TextField label="What they do" value={s.service} onChange={(e) => setS({ ...s, service: e.target.value })} maxLength={300} />
            <TextField label="Country" value={s.country} onChange={(e) => setS({ ...s, country: e.target.value })} maxLength={60} />
          </div>
          <div><Button disabled={!s.name.trim()} onClick={() => { act(() => api.post(`${base}/subprocessors`, { name: s.name.trim(), service: s.service, country: s.country })); setS({ name: "", service: "", country: "" }); }}>Add sub-processor</Button></div>
        </Section>
      )}
      <Section title="Sub-processors">
        {!p.subprocessors.length ? <Empty title="None listed">Ask the vendor who else touches your data, then list them here.</Empty> : (
          <ul className="flex flex-col divide-y divide-rule">
            {p.subprocessors.map((x) => (
              <Row key={x.id}>
                <div className="flex flex-wrap items-center gap-2"><b>{x.name}</b><Badge tone={x.status === "APPROVED" ? "good" : x.status === "REJECTED" ? "danger" : "caution"}>{x.status.toLowerCase()}</Badge><span className="text-sm text-muted">{x.service}{x.country ? ` · ${x.country}` : ""}</span></div>
                {manage && <div className="flex gap-2">
                  {x.status !== "APPROVED" && <Button variant="secondary" onClick={() => act(() => api.post(`${base}/subprocessors/${x.id}/decision`, { status: "APPROVED" }))}>Approve</Button>}
                  {x.status !== "REJECTED" && <Button variant="secondary" onClick={() => act(() => api.post(`${base}/subprocessors/${x.id}/decision`, { status: "REJECTED" }))}>Reject</Button>}
                  <Button variant="quiet" onClick={() => { if (window.confirm(`Remove ${x.name}?`)) act(() => api.del(`${base}/subprocessors/${x.id}`)); }}>Remove</Button>
                </div>}
              </Row>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function ApprovalTab({ p, manage, base, act }: TabProps) {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const mayDecide = (step: string) => can(`vendor:approve_${step.toLowerCase()}`);
  const [comment, setComment] = useState("");
  const round = p.approvals[0]?.round;
  const current = p.approvals.filter((a) => a.round === round);
  return (
    <Section title="Approval before you use this vendor" description="Who must sign off depends on how critical the vendor is and whether they handle personal data. Each step can only be decided by people whose role allows it, or by the approvers named for that step.">
      <div className="flex flex-wrap items-center gap-2"><Badge tone={p.vendor.onboardingStatus === "APPROVED" ? "good" : p.vendor.onboardingStatus === "REJECTED" ? "danger" : "caution"}>{ONB[p.vendor.onboardingStatus]}</Badge>
        {manage && p.vendor.onboardingStatus !== "IN_REVIEW" && <Button onClick={() => act(() => api.post(`${base}/approvals`, {}))}>{current.length ? "Start a new approval round" : "Start approval"}</Button>}</div>
      {!current.length ? <Empty title="No approval started">Starting one asks the right people to sign off, step by step.</Empty> : (
        <>
          {current.some((a) => a.status === "PENDING" && mayDecide(a.step)) && <TextField label="Comment (needed to reject)" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />}
          <ul className="flex flex-col divide-y divide-rule">
            {current.map((a) => (
              <Row key={a.id}>
                <div className="flex flex-wrap items-center gap-2"><b>{STEP[a.step]}</b><Badge tone={a.status === "APPROVED" ? "good" : a.status === "REJECTED" ? "danger" : "caution"}>{a.status.toLowerCase()}</Badge><span className="text-xs text-muted">Round {a.round}</span></div>
                {a.decidedAt && <div className="text-sm text-muted">{a.decidedBy ?? "Someone"} on {fmtDate(a.decidedAt)}{a.comment ? `: ${a.comment}` : ""}</div>}
                {a.status === "PENDING" && mayDecide(a.step) && <div className="flex gap-2"><Button variant="secondary" onClick={() => { act(() => api.post(`${base}/approvals/${a.id}/decision`, { decision: "APPROVED", comment })); setComment(""); }}>Approve</Button><Button variant="danger" onClick={() => { act(() => api.post(`${base}/approvals/${a.id}/decision`, { decision: "REJECTED", comment })); setComment(""); }}>Reject</Button></div>}
              </Row>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}
