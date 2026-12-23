import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, SelectField, TextField } from "../components/ui";
import { api } from "../lib/api";
import { useCan } from "../lib/hooks";
import {
  DATA_CATEGORIES, STAGE_LABEL, STAGE_ORDER, dueText, errorText, fmt, fromLocalInput, severityTone, stageTone, toLocalInput,
  type Severity, type Stage,
} from "./breaches";
import { Loading } from "../components/Loading";
import { BreachResponseTab } from "../components/BreachResponseTab";
import { downloadBlob } from "../lib/assessment";

type Kind = "BOARD_INITIAL" | "BOARD_REPORT" | "PEOPLE" | "CERT_IN" | "GDPR_SA";
const REGULATOR: Kind[] = ["BOARD_INITIAL", "BOARD_REPORT", "CERT_IN", "GDPR_SA"];
type Deadline = { kind: Kind; label: string; dueAt: string; originalDueAt: string; metAt: string | null; waived: boolean; extensionReason: string | null };
type NoticeRow = {
  id: string; kind: Kind; label: string; subject: string; body: string; status: "DRAFT" | "APPROVED" | "SENDING" | "SENT"; version: number;
  updatedByName: string | null; approvedByName: string | null; approvedAt: string | null; sentAt: string | null; reference: string | null; updatedAt: string;
};
type Answers = {
  personalData: boolean; impact: { confidentiality: boolean; integrity: boolean; availability: boolean }; sensitiveData: boolean; childrenData: boolean;
  encrypted: boolean; likelyHarm: "NONE" | "LOW" | "MEDIUM" | "HIGH"; peopleEstimate: number | null; notes: string;
};
type Breach = {
  id: string; reference: string; title: string; description: string; stage: Stage; severity: Severity; beganAt: string | null; awareAt: string;
  containedAt: string | null; closedAt: string | null; systems: string[]; dataCategories: string[]; sensitiveData: boolean; childrenData: boolean;
  peopleEstimate: number | null; certInApplies: boolean; gdprApplies: boolean; reportable: boolean | null; assessment: Partial<Answers> | null;
  assessmentReasons: string; rootCause: string; lessonsLearned: string; mitigation: string; contactDetails: string; ownerName: string | null;
  deadlines: Deadline[]; notices: NoticeRow[]; requiredNotices: { kind: Kind; label: string }[];
  people: { total: number; sent: number; failed: number; pending: number };
  evidence: { id: string; fileName: string; contentType: string; size: number; sha256: string; description: string; createdAt: string; addedBy: string | null }[];
  events: { id: string; action: string; detail: Record<string, unknown>; createdAt: string; actorName: string | null }[];
  nextStages: Stage[];
};
type Person = { id: string; name: string | null; email: string; source: string; status: string; sentAt: string | null; attempts: number; lastError: string | null; contactRemoved: boolean };

const TABS = ["Overview", "Assessment", "Response", "People", "Notices", "Evidence", "Timeline"] as const;
type Tab = (typeof TABS)[number];
const STAGE_ACTION: Partial<Record<Stage, string>> = {
  ASSESSING: "Start assessment", CONTAINING: "Move to containment", NOTIFYING: "Move to notification",
  REMEDIATING: "Move to remediation", CLOSED: "Close breach", NOT_REPORTABLE: "Mark not reportable",
};

