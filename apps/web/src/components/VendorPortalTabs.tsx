import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Empty, Notice, Section } from "./ui";
import { AssessmentForm } from "./AssessmentForm";
import { Loading } from "./Loading";
import { api, ApiError } from "../lib/api";
import { downloadBlob, type AnswerMap, type Q } from "../lib/assessment";
import { fmtDate, fmtDateTime } from "../lib/format";

const field = "w-full rounded-md border border-rule bg-surface px-3 py-2 text-sm";
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const KINDS: [string, string][] = [["CERTIFICATE", "Certificate"], ["AUDIT_REPORT", "Audit report"], ["POLICY", "Policy"], ["CONTRACT", "Contract"], ["OTHER", "Other"]];
type Props = { base: string; orgId: string; manage: boolean; onChanged: () => void };
const useFlash = () => { const [f, setF] = useState<{ tone: "success" | "error"; text: string } | null>(null); return { f, ok: (text: string) => setF({ tone: "success", text }), bad: (e: unknown) => setF({ tone: "error", text: errorText(e) }) }; };
const Flash = ({ f }: { f: ReturnType<typeof useFlash>["f"] }) => (f ? <Notice tone={f.tone === "success" ? "success" : "error"}>{f.text}</Notice> : null);

// ---------------------------------------------------------------- evidence
type Ev = { scanEngine: string; scanNote: string; id: string; kind: string; title: string; issuer: string; validUntil: string | null; fileName: string; size: number; sha256: string; url: string; hasFile: boolean; source: string; status: string; reviewNote: string; createdAt: string; daysLeft: number | null };
export function EvidenceTab({ base, manage, onChanged }: Props) {
  const qc = useQueryClient(); const { f, ok, bad } = useFlash();
  const q = useQuery({ queryKey: ["vendor-evidence", base], queryFn: () => api.get<{ data: Ev[] }>(`${base}/evidence`) });
  const [m, setM] = useState({ kind: "CERTIFICATE", title: "", issuer: "", validUntil: "", url: "" });
  const [file, setFile] = useState<File | null>(null); const ref = useRef<HTMLInputElement>(null);
  const reload = () => { void qc.invalidateQueries({ queryKey: ["vendor-evidence", base] }); onChanged(); };
  const add = useMutation({
    mutationFn: () => { const fd = new FormData(); for (const [k, v] of Object.entries(m)) fd.set(k, v.trim()); if (file) fd.set("file", file); return api.post(`${base}/evidence`, fd); },
    onSuccess: () => { setM({ kind: "CERTIFICATE", title: "", issuer: "", validUntil: "", url: "" }); setFile(null); if (ref.current) ref.current.value = ""; ok("Evidence added."); reload(); }, onError: bad,
  });
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: () => { ok("Saved."); reload(); }, onError: bad });
  const get = async (e: Ev) => { try { downloadBlob(await api.getBlob(`${base}/evidence/${e.id}/download`), e.fileName || "evidence"); } catch (x) { bad(x); } };
  return (
    <div className="flex flex-col gap-5">
      <Flash f={f} />
      {manage && (
        <Section title="Add evidence" description="Certificates, audit reports and policies. Upload a file (PDF, PNG, JPG, DOCX or XLSX, up to 10 MB) or paste a link. Files with macros, scripts or hidden code are refused. Files staff add are accepted straight away.">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Type<select className={`${field} font-normal`} value={m.kind} onChange={(e) => setM({ ...m, kind: e.target.value })}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Title<input className={`${field} font-normal`} value={m.title} maxLength={200} onChange={(e) => setM({ ...m, title: e.target.value })} /></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Issued by<input className={`${field} font-normal`} value={m.issuer} maxLength={120} onChange={(e) => setM({ ...m, issuer: e.target.value })} /></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Valid until<input type="date" className={`${field} font-normal`} value={m.validUntil} onChange={(e) => setM({ ...m, validUntil: e.target.value })} /></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">File<input ref={ref} type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" className="text-sm font-normal" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Or a link<input className={`${field} font-normal`} value={m.url} maxLength={500} placeholder="https://" onChange={(e) => setM({ ...m, url: e.target.value })} /></label>
          </div>
          <div><Button disabled={!m.title.trim() || (!file && !m.url.trim()) || add.isPending} onClick={() => add.mutate()}>{add.isPending ? "Adding…" : "Add evidence"}</Button></div>
        </Section>
      )}
      <Section title="Evidence">
        {q.isLoading ? <Loading /> : !q.data?.data.length ? <Empty title="No evidence yet">Add the vendor's certificates and reports, or send them the portal link so they can upload their own.</Empty> : (
          <ul className="flex flex-col divide-y divide-rule">
            {q.data.data.map((e) => (
              <li key={e.id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b>{e.title}</b><Badge>{KINDS.find((k) => k[0] === e.kind)?.[1] ?? e.kind}</Badge>
                  <Badge tone={e.status === "ACCEPTED" ? "good" : e.status === "REJECTED" ? "danger" : "caution"}>{e.status === "PENDING_REVIEW" ? "needs review" : e.status.toLowerCase()}</Badge>
                  {e.source === "VENDOR" && <Badge tone="notary">from the vendor</Badge>}
                  {e.daysLeft !== null && <Badge tone={e.daysLeft < 0 ? "danger" : e.daysLeft <= 30 ? "caution" : "neutral"}>{e.daysLeft < 0 ? "expired" : `${e.daysLeft} days left`}</Badge>}
                </div>
                <div className="text-sm text-muted">{[e.issuer, e.validUntil ? `valid until ${fmtDate(e.validUntil)}` : "", e.fileName, e.hasFile ? `${Math.max(1, Math.round(e.size / 1024))} KB` : "", `added ${fmtDate(e.createdAt)}`].filter(Boolean).join(" · ")}</div>
                {e.sha256 && <div className="break-all text-xs text-muted">SHA-256 {e.sha256}</div>}
                {e.hasFile && <div className="text-xs text-muted">{e.scanEngine === "clamav+built-in" ? "Scanned with antivirus and built-in checks." : e.scanEngine === "built-in" ? "Built-in checks only. No antivirus engine scanned this file." : "Not scanned (added before scanning existed)."}{e.scanNote && e.scanEngine === "built-in" && /could not be reached/.test(e.scanNote) ? " The antivirus engine could not be reached." : ""}</div>}
                {e.reviewNote && <div className="text-sm">Review note: {e.reviewNote}</div>}
                <div className="flex flex-wrap gap-2">
                  {e.hasFile && <Button variant="secondary" onClick={() => void get(e)}>Download</Button>}
                  {e.url && <a className="inline-flex items-center rounded-md border border-rule px-3 py-1.5 text-sm font-semibold underline" href={e.url} target="_blank" rel="noopener noreferrer">Open link</a>}
                  {manage && e.status !== "ACCEPTED" && <Button variant="secondary" onClick={() => act.mutate(() => api.post(`${base}/evidence/${e.id}/review`, { decision: "ACCEPTED", note: "" }))}>Accept</Button>}
                  {manage && e.status !== "REJECTED" && <Button variant="secondary" onClick={() => { const note = window.prompt("Why isn't this acceptable? The vendor sees this.", "") ?? null; if (note !== null) act.mutate(() => api.post(`${base}/evidence/${e.id}/review`, { decision: "REJECTED", note })); }}>Reject</Button>}
                  {manage && <Button variant="quiet" onClick={() => { if (window.confirm(`Remove “${e.title}”?`)) act.mutate(() => api.del(`${base}/evidence/${e.id}`)); }}>Remove</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- portal link
type Link = { id: string; sentTo: string; expiresAt: string; revokedAt: string | null; lastUsedAt: string | null; createdAt: string; live: boolean };
export function PortalTab({ base, manage, onChanged }: Props) {
  const qc = useQueryClient(); const { f, ok, bad } = useFlash();
  const q = useQuery({ queryKey: ["vendor-links", base], queryFn: () => api.get<{ data: Link[] }>(`${base}/portal-links`) });
  const [to, setTo] = useState(""); const [days, setDays] = useState(30); const [made, setMade] = useState<string | null>(null);
  const reload = () => { void qc.invalidateQueries({ queryKey: ["vendor-links", base] }); onChanged(); };
  const make = useMutation({ mutationFn: () => api.post<{ url: string; emailed: boolean }>(`${base}/portal-links`, { to: to.trim(), days }), onSuccess: (r) => { setMade(r.url.startsWith("http") ? r.url : `${window.location.origin}${r.url}`); setTo(""); ok(r.emailed ? "Link emailed to the vendor. You can also copy it below." : "Link created. Copy it below and send it to the vendor."); reload(); }, onError: bad });
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`${base}/portal-links/${id}`), onSuccess: () => { setMade(null); ok("Link revoked. It stops working now."); reload(); }, onError: bad });
  return (
    <div className="flex flex-col gap-5">
      <Flash f={f} />
      {manage && (
        <Section title="Give the vendor a portal link" description="The vendor needs no account. The link opens a private page with only their requests: assessments, findings, documents and sub-processors. Anyone who holds the link can act for the vendor, so send it to one person and revoke it when done.">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Email it to (optional)<input type="email" className={`${field} font-normal`} value={to} maxLength={254} onChange={(e) => setTo(e.target.value)} placeholder="name@vendor.com" /></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Works for<select className={`${field} font-normal`} value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
          </div>
          <div><Button disabled={make.isPending} onClick={() => make.mutate()}>{make.isPending ? "Creating…" : to.trim() ? "Create and email link" : "Create link"}</Button></div>
          {made && (
            <div className="flex flex-col gap-2 rounded-md border border-rule bg-paper p-3">
              <div className="text-sm font-semibold">Copy this link now. It is shown only once.</div>
              <input readOnly className={`${field} font-mono text-xs`} value={made} onFocus={(e) => e.currentTarget.select()} aria-label="Portal link" />
              <div><Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(made).then(() => ok("Copied."))}>Copy link</Button></div>
            </div>
          )}
        </Section>
      )}
      <Section title="Links">
        {q.isLoading ? <Loading /> : !q.data?.data.length ? <Empty title="No links yet" /> : (
          <ul className="flex flex-col divide-y divide-rule">
            {q.data.data.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="text-sm"><div className="flex items-center gap-2"><Badge tone={l.live ? "good" : "neutral"}>{l.revokedAt ? "revoked" : l.live ? "live" : "expired"}</Badge><span>{l.sentTo || "Link copied, not emailed"}</span></div>
                  <div className="text-muted">Created {fmtDateTime(l.createdAt)} · expires {fmtDate(l.expiresAt)} · {l.lastUsedAt ? `last opened ${fmtDateTime(l.lastUsedAt)}` : "never opened"}</div></div>
                {manage && l.live && <Button variant="danger" onClick={() => { if (window.confirm("Revoke this link? The vendor will lose access at once.")) revoke.mutate(l.id); }}>Revoke</Button>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- assessments
type Tpl = { id: string | null; builtIn: boolean; name: string; description: string; count: number };
type Asm = { id: string; template: string; status: string; round: number; dueDate: string | null; score: number | null; submittedBy: string; submittedAt: string | null; overdue: boolean; count: number };
type Detail = Asm & { questions: Q[]; answers: AnswerMap; history: { at: string; event: string; round: number; note?: string; score?: number }[]; result: { score: number | null; gaps: { id: string; text: string; verdict: "partial" | "bad"; ref?: string; kind?: string; section: string }[]; sections: { section: string; score: number }[] }; missing: { id: string }[]; evidence: { id: string; title: string; kind: string; validUntil: string | null; status: string }[] };
const ST: Record<string, string> = { SENT: "Sent, waiting for the vendor", SUBMITTED: "Needs your review", CHANGES_REQUESTED: "Changes requested", APPROVED: "Approved", REJECTED: "Rejected", DRAFT: "Draft" };
const stTone = (s: string) => (s === "APPROVED" ? "good" : s === "REJECTED" ? "danger" : s === "SUBMITTED" || s === "CHANGES_REQUESTED" ? "caution" : "neutral") as "good" | "danger" | "caution" | "neutral";

export function AssessmentsTab({ base, manage, onChanged }: Props) {
  const qc = useQueryClient(); const { f, ok, bad } = useFlash();
  const list = useQuery({ queryKey: ["vendor-asm", base], queryFn: () => api.get<{ data: Asm[] }>(`${base}/assessments`) });
  const tpl = useQuery({ queryKey: ["vendor-tpl", base], queryFn: () => api.get<{ data: Tpl[] }>(`${base.replace(/\/vendors\/[^/]+$/, "")}/vendor-risk/templates`) });
  const [pick, setPick] = useState(""); const [days, setDays] = useState(21); const [reuse, setReuse] = useState(true); const [open, setOpen] = useState<string | null>(null);
  const reload = () => { void qc.invalidateQueries({ queryKey: ["vendor-asm", base] }); onChanged(); };
  const send = useMutation({ mutationFn: () => api.post<{ id: string; carried: number }>(`${base}/assessments`, { template: pick || tpl.data?.data[0]?.name, dueDays: days, reuse }), onSuccess: (r) => { ok(r.carried ? `Assessment sent with ${r.carried} earlier answers filled in. The vendor checks them in their portal.` : "Assessment sent. The vendor sees it in their portal."); reload(); }, onError: bad });
  if (open) return <Review base={base} id={open} manage={manage} onBack={() => { setOpen(null); reload(); }} />;
  return (
    <div className="flex flex-col gap-5">
      <Flash f={f} />
      {manage && (
        <Section title="Send an assessment" description="The vendor answers in their portal, so make sure they have a portal link (Portal tab). Each assessment keeps the questions as they were when you sent it.">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Template<select className={`${field} font-normal`} value={pick || tpl.data?.data[0]?.name || ""} onChange={(e) => setPick(e.target.value)}>{tpl.data?.data.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.count} questions)</option>)}</select></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Due in<select className={`${field} font-normal`} value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 14, 21, 30, 60].map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={reuse} onChange={(e) => setReuse(e.target.checked)} />Fill in answers this vendor gave before (they check them first)</label>
          {tpl.data && <p className="text-sm text-muted">{tpl.data.data.find((t) => t.name === (pick || tpl.data.data[0]?.name))?.description}</p>}
          <div><Button disabled={send.isPending || !tpl.data?.data.length} onClick={() => send.mutate()}>{send.isPending ? "Sending…" : "Send assessment"}</Button></div>
        </Section>
      )}
      <Section title="Assessments">
        {list.isLoading ? <Loading /> : !list.data?.data.length ? <Empty title="No assessments yet">Send the security, privacy or DPDP assessment above.</Empty> : (
          <ul className="flex flex-col divide-y divide-rule">
            {list.data.data.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div><b>{a.template}</b><div className="text-sm text-muted">{a.dueDate ? `Due ${fmtDate(a.dueDate)}` : ""}{a.round > 1 ? ` · round ${a.round}` : ""}{a.submittedBy ? ` · answered by ${a.submittedBy}` : ""}</div></div>
                <div className="flex items-center gap-2">{a.score !== null && <Badge tone={a.score >= 80 ? "good" : a.score >= 50 ? "caution" : "danger"}>Score {a.score}</Badge>}<Badge tone={a.overdue ? "danger" : stTone(a.status)}>{a.overdue ? "Overdue" : ST[a.status] ?? a.status}</Badge><Button variant="secondary" onClick={() => setOpen(a.id)}>Open</Button></div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function Review({ base, id, manage, onBack }: { base: string; id: string; manage: boolean; onBack: () => void }) {
  const qc = useQueryClient(); const { f, ok, bad } = useFlash();
  const q = useQuery({ queryKey: ["vendor-asm-one", base, id], queryFn: () => api.get<Detail>(`${base}/assessments/${id}`) });
  const [cm, setCm] = useState<Record<string, string>>({}); const [note, setNote] = useState("");
  const reload = () => void qc.invalidateQueries({ queryKey: ["vendor-asm-one", base, id] });
  const decide = useMutation({ mutationFn: (decision: string) => api.post(`${base}/assessments/${id}/review`, { decision, comments: cm, note }), onSuccess: () => { ok("Saved."); setCm({}); setNote(""); reload(); }, onError: bad });
  const mk = useMutation({ mutationFn: () => api.post<{ created: number }>(`${base}/assessments/${id}/findings`, {}), onSuccess: (r) => { ok(r.created ? `${r.created} finding${r.created === 1 ? "" : "s"} created. See the Findings tab.` : "No new findings: nothing weak enough, or they already exist."); void qc.invalidateQueries({ queryKey: ["vendor-profile"] }); }, onError: bad });
  if (q.isLoading) return <Loading />;
  const a = q.data; if (!a) return <Notice tone="error">This assessment could not be loaded.</Notice>;
  const verdicts = Object.fromEntries(a.result.gaps.map((g) => [g.id, g.verdict])) as Record<string, "partial" | "bad">;
  const reviewing = manage && a.status === "SUBMITTED";
  return (
    <div className="flex flex-col gap-4">
      <div><button className="text-sm underline" onClick={onBack}>All assessments</button>
        <h2 className="text-lg font-semibold">{a.template}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-2"><Badge tone={stTone(a.status)}>{ST[a.status] ?? a.status}</Badge>{a.score !== null && <Badge tone={a.score >= 80 ? "good" : a.score >= 50 ? "caution" : "danger"}>Score {a.score}</Badge>}<span className="text-sm text-muted">Round {a.round}{a.submittedBy ? ` · answered by ${a.submittedBy}` : ""}</span></div></div>
      <Flash f={f} />
      {a.status === "SENT" && <Notice tone="info">Waiting for the vendor. Answers they save appear here once they send them.</Notice>}
      {a.result.score !== null && (
        <Section title="Result" description="Scored from the answers. Weak answers are outlined below.">
          <ul className="grid gap-2 md:grid-cols-2">{a.result.sections.map((s) => <li key={s.section} className="flex items-center justify-between rounded-md border border-rule px-3 py-2 text-sm"><span>{s.section}</span><b className="tabular-nums">{s.score}</b></li>)}</ul>
          {!!a.result.gaps.length && <div className="text-sm"><b>{a.result.gaps.length} gap{a.result.gaps.length === 1 ? "" : "s"}.</b> {manage && a.status !== "SENT" && a.status !== "CHANGES_REQUESTED" && <Button variant="secondary" disabled={mk.isPending} onClick={() => mk.mutate()}>Create findings from the gaps</Button>}</div>}
        </Section>
      )}
      <AssessmentForm qs={a.questions} answers={a.answers} docs={a.evidence.map((e) => ({ id: e.id, title: e.title, kind: e.kind, validUntil: e.validUntil }))} editable={false}
        results={verdicts} comments={cm} onComment={reviewing ? (k, t) => setCm({ ...cm, [k]: t }) : undefined} />
      {reviewing && (
        <Section title="Your decision" description="Request changes to send it back with your comments. The vendor answers again in the same portal link.">
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Note to the vendor (optional)<textarea className={`${field} min-h-16 font-normal`} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="flex flex-wrap gap-2"><Button disabled={decide.isPending} onClick={() => decide.mutate("APPROVED")}>Approve</Button><Button variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate("CHANGES_REQUESTED")}>Request changes</Button><Button variant="danger" disabled={decide.isPending} onClick={() => { if (window.confirm("Reject this assessment?")) decide.mutate("REJECTED"); }}>Reject</Button></div>
        </Section>
      )}
      <Section title="History">
        <ol className="flex flex-col gap-2 border-l border-rule pl-4">{[...a.history].reverse().map((h, i) => <li key={i} className="text-sm"><div>{h.event.replace("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())}{h.score !== undefined && h.score !== null ? ` (score ${h.score})` : ""} · round {h.round}</div>{h.note && <div className="text-muted">{h.note}</div>}<div className="text-xs text-muted">{fmtDateTime(h.at)}</div></li>)}</ol>
      </Section>
    </div>
  );
}