function Panel({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-rule bg-surface p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="mt-0.5 max-w-prose text-sm text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}
function Area({ label, value, onChange, rows = 4, disabled, placeholder }: { label: string; value: string; onChange: (v: string) => void; rows?: number; disabled?: boolean; placeholder?: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-semibold">{label}</span>
      <textarea rows={rows} disabled={disabled} placeholder={placeholder} className="rounded-lg border border-rule bg-surface p-3 text-sm disabled:opacity-70"
        value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5" disabled={disabled} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

// ------------------------------------------------------------------------------------ page
export function BreachDetailPage() {
  const { orgId = "", breachId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/breaches/${breachId}`;
  const [tab, setTab] = useState<Tab>("Overview");
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const q = useQuery({ queryKey: ["breach", orgId, breachId], queryFn: () => api.get<Breach>(base), refetchInterval: 30_000 });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["breach", orgId, breachId] });
    await qc.invalidateQueries({ queryKey: ["breach-people", orgId, breachId] });
    await qc.invalidateQueries({ queryKey: ["breaches", orgId] });
    await qc.invalidateQueries({ queryKey: ["breach-summary", orgId] });
  };
  const ok = (text: string) => setFlash({ tone: "success", text });
  const fail = (e: unknown) => setFlash({ tone: "error", text: errorText(e) });

  const transition = useMutation({
    mutationFn: (v: { to: Stage; note?: string }) => api.post(`${base}/transition`, v),
    onSuccess: async (_r, v) => { await refresh(); ok(`Moved to ${STAGE_LABEL[v.to]}.`); },
    onError: fail,
  });

  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <Notice tone="error">{errorText(q.error)}</Notice>;
  const b = q.data;
  const closed = b.stage === "CLOSED";
  const open = b.deadlines.filter((d) => !d.metAt && !d.waived).sort((x, y) => x.dueAt.localeCompare(y.dueAt));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link to={`/o/${orgId}/breaches`} className="text-sm text-muted underline hover:text-ink">Breaches</Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold tabular-nums text-muted">{b.reference}</p>
            <h1 className="text-display">{b.title}</h1>
            <Link to={`/o/${orgId}/breaches/${b.id}/report`} className="text-sm underline">Open the printable breach report</Link>
            <button type="button" className="ml-3 text-sm underline" onClick={() => void api.getBlob(`${base}/report.pdf`).then((x) => downloadBlob(x, `breach-${b.reference}.pdf`)).catch(fail)}>Download as PDF</button>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge tone={stageTone(b.stage)}>{STAGE_LABEL[b.stage]}</Badge>
              <Badge tone={severityTone(b.severity)}>{b.severity.charAt(0) + b.severity.slice(1).toLowerCase()} severity</Badge>
              {b.reportable === true && <Badge tone="caution">Reportable</Badge>}
              {b.reportable === false && <Badge>Not reportable</Badge>}
              <span className="text-sm text-muted">Became aware {fmt(b.awareAt)}</span>
            </div>
          </div>
          {manage && b.nextStages.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {b.nextStages.map((s) => (
                <Button key={s} variant={s === "NOT_REPORTABLE" ? "secondary" : "primary"} disabled={transition.isPending}
                  onClick={() => {
                    const note = s === "NOT_REPORTABLE" || s === "CLOSED" ? window.prompt(s === "CLOSED" ? "Closing note (optional)" : "Why is this not reportable?") : undefined;
                    if (note === null) return;
                    transition.mutate(note ? { to: s, note } : { to: s });
                  }}>
                  {STAGE_ACTION[s] ?? STAGE_LABEL[s]}
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>

      <ol className="flex flex-wrap gap-1 text-xs" aria-label="Stages">
        {STAGE_ORDER.map((s, i) => {
          const at = STAGE_ORDER.indexOf(b.stage === "NOT_REPORTABLE" ? "ASSESSING" : b.stage);
          return (
            <li key={s} aria-current={s === b.stage ? "step" : undefined}
              className={`rounded-full px-3 py-1 font-semibold ${i < at ? "bg-notary/15 text-notary" : i === at ? "bg-notary text-white" : "bg-rule/50 text-muted"}`}>
              {STAGE_LABEL[s]}
            </li>
          );
        })}
      </ol>

      {open.length > 0 && !closed && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {open.map((d) => {
            const due = dueText(d.dueAt);
            return (
              <div key={d.kind} className={`rounded-xl border p-4 ${due.overdue ? "border-danger/40 bg-danger/[0.05]" : "border-rule bg-surface"}`}>
                <p className="text-sm text-muted">{d.label}</p>
                <p className={`mt-1 text-lg font-bold ${due.overdue ? "text-danger" : ""}`}>{due.text}</p>
                <p className="text-xs text-muted">Due {fmt(d.dueAt)}{d.extensionReason ? " (extended)" : ""}</p>
              </div>
            );
          })}
        </div>
      )}

      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}

      <div role="tablist" aria-label="Breach sections" className="flex flex-wrap gap-1 border-b border-rule">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setFlash(null); }}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t ? "border-notary text-notary" : "border-transparent text-muted hover:text-ink"}`}>
            {t}
            {t === "People" && b.people.total ? <span className="ml-1.5 text-xs tabular-nums">{b.people.total}</span> : null}
          </button>
        ))}
      </div>

      {tab === "Overview" && <Overview b={b} base={base} manage={manage && !closed} refresh={refresh} ok={ok} fail={fail} />}
      {tab === "Assessment" && <Assessment b={b} base={base} manage={manage && !closed} refresh={refresh} ok={ok} fail={fail} />}
      {tab === "Response" && <BreachResponseTab base={base} manage={manage && !closed} />}
      {tab === "People" && <People b={b} base={base} orgId={orgId} manage={manage && !closed} refresh={refresh} ok={ok} fail={fail} />}
      {tab === "Notices" && <Notices b={b} base={base} manage={manage && !closed} refresh={refresh} ok={ok} fail={fail} />}
      {tab === "Evidence" && <Evidence b={b} base={base} manage={manage} refresh={refresh} ok={ok} fail={fail} />}
      {tab === "Timeline" && <Timeline b={b} base={base} />}
    </div>
  );
}

type TabProps = { b: Breach; base: string; manage: boolean; refresh: () => Promise<void>; ok: (t: string) => void; fail: (e: unknown) => void };

// ------------------------------------------------------------------------------------ overview
function Overview({ b, base, manage, refresh, ok, fail }: TabProps) {
  const initial = useMemo(() => ({
    title: b.title, description: b.description, beganAt: toLocalInput(b.beganAt), awareAt: toLocalInput(b.awareAt), systems: b.systems.join(", "),
    dataCategories: b.dataCategories, peopleEstimate: b.peopleEstimate?.toString() ?? "", certInApplies: b.certInApplies, gdprApplies: b.gdprApplies,
    contactDetails: b.contactDetails, rootCause: b.rootCause, mitigation: b.mitigation, lessonsLearned: b.lessonsLearned, awareAtReason: "",
  }), [b]);
  const [f, setF] = useState(initial);
  useEffect(() => setF(initial), [initial]);
  const awareChanged = f.awareAt !== initial.awareAt;
  const [ext, setExt] = useState<{ kind: Kind; extendedTo: string; reason: string } | null>(null);

  const save = useMutation({
    mutationFn: () => api.patch<{ changed: string[] }>(base, {
      title: f.title, description: f.description, beganAt: fromLocalInput(f.beganAt), systems: f.systems.split(",").map((s) => s.trim()).filter(Boolean),
      dataCategories: f.dataCategories, peopleEstimate: f.peopleEstimate ? Number(f.peopleEstimate) : null, certInApplies: f.certInApplies, gdprApplies: f.gdprApplies,
      contactDetails: f.contactDetails, rootCause: f.rootCause, mitigation: f.mitigation, lessonsLearned: f.lessonsLearned,
      ...(awareChanged ? { awareAt: fromLocalInput(f.awareAt), awareAtReason: f.awareAtReason } : {}),
    }),
    onSuccess: async (r) => { await refresh(); ok(r.changed.length ? "Saved. Deadlines were recalculated where needed." : "Nothing changed."); },
    onError: fail,
  });
  const extend = useMutation({
    mutationFn: (v: { kind: Kind; extendedTo: string; reason: string }) =>
      api.post(`${base}/deadlines/${v.kind}/extension`, { extendedTo: fromLocalInput(v.extendedTo), reason: v.reason }),
    onSuccess: async () => { setExt(null); await refresh(); ok("Deadline extended. The reason is in the timeline."); },
    onError: fail,
  });
  const toggle = (c: string) => setF((x) => ({ ...x, dataCategories: x.dataCategories.includes(c) ? x.dataCategories.filter((y) => y !== c) : [...x.dataCategories, c] }));

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Panel title="Facts" description="Keep these current; they fill the notices and the Board report.">
        <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <fieldset disabled={!manage} className="contents">
            <TextField className="md:col-span-2" label="Title" required minLength={3} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            <div className="md:col-span-2"><Area label="What happened" value={f.description} onChange={(v) => setF({ ...f, description: v })} disabled={!manage} /></div>
            <TextField label="Became aware at" type="datetime-local" required value={f.awareAt} onChange={(e) => setF({ ...f, awareAt: e.target.value })} />
            <TextField label="Began at" type="datetime-local" value={f.beganAt} onChange={(e) => setF({ ...f, beganAt: e.target.value })} />
            {awareChanged && (
              <div className="md:col-span-2">
                <TextField label="Why is the awareness time changing?" required minLength={10} value={f.awareAtReason}
                  onChange={(e) => setF({ ...f, awareAtReason: e.target.value })} hint="Moving this moves every deadline. The reason is recorded." />
              </div>
            )}
            <TextField label="Systems involved" value={f.systems} onChange={(e) => setF({ ...f, systems: e.target.value })} hint="Separate with commas." />
            <TextField label="People affected (estimate)" type="number" min={0} value={f.peopleEstimate} onChange={(e) => setF({ ...f, peopleEstimate: e.target.value })} />
            <fieldset className="md:col-span-2">
              <legend className="text-sm font-semibold">Personal data involved</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {[...new Set([...DATA_CATEGORIES, ...f.dataCategories])].map((c) => (
                  <label key={c} className={`rounded-full border px-3 py-1 text-sm ${manage ? "cursor-pointer" : ""} ${f.dataCategories.includes(c) ? "border-notary bg-notary/10 text-notary" : "border-rule"}`}>
                    <input type="checkbox" className="sr-only" checked={f.dataCategories.includes(c)} onChange={() => toggle(c)} />
                    {c}
                  </label>
                ))}
              </div>
            </fieldset>
            <Check checked={f.certInApplies} disabled={!manage} onChange={(v) => setF({ ...f, certInApplies: v })}>Report to CERT-In (6 hours)</Check>
            <Check checked={f.gdprApplies} disabled={!manage} onChange={(v) => setF({ ...f, gdprApplies: v })}>People in the EU are affected (GDPR)</Check>
            <div className="md:col-span-2">
              <TextField label="Contact for affected people" placeholder="privacy@yourcompany.com, +91 …" value={f.contactDetails}
                onChange={(e) => setF({ ...f, contactDetails: e.target.value })} hint="Shown in every notice. Defaults to your grievance officer if empty." />
            </div>
            <div className="md:col-span-2"><Area label="Mitigation: what you did and what people should do" value={f.mitigation} onChange={(v) => setF({ ...f, mitigation: v })} disabled={!manage} /></div>
            <Area label="Root cause" value={f.rootCause} onChange={(v) => setF({ ...f, rootCause: v })} disabled={!manage} />
            <Area label="Lessons learned" value={f.lessonsLearned} onChange={(v) => setF({ ...f, lessonsLearned: v })} disabled={!manage} />
          </fieldset>
          {manage && <div className="md:col-span-2"><Button disabled={save.isPending}>{save.isPending ? "Saving…" : "Save changes"}</Button></div>}
        </form>
      </Panel>

      <div className="flex flex-col gap-6">
        <Panel title="Deadlines" description="Counted from when you became aware.">
          <ul className="flex flex-col divide-y divide-rule text-sm">
            {b.deadlines.map((d) => {
              const due = dueText(d.dueAt);
              return (
                <li key={d.kind} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold">{d.label}</span>
                    {d.metAt ? <Badge tone="good">Done</Badge> : d.waived ? <Badge>Not needed</Badge> : <Badge tone={due.overdue ? "danger" : "caution"}>{due.text}</Badge>}
                  </div>
                  <p className="text-xs text-muted">
                    {d.metAt ? `Met ${fmt(d.metAt)}` : `Due ${fmt(d.dueAt)}`}
                    {d.extensionReason ? `, extended from ${fmt(d.originalDueAt)}: ${d.extensionReason}` : ""}
                  </p>
                  {manage && !d.metAt && !d.waived && (
                    ext?.kind === d.kind ? (
                      <form className="mt-2 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); extend.mutate(ext); }}>
                        <TextField label="New due date" type="datetime-local" required value={ext.extendedTo} onChange={(e) => setExt({ ...ext, extendedTo: e.target.value })} />
                        <TextField label="Reason (for example, the Board allowed more time)" required minLength={10} value={ext.reason} onChange={(e) => setExt({ ...ext, reason: e.target.value })} />
                        <div className="flex gap-2">
                          <Button disabled={extend.isPending}>Extend</Button>
                          <Button type="button" variant="quiet" onClick={() => setExt(null)}>Cancel</Button>
                        </div>
                      </form>
                    ) : (
                      <button className="mt-1 text-xs font-semibold text-notary underline" onClick={() => setExt({ kind: d.kind, extendedTo: toLocalInput(d.dueAt), reason: "" })}>
                        Record an extension
                      </button>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel title="Summary">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Owner</dt><dd>{b.ownerName ?? "–"}</dd>
            <dt className="text-muted">Contained</dt><dd>{fmt(b.containedAt)}</dd>
            <dt className="text-muted">Closed</dt><dd>{fmt(b.closedAt)}</dd>
            <dt className="text-muted">People listed</dt><dd className="tabular-nums">{b.people.total} ({b.people.sent} told)</dd>
            <dt className="text-muted">Evidence files</dt><dd className="tabular-nums">{b.evidence.length}</dd>
          </dl>
        </Panel>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------ assessment
function Assessment({ b, base, manage, refresh, ok, fail }: TabProps) {
  const a = b.assessment ?? {};
  const [f, setF] = useState<Answers>({
    personalData: a.personalData ?? true,
    impact: a.impact ?? { confidentiality: true, integrity: false, availability: false },
    sensitiveData: a.sensitiveData ?? b.sensitiveData, childrenData: a.childrenData ?? b.childrenData, encrypted: a.encrypted ?? false,
    likelyHarm: a.likelyHarm ?? "MEDIUM", peopleEstimate: a.peopleEstimate ?? b.peopleEstimate, notes: a.notes ?? "",
  });
  const save = useMutation({
    mutationFn: () => api.post(`${base}/assessment`, f),
    onSuccess: async () => { await refresh(); ok("Assessment saved."); },
    onError: fail,
  });
  const reasons = b.assessmentReasons ? b.assessmentReasons.split("\n").filter(Boolean) : [];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Panel title="Assessment" description="Answer what you know now; you can reassess as facts change. Severity and what must be reported follow from the answers.">
        <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <fieldset disabled={!manage} className="flex flex-col gap-5">
            <Check checked={f.personalData} onChange={(v) => setF({ ...f, personalData: v })}>Personal data was involved</Check>
            <fieldset>
              <legend className="text-sm font-semibold">What happened to the data</legend>
              <div className="mt-2 flex flex-col gap-2">
                <Check checked={f.impact.confidentiality} onChange={(v) => setF({ ...f, impact: { ...f.impact, confidentiality: v } })}>Seen, copied or disclosed by someone who should not have it</Check>
                <Check checked={f.impact.integrity} onChange={(v) => setF({ ...f, impact: { ...f.impact, integrity: v } })}>Changed or corrupted</Check>
                <Check checked={f.impact.availability} onChange={(v) => setF({ ...f, impact: { ...f.impact, availability: v } })}>Lost, deleted or unavailable</Check>
              </div>
            </fieldset>
            <div className="flex flex-col gap-2">
              <Check checked={f.sensitiveData} onChange={(v) => setF({ ...f, sensitiveData: v })}>Sensitive data: financial, health, government ID or passwords</Check>
              <Check checked={f.childrenData} onChange={(v) => setF({ ...f, childrenData: v })}>Children's data</Check>
              <Check checked={f.encrypted} onChange={(v) => setF({ ...f, encrypted: v })}>The data was strongly encrypted and the key was not exposed</Check>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField label="Likely harm to people" value={f.likelyHarm} onChange={(e) => setF({ ...f, likelyHarm: e.target.value as Answers["likelyHarm"] })}>
                <option value="NONE">None expected</option>
                <option value="LOW">Low: inconvenience</option>
                <option value="MEDIUM">Medium: spam, phishing, distress</option>
                <option value="HIGH">High: fraud, identity theft, discrimination, danger</option>
              </SelectField>
              <TextField label="People affected (estimate)" type="number" min={0} value={f.peopleEstimate ?? ""}
                onChange={(e) => setF({ ...f, peopleEstimate: e.target.value ? Number(e.target.value) : null })} />
            </div>
            <Area label="Notes" rows={3} value={f.notes} onChange={(v) => setF({ ...f, notes: v })} disabled={!manage} placeholder="What you checked and how you decided." />
          </fieldset>
          {manage && <div><Button disabled={save.isPending}>{save.isPending ? "Saving…" : "Save assessment"}</Button></div>}
        </form>
      </Panel>
      <Panel title="Result">
        {b.reportable === null ? (
          <p className="text-sm text-muted">Not assessed yet.</p>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge tone={b.reportable ? "caution" : "neutral"}>{b.reportable ? "Reportable" : "Not reportable"}</Badge>
              <Badge tone={severityTone(b.severity)}>{b.severity.charAt(0) + b.severity.slice(1).toLowerCase()} severity</Badge>
            </div>
            <ul className="flex list-disc flex-col gap-1.5 pl-5">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            {b.requiredNotices.length > 0 && (
              <div>
                <p className="font-semibold">Notices required</p>
                <ul className="mt-1 list-disc pl-5">{b.requiredNotices.map((n) => <li key={n.kind}>{n.label}</li>)}</ul>
              </div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------------------------ people
/** Reads "email" or "name,email" or "email,name" per line; a header line is skipped. */
function parsePeople(text: string) {
  const out: { name?: string; email: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    const email = cells.find((c) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c));
    if (!email) continue;
    const name = cells.find((c) => c && c !== email);
    out.push(name ? { name, email } : { email });
  }
  return out;
}

function People({ b, base, orgId, manage, refresh, ok, fail }: TabProps & { orgId: string }) {
  const people = useQuery({ queryKey: ["breach-people", orgId, b.id], queryFn: () => api.get<{ data: Person[] }>(`${base}/people`).then((r) => r.data) });
  const [text, setText] = useState("");
  const [since, setSince] = useState(toLocalInput(b.beganAt ?? new Date(new Date(b.awareAt).getTime() - 30 * 86_400_000).toISOString()));
  const add = useMutation({
    mutationFn: (v: { people: { name?: string; email: string }[]; source: "UPLOAD" | "MANUAL" }) => api.post<{ added: number; skipped: number }>(`${base}/people`, v),
    onSuccess: async (r) => { setText(""); await refresh(); ok(`Added ${r.added}${r.skipped ? `, skipped ${r.skipped} already listed or invalid` : ""}.`); },
    onError: fail,
  });
  const importReq = useMutation({
    mutationFn: () => api.post<{ added: number; skipped: number; found: number }>(`${base}/people/import-requests`, { since: fromLocalInput(since) }),
    onSuccess: async (r) => { await refresh(); ok(`Found ${r.found} people in privacy requests; added ${r.added}.`); },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`${base}/people/${id}`),
    onSuccess: async () => { await refresh(); ok("Removed."); },
    onError: fail,
  });

  return (
    <div className="flex flex-col gap-6">
      {manage && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel title="Add people" description="One per line: an email, or a name and email separated by a comma. Or upload a CSV.">
            <form className="flex flex-col gap-3" onSubmit={(e) => {
              e.preventDefault();
              const list = parsePeople(text);
              if (!list.length) return fail(new Error("No email addresses found."));
              add.mutate({ people: list, source: "MANUAL" });
            }}>
              <Area label="People" rows={5} value={text} onChange={setText} placeholder={"Asha Rao, asha@example.com\nravi@example.com"} />
              <div className="flex flex-wrap items-center gap-3">
                <Button disabled={add.isPending}>Add people</Button>
                <label className="cursor-pointer text-sm font-semibold text-notary underline">
                  Upload CSV
                  <input type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    const list = parsePeople(await file.text());
                    if (!list.length) return fail(new Error("That file has no email addresses."));
                    add.mutate({ people: list, source: "UPLOAD" });
                  }} />
                </label>
              </div>
            </form>
          </Panel>
          <Panel title="Find people from privacy requests" description="Adds everyone who made a privacy request since the date below, which is a quick way to reach known customers. Consent records are anonymous, so they can't be used for this.">
            <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); importReq.mutate(); }}>
              <TextField label="Since" type="datetime-local" required value={since} onChange={(e) => setSince(e.target.value)} />
              <div><Button variant="secondary" disabled={importReq.isPending}>{importReq.isPending ? "Searching…" : "Find and add"}</Button></div>
            </form>
          </Panel>
        </div>
      )}

      <Panel title="Affected people" description={`${b.people.total} listed, ${b.people.sent} told, ${b.people.pending} waiting, ${b.people.failed} failed. Contact details are encrypted and deleted 90 days after the breach is closed.`}>
        {people.isLoading ? <Loading /> : !people.data?.length ? (
          <Empty title="No one listed yet">Add the people whose data was affected so they can be told.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Affected people</caption>
              <thead className="border-b border-rule text-muted">
                <tr>{["Name", "Email", "Source", "Notice", ""].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {people.data.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2">{p.contactRemoved ? <span className="text-muted">{p.status === "SKIPPED" ? "Removed" : "Deleted"}</span> : p.name || "–"}</td>
                    <td className="px-3 py-2">{p.contactRemoved ? "–" : p.email}</td>
                    <td className="px-3 py-2 text-muted">{p.source === "PRIVACY_REQUESTS" ? "Privacy request" : p.source === "UPLOAD" ? "CSV" : "Manual"}</td>
                    <td className="px-3 py-2">
                      <Badge tone={p.status === "SENT" ? "notary" : p.status === "FAILED" ? "danger" : "neutral"}>
                        {p.status === "SENT" ? "Sent" : p.status === "FAILED" ? "Failed" : p.status === "SKIPPED" ? "Won't be sent" : "Not sent"}
                      </Badge>
                      {p.lastError && <span className="ml-2 text-xs text-danger">{p.lastError}</span>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {manage && (p.status === "PENDING" || p.status === "FAILED") && (
                        <Button variant="quiet" disabled={remove.isPending} onClick={() => remove.mutate(p.id)}>Remove</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------------------------ notices
function Notices({ b, base, manage, refresh, ok, fail }: TabProps) {
  const [editing, setEditing] = useState<{ id: string; subject: string; body: string } | null>(null);
  const [sending, setSending] = useState<{ id: string; reference: string; sentAt: string } | null>(null);
  const generate = useMutation({
    mutationFn: (kind: Kind) => api.post(`${base}/notices`, { kind }),
    onSuccess: async () => { await refresh(); ok("Draft created from the breach facts. Review it before approval."); },
    onError: fail,
  });
  const edit = useMutation({
    mutationFn: (v: { id: string; subject: string; body: string }) => api.patch(`${base}/notices/${v.id}`, { subject: v.subject, body: v.body }),
    onSuccess: async () => { setEditing(null); await refresh(); ok("Draft saved. It needs approval again."); },
    onError: fail,
  });
  const approve = useMutation({
    mutationFn: (id: string) => api.post<{ soleManager: boolean }>(`${base}/notices/${id}/approve`),
    onSuccess: async (r) => { await refresh(); ok(r.soleManager ? "Approved. You're the only manager, so you approved your own draft; this is recorded." : "Approved."); },
    onError: fail,
  });
  const send = useMutation({
    mutationFn: (v: { id: string; reference?: string | undefined; sentAt?: string | undefined }) =>
      api.post<{ status: string; sent?: number; failed?: number; remaining?: number }>(`${base}/notices/${v.id}/send`,
        { ...(v.reference ? { reference: v.reference } : {}), ...(v.sentAt ? { sentAt: v.sentAt } : {}) }),
    onSuccess: async (r) => {
      setSending(null);
      await refresh();
      ok(r.sent !== undefined ? `Sending: ${r.sent} sent, ${r.failed ?? 0} failed, ${r.remaining ?? 0} queued. The rest go out automatically.` : "Recorded as sent. The deadline is marked met.");
    },
    onError: fail,
  });
  const byKind = new Map(b.notices.map((n) => [n.kind, n]));
  const missing = b.requiredNotices.filter((r) => !byKind.has(r.kind));

  return (
    <div className="flex flex-col gap-6">
      <Notice tone="info">
        ANTIMORA drafts each notice from the breach facts. Someone other than the author approves it. Notices to people are emailed from here. Reports to the
        Board, CERT-In or an EU authority are filed through their own portals; paste the acknowledgement number here to close that deadline.
      </Notice>
      {b.reportable === null && <Notice tone="warning">Complete the assessment first; it decides which notices are required.</Notice>}
      {manage && missing.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {missing.map((m) => (
            <Button key={m.kind} variant="secondary" disabled={generate.isPending} onClick={() => generate.mutate(m.kind)}>Draft: {m.label}</Button>
          ))}
        </div>
      )}
      {!b.notices.length && !missing.length && <Empty title="No notices yet">Required notices appear here once the assessment is saved.</Empty>}
      {b.notices.map((n) => {
        const regulator = REGULATOR.includes(n.kind);
        return (
          <Panel key={n.id} title={n.label}
            description={<>Version {n.version}{n.updatedByName ? `, last edited by ${n.updatedByName}` : ""}{n.approvedByName ? `, approved by ${n.approvedByName}` : ""}{n.sentAt ? `, sent ${fmt(n.sentAt)}` : ""}{n.reference ? `, reference ${n.reference}` : ""}</>}
            actions={<Badge tone={n.status === "SENT" ? "notary" : n.status === "APPROVED" ? "caution" : "neutral"}>{n.status === "SENDING" ? "Sending" : n.status.charAt(0) + n.status.slice(1).toLowerCase()}</Badge>}>
            {editing?.id === n.id ? (
              <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); edit.mutate(editing); }}>
                <TextField label="Subject" required minLength={3} value={editing.subject} onChange={(e) => setEditing({ ...editing, subject: e.target.value })} />
                <Area label="Body" rows={16} value={editing.body} onChange={(v) => setEditing({ ...editing, body: v })} />
                <div className="flex gap-2">
                  <Button disabled={edit.isPending}>Save draft</Button>
                  <Button type="button" variant="quiet" onClick={() => setEditing(null)}>Cancel</Button>
                </div>
              </form>
            ) : (
              <>
                <p className="text-sm font-semibold">{n.subject}</p>
                <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-rule bg-paper p-4 font-sans text-sm">{n.body}</pre>
              </>
            )}
            {manage && !editing && (
              <div className="mt-4 flex flex-wrap gap-2">
                {(n.status === "DRAFT" || n.status === "APPROVED") && (
                  <Button variant="secondary" onClick={() => setEditing({ id: n.id, subject: n.subject, body: n.body })}>Edit</Button>
                )}
                {n.status === "DRAFT" && <Button disabled={approve.isPending} onClick={() => approve.mutate(n.id)}>Approve</Button>}
                {n.status === "APPROVED" && !regulator && (
                  <Button disabled={send.isPending || !b.people.total} onClick={() => {
                    if (window.confirm(`Email this notice to ${b.people.pending + b.people.failed} people? This can't be undone.`)) send.mutate({ id: n.id });
                  }}>
                    Send to {b.people.pending + b.people.failed} people
                  </Button>
                )}
                {n.status === "APPROVED" && regulator && sending?.id !== n.id && (
                  <Button onClick={() => setSending({ id: n.id, reference: "", sentAt: toLocalInput(new Date().toISOString()) })}>Record as filed</Button>
                )}
                {n.status === "SENDING" && <p className="text-sm text-muted">Emails are going out in batches of 200. This page updates by itself.</p>}
              </div>
            )}
            {sending?.id === n.id && (
              <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); send.mutate({ id: n.id, reference: sending.reference, sentAt: fromLocalInput(sending.sentAt) ?? undefined }); }}>
                <TextField label="Acknowledgement or reference number" required value={sending.reference} onChange={(e) => setSending({ ...sending, reference: e.target.value })} />
                <TextField label="Filed at" type="datetime-local" required value={sending.sentAt} onChange={(e) => setSending({ ...sending, sentAt: e.target.value })} />
                <div className="flex gap-2 sm:col-span-2">
                  <Button disabled={send.isPending}>Record filing</Button>
                  <Button type="button" variant="quiet" onClick={() => setSending(null)}>Cancel</Button>
                </div>
              </form>
            )}
          </Panel>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------------------------ evidence
function Evidence({ b, base, manage, refresh, ok, fail }: TabProps) {
  const [file, setFile] = useState<File | null>(null);
  const [description, setDescription] = useState("");
  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append("file", file!);
      fd.append("description", description);
      return api.request<{ sha256: string }>("POST", `${base}/evidence`, fd);
    },
    onSuccess: async (r) => { setFile(null); setDescription(""); await refresh(); ok(`Stored. Fingerprint ${r.sha256.slice(0, 12)}…`); },
    onError: fail,
  });
  const download = async (id: string, name: string) => {
    try {
      const blob = await api.getBlob(`${base}/evidence/${id}/download`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { fail(e); }
  };
  const kb = (n: number) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  return (
    <div className="flex flex-col gap-6">
      {manage && (
        <Panel title="Add evidence" description="Logs, screenshots, emails, filing receipts. Up to 10 MB each. Each file's SHA-256 fingerprint is recorded so it can be shown to be unchanged.">
          <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); if (file) upload.mutate(); }}>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold">File</span>
              <input type="file" required className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
            <TextField label="Description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Firewall log 14:00–16:00" />
            <Button disabled={!file || upload.isPending}>{upload.isPending ? "Uploading…" : "Upload"}</Button>
          </form>
        </Panel>
      )}
      <Panel title="Evidence">
        {!b.evidence.length ? <Empty title="No evidence yet">Attach the material that shows what happened and what you did.</Empty> : (
          <ul className="divide-y divide-rule text-sm">
            {b.evidence.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="font-semibold">{e.fileName}</p>
                  <p className="text-xs text-muted">
                    {kb(e.size)}, added {fmt(e.createdAt)}{e.addedBy ? ` by ${e.addedBy}` : ""}{e.description ? `. ${e.description}` : ""}
                  </p>
                  <p className="break-all text-xs text-muted">SHA-256 {e.sha256}</p>
                </div>
                <Button variant="secondary" onClick={() => download(e.id, e.fileName)}>Download</Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------------------------ timeline

const KIND_LABEL: Record<string, string> = {
  BOARD_INITIAL: "first notice to the Board", BOARD_REPORT: "detailed report to the Board", PEOPLE: "notice to affected people",
  CERT_IN: "CERT-In report", GDPR_SA: "EU authority notice",
};
/** One plain sentence per timeline event. */
function describeEvent(action: string, d: Record<string, unknown>): string {
  const k = KIND_LABEL[String(d.kind ?? "")] ?? String(d.kind ?? "");
  const stage = (v: unknown) => STAGE_LABEL[v as Stage] ?? String(v);
  switch (action) {
    case "created": return `Breach recorded as ${d.reference ?? ""}`;
    case "updated": return `Facts updated (${(d.fields as string[] | undefined)?.join(", ") ?? "details"})${d.awareAtFrom ? `; awareness time moved${d.reason ? `: ${d.reason}` : ""}` : ""}`;
    case "assessed": return `Assessed: ${d.reportable ? "reportable" : "not reportable"}, ${String(d.severity ?? "").toLowerCase()} severity`;
    case "stage_changed": return `Moved from ${stage(d.from)} to ${stage(d.to)}${d.note ? `: ${d.note}` : ""}`;
    case "deadline_extended": return `Deadline for the ${k} extended${d.reason ? `: ${d.reason}` : ""}`;
    case "people_added": return `${d.added} people added${d.skipped ? `, ${d.skipped} skipped` : ""}`;
    case "person_removed": return "A person was removed from the list";
    case "notice_drafted": return `Drafted the ${k}`;
    case "notice_edited": return "Notice draft edited";
    case "notice_approved": return `Approved the ${k}${d.soleManager ? " (sole manager approved own draft)" : ""}`;
    case "notice_sending": return `Started emailing the ${k} to ${d.people} people`;
    case "people_notified": return `Emailed a batch: ${d.sent ?? 0} sent, ${d.failed ?? 0} failed`;
    case "notice_sent": return `${k.charAt(0).toUpperCase() + k.slice(1)} sent${d.reference ? `, reference ${d.reference}` : ""}`;
    case "deadline_reminder": return `Reminder emailed about the ${k}`;
    case "contacts_removed": return `Contact details of ${d.people} people deleted (retention period over)`;
    case "evidence_added": return `Evidence added: ${d.fileName}`;
    case "evidence_downloaded": return "Evidence file downloaded";
    default: return action.replace(/_/g, " ");
  }
}
function Timeline({ b, base }: { b: Breach; base: string }) {
  const [err, setErr] = useState("");
  const exportCsv = async () => {
    try {
      const blob = await api.getBlob(`${base}/export.csv`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `${b.reference}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setErr(errorText(e)); }
  };
  return (
    <Panel title="Timeline" description="Every change to this breach, in order. Entries can't be edited or deleted."
      actions={<Button variant="secondary" onClick={exportCsv}>Export CSV</Button>}>
      {err && <div className="mb-3"><Notice tone="error">{err}</Notice></div>}
      <ol className="relative flex flex-col gap-4 border-l border-rule pl-5">
        {[...b.events].reverse().map((e) => (
          <li key={e.id} className="relative">
            <span aria-hidden="true" className="absolute -left-[1.6rem] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-notary" />
            <p className="text-sm">{describeEvent(e.action, e.detail ?? {})}</p>
            <p className="text-xs text-muted">{fmt(e.createdAt)}{e.actorName ? `, ${e.actorName}` : ", automatic"}</p>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
