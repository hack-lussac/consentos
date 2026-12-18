import { useEffect, useId, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, Table, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { fmtDate, fmtDateTime } from "../lib/format";
import { Loading } from "../components/Loading";

type Kind = "POLICY" | "TRAINING";
type Question = { q: string; options: string[]; correct: number; why?: string };
type Mine = {
  id: string; itemId: string; kind: Kind; title: string; summary: string; body: string; linkUrl: string; version: number; questions: { q: string; options: string[] }[]; passMark: number;
  dueAt: string; completedAt: string | null; score: number | null; overdue: boolean;
};
type Item = {
  id: string; kind: Kind; title: string; summary: string; body: string; linkUrl: string; quiz: Question[]; passMark: number; recurrenceMonths: number | null; dueDays: number; version: number;
  status: "ACTIVE" | "ARCHIVED"; assigned: number; done: number; overdue: number;
};
type Person = { userId: string; name: string; email: string; dueAt: string | null; completedAt: string | null; score: number | null; status: "DONE" | "OVERDUE" | "WAITING" };

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const KIND: Record<Kind, string> = { POLICY: "Policy", TRAINING: "Training" };
const TABS = ["mine", "manage"] as const;

/** Plain text with a little structure: "# Heading" lines, "- bullet" lines, and blank lines between paragraphs. */
function Reader({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}|\n(?=# )/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="flex max-w-prose flex-col gap-3 text-[15px] leading-relaxed">
      {blocks.map((b, i): ReactNode => {
        if (b.startsWith("# ")) { const [h, ...rest] = b.split("\n"); return <div key={i}><h3 className="text-base font-semibold">{h!.slice(2)}</h3>{rest.length > 0 && <Reader text={rest.join("\n")} />}</div>; }
        const lines = b.split("\n");
        if (lines.every((l) => l.startsWith("- "))) return <ul key={i} className="list-disc pl-5">{lines.map((l, k) => <li key={k}>{l.slice(2)}</li>)}</ul>;
        return <p key={i}>{b}</p>;
      })}
    </div>
  );
}

export function TrainingPage() {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const seeAll = can("compliance:read"), manage = can("compliance:manage");
  const [tab, setTab] = useState<(typeof TABS)[number]>(() => (window.location.hash === "#manage" && seeAll ? "manage" : "mine"));
  useEffect(() => { window.history.replaceState(null, "", tab === "mine" ? window.location.pathname : `#${tab}`); }, [tab]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Training and policies">
        Policies and short trainings for your team. Everyone reads them, answers a few questions where there is a quiz, and signs. The record is kept as evidence for an auditor.
      </PageHeader>
      {seeAll && (
        <div role="tablist" aria-label="Training and policies" className="flex gap-1 border-b border-rule">
          {TABS.map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === t ? "border-notary text-ink" : "border-transparent text-muted hover:text-ink"}`}>
              {t === "mine" ? "My to-do" : "Policies and training"}
            </button>
          ))}
        </div>
      )}
      {tab === "mine" || !seeAll ? <MineTab orgId={orgId} /> : <ManageTab orgId={orgId} manage={manage} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ my to-do
function MineTab({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["training-mine", orgId], queryFn: () => api.get<{ data: Mine[]; open: number; overdue: number }>(`/organizations/${orgId}/training/mine`) });
  if (q.isError) return <Notice tone="error">{errorText(q.error)}</Notice>;
  if (!q.data) return <p className="text-sm text-muted">Loading…</p>;
  const open = q.data.data.filter((m) => !m.completedAt), done = q.data.data.filter((m) => m.completedAt);
  const current = open.find((m) => m.id === openId);
  if (current) return <Signoff orgId={orgId} item={current} onBack={() => setOpenId(null)} onDone={async () => { setOpenId(null); await Promise.all(["training-mine", "training-items"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] }))); }} />;
  return (
    <div className="flex flex-col gap-6">
      {!open.length ? <Notice tone="success">You are all caught up. Nothing is waiting for you.</Notice>
        : <Notice tone={q.data.overdue ? "warning" : "info"}>{open.length} {open.length === 1 ? "item is" : "items are"} waiting for you{q.data.overdue ? `, ${q.data.overdue} overdue` : ""}.</Notice>}
      {open.length > 0 && (
        <ul className="flex flex-col gap-3">
          {open.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-surface p-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2"><span className="font-semibold">{m.title}</span><Badge>{KIND[m.kind]}</Badge>{m.overdue && <Badge tone="danger">Overdue</Badge>}</div>
                {m.summary && <p className="mt-1 max-w-prose text-sm text-muted">{m.summary}</p>}
                <p className="mt-1 text-xs text-muted">{m.questions.length ? `${m.questions.length} question${m.questions.length === 1 ? "" : "s"} · ` : ""}Due {fmtDate(m.dueAt)}</p>
              </div>
              <Button onClick={() => setOpenId(m.id)}>{m.kind === "POLICY" ? "Read and sign" : "Start"}</Button>
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <Section title="Signed">
          <Table head={["What", "Signed on", "Score"]} caption="What you have signed">
            {done.map((m) => <tr key={m.id}><td>{m.title} <span className="text-xs text-muted">version {m.version}</span></td><td>{fmtDateTime(m.completedAt!)}</td><td>{m.score === null ? "No quiz" : `${m.score}%`}</td></tr>)}
          </Table>
        </Section>
      )}
    </div>
  );
}

function Signoff({ orgId, item, onBack, onDone }: { orgId: string; item: Mine; onBack: () => void; onDone: () => void }) {
  const [answers, setAnswers] = useState<(number | null)[]>(() => item.questions.map(() => null));
  const [confirm, setConfirm] = useState(false);
  const [res, setRes] = useState<{ passed: boolean; score: number | null; results: { correct: boolean; why: string }[] } | null>(null);
  const [err, setErr] = useState("");
  const go = useMutation({
    mutationFn: () => api.post<{ passed: boolean; score: number | null; results: { correct: boolean; why: string }[] }>(`/organizations/${orgId}/training/mine/${item.id}/complete`, { confirm, answers: item.questions.length ? answers : undefined }),
    onSuccess: (r) => { setErr(""); if (r.passed) onDone(); else { setRes(r); setAnswers(item.questions.map(() => null)); window.scrollTo({ top: 0 }); } },
    onError: (e) => setErr(errorText(e)),
  });
  const ready = confirm && answers.every((a) => a !== null);
  const gid = useId();
  return (
    <div className="flex flex-col gap-5">
      <div><Button variant="quiet" onClick={onBack}>Back to my list</Button></div>
      <div><h2 className="text-xl font-semibold">{item.title}</h2><p className="text-sm text-muted">{KIND[item.kind]} · version {item.version} · due {fmtDate(item.dueAt)}</p></div>
      {res && !res.passed && (
        <Notice tone="warning">You scored {res.score}%. You need {item.passMark}% to pass. Read it again and have another go. The answers you got wrong are marked below.
          <ul className="mt-2 list-disc pl-5">{res.results.map((r, i) => !r.correct && <li key={i}>Question {i + 1}{r.why ? `: ${r.why}` : ""}</li>)}</ul></Notice>
      )}
      {item.body ? <Reader text={item.body} /> : null}
      {item.linkUrl && <p><a className="font-semibold underline" href={item.linkUrl} target="_blank" rel="noopener noreferrer">Open the full document</a></p>}
      {item.questions.length > 0 && (
        <Section title="Check what you learned" description={`Answer every question. You need ${item.passMark}% to pass, and you can try again.`}>
          {item.questions.map((qn, qi) => (
            <fieldset key={qi} className="flex flex-col gap-2">
              <legend className="font-semibold">{qi + 1}. {qn.q}</legend>
              {qn.options.map((o, oi) => (
                <label key={oi} className="flex items-start gap-2 text-sm">
                  <input type="radio" name={`${gid}-${qi}`} className="mt-1" checked={answers[qi] === oi} onChange={() => setAnswers((a) => a.map((x, k) => (k === qi ? oi : x)))} />{o}
                </label>
              ))}
            </fieldset>
          ))}
        </Section>
      )}
      <label className="flex max-w-prose items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />I have read and understood this, and I will follow it.</label>
      {err && <Notice tone="error">{err}</Notice>}
      <div><Button disabled={!ready || go.isPending} onClick={() => go.mutate()}>{item.kind === "POLICY" ? "Sign" : "Submit and sign"}</Button></div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ manage
function ManageTab({ orgId, manage }: { orgId: string; manage: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [peopleOf, setPeopleOf] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const q = useQuery({ queryKey: ["training-items", orgId], queryFn: () => api.get<{ data: Item[]; summary: { items: number; assigned: number; done: number; overdue: number; percent: number | null } }>(`/organizations/${orgId}/training/items`) });
  const refresh = () => Promise.all(["training-items", "training-mine", "training-people"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] })));
  const starter = useMutation({ mutationFn: () => api.post<{ added: number }>(`/organizations/${orgId}/training/starter`), onSuccess: async (r) => { setFlash({ tone: "success", text: `${r.added} added. Read and adjust them for your business, then your team can sign.` }); await refresh(); }, onError: (e) => setFlash({ tone: "error", text: errorText(e) }) });
  const remind = useMutation({ mutationFn: (id: string) => api.post<{ people: number; emails: number }>(`/organizations/${orgId}/training/items/${id}/remind`), onSuccess: (r) => setFlash({ tone: "success", text: r.people ? `Reminder sent to ${r.emails} ${r.emails === 1 ? "person" : "people"}.` : "Everyone has signed." }), onError: (e) => setFlash({ tone: "error", text: errorText(e) }) });
  const patch = useMutation({ mutationFn: (v: { id: string; status: "ACTIVE" | "ARCHIVED" }) => api.patch(`/organizations/${orgId}/training/items/${v.id}`, { status: v.status }), onSuccess: refresh, onError: (e) => setFlash({ tone: "error", text: errorText(e) }) });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/organizations/${orgId}/training/items/${id}`), onSuccess: refresh, onError: (e) => setFlash({ tone: "error", text: errorText(e) }) });
  const csv = async () => {
    try {
      const blob = await api.getBlob(`/organizations/${orgId}/training/log.csv`);
      const url = URL.createObjectURL(blob); const el = document.createElement("a"); el.href = url; el.download = "sign-off-log.csv"; el.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setFlash({ tone: "error", text: errorText(e) }); }
  };
  if (q.isError) return <Notice tone="error">{errorText(q.error)}</Notice>;
  if (!q.data) return <p className="text-sm text-muted">Loading…</p>;
  const s = q.data.summary;
  return (
    <div className="flex flex-col gap-5">
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {s.assigned > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[["Signed", s.percent === null ? "–" : `${s.percent}%`, false], ["Signatures given", `${s.done} of ${s.assigned}`, false], ["Overdue", String(s.overdue), s.overdue > 0], ["Active items", String(s.items), false]].map(([l, n, w]) => (
            <div key={String(l)} className="rounded-xl border border-rule bg-surface p-4"><div className={`text-2xl font-semibold ${w ? "text-danger" : ""}`}>{String(n)}</div><div className="text-sm text-muted">{String(l)}</div></div>
          ))}
        </div>
      )}
      {editing && manage && <ItemForm key={editing === "new" ? "new" : editing.id} orgId={orgId} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await refresh(); }} />}
      <div className="flex flex-wrap items-center gap-3">
        {manage && editing === null && <Button onClick={() => setEditing("new")}>New policy or training</Button>}
        {manage && <Button variant="secondary" disabled={starter.isPending} onClick={() => starter.mutate()}>Add starter set</Button>}
        <Button variant="secondary" onClick={() => void csv()}>Download sign-off log (CSV)</Button>
      </div>
      {!q.data.data.length && <Empty title="Nothing here yet">The starter set has a privacy basics training with a quiz, a data handling policy and a breach response policy, written for the DPDP Act. Add it, adjust it to your business, and everyone on your team gets it as a to-do.</Empty>}
      {q.data.data.length > 0 && (
        <Table head={["What", "Signed", "Repeats", ""]} caption="Policies and training">
          {q.data.data.map((i) => (
            <tr key={i.id} className={i.status === "ARCHIVED" ? "opacity-60" : ""}>
              <td><div className="font-semibold">{i.title}</div><div className="text-xs text-muted">{KIND[i.kind]} · version {i.version}{i.quiz.length ? ` · ${i.quiz.length} question${i.quiz.length === 1 ? "" : "s"}` : ""}{i.status === "ARCHIVED" ? " · archived" : ""}</div></td>
              <td className="min-w-[10rem]">
                <div className="text-sm">{i.done} of {i.assigned}{i.overdue > 0 && <span className="text-danger"> · {i.overdue} overdue</span>}</div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-rule/70"><div className="h-full bg-notary" style={{ width: `${i.assigned ? Math.round((i.done / i.assigned) * 100) : 0}%` }} /></div>
              </td>
              <td className="text-sm">{i.recurrenceMonths ? `Every ${i.recurrenceMonths} months` : "Once"}</td>
              <td className="text-right">
                <div className="flex flex-wrap justify-end gap-1.5">
                  <Button variant="secondary" onClick={() => setPeopleOf(peopleOf === i.id ? null : i.id)}>{peopleOf === i.id ? "Hide people" : "Who signed"}</Button>
                  {manage && <Button variant="quiet" onClick={() => setEditing(i)}>Edit</Button>}
                  {manage && i.status === "ACTIVE" && i.assigned > i.done && <Button variant="quiet" disabled={remind.isPending} onClick={() => remind.mutate(i.id)}>Remind</Button>}
                  {manage && <Button variant="quiet" onClick={() => patch.mutate({ id: i.id, status: i.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE" })}>{i.status === "ACTIVE" ? "Archive" : "Restore"}</Button>}
                  {manage && <Button variant="quiet" onClick={() => { if (window.confirm(`Delete "${i.title}" and every signature on it? Archive it instead to keep the record.`)) del.mutate(i.id); }}>Delete</Button>}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      )}
      {peopleOf && <People orgId={orgId} id={peopleOf} />}
    </div>
  );
}

function People({ orgId, id }: { orgId: string; id: string }) {
  const q = useQuery({ queryKey: ["training-people", orgId, id], queryFn: () => api.get<{ title: string; version: number; data: Person[] }>(`/organizations/${orgId}/training/items/${id}/people`) });
  if (!q.data) return q.isError ? <Notice tone="error">{errorText(q.error)}</Notice> : <Loading />;
  const label = { DONE: "Signed", OVERDUE: "Overdue", WAITING: "Waiting" } as const;
  return (
    <Section title={`Who has signed: ${q.data.title}`} description={`Version ${q.data.version}`}>
      <Table head={["Person", "Status", "Signed on", "Due"]} caption="People">
        {q.data.data.map((p) => (
          <tr key={p.userId}><td>{p.name}{p.name !== p.email && <div className="text-xs text-muted">{p.email}</div>}</td>
            <td><Badge tone={p.status === "DONE" ? "notary" : p.status === "OVERDUE" ? "danger" : "neutral"}>{label[p.status]}</Badge></td>
            <td className="text-sm">{p.completedAt ? `${fmtDateTime(p.completedAt)}${p.score !== null ? ` · ${p.score}%` : ""}` : p.status === "DONE" ? "" : "–"}</td>
            <td className="text-sm">{p.dueAt && p.status !== "DONE" ? fmtDate(p.dueAt) : ""}</td></tr>
        ))}
      </Table>
    </Section>
  );
}

function ItemForm({ orgId, item, onClose, onSaved }: { orgId: string; item: Item | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ kind: (item?.kind ?? "POLICY") as Kind, title: item?.title ?? "", summary: item?.summary ?? "", body: item?.body ?? "", linkUrl: item?.linkUrl ?? "", dueDays: String(item?.dueDays ?? 14), recurrence: item?.recurrenceMonths ? String(item.recurrenceMonths) : "", passMark: String(item?.passMark ?? 80) });
  const [quiz, setQuiz] = useState<Question[]>(item?.quiz ?? []);
  const [newVersion, setNewVersion] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const setQ = (i: number, fn: (q: Question) => Question) => setQuiz((l) => l.map((q, k) => (k === i ? fn(q) : q)));
  const save = useMutation({
    mutationFn: () => {
      const body = { kind: f.kind, title: f.title.trim(), summary: f.summary, body: f.body, linkUrl: f.linkUrl, dueDays: Math.min(180, Math.max(1, Number(f.dueDays) || 14)), recurrenceMonths: f.recurrence ? Number(f.recurrence) : null, passMark: Math.min(100, Math.max(1, Number(f.passMark) || 80)), quiz };
      return item ? api.patch(`/organizations/${orgId}/training/items/${item.id}`, { ...body, newVersion }) : api.post(`/organizations/${orgId}/training/items`, body);
    },
    onSuccess: onSaved, onError: (e) => setErr(errorText(e)),
  });
  return (
    <Section title={item ? `Edit ${item.title}` : "New policy or training"} description="Write what people must read. Add a few questions if you want to check they understood.">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SelectField label="Type" value={f.kind} onChange={(e) => set("kind", e.target.value)}><option value="POLICY">Policy (read and sign)</option><option value="TRAINING">Training (read, quiz and sign)</option></SelectField>
        <TextField label="Title" value={f.title} onChange={(e) => set("title", e.target.value)} maxLength={160} className="sm:col-span-2" />
        <TextField label="One-line summary" value={f.summary} onChange={(e) => set("summary", e.target.value)} maxLength={500} className="sm:col-span-3" />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="tr-body" className="text-sm font-semibold">What people must read</label>
        <textarea id="tr-body" rows={12} value={f.body} onChange={(e) => set("body", e.target.value)} maxLength={40000} className="rounded-lg border border-rule bg-surface p-3 text-sm" />
        <p className="text-sm text-muted">Start a line with # for a heading, or with - for a bullet. Leave a blank line between paragraphs.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <TextField label="Or link to the document" value={f.linkUrl} onChange={(e) => set("linkUrl", e.target.value)} placeholder="https://" maxLength={500} />
        <TextField label="Days to sign" type="number" min={1} max={180} value={f.dueDays} onChange={(e) => set("dueDays", e.target.value)} />
        <SelectField label="Sign again" value={f.recurrence} onChange={(e) => set("recurrence", e.target.value)}><option value="">Never (only for new versions)</option><option value="6">Every 6 months</option><option value="12">Every year</option><option value="24">Every 2 years</option></SelectField>
        <TextField label="Quiz pass mark (%)" type="number" min={1} max={100} value={f.passMark} onChange={(e) => set("passMark", e.target.value)} />
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Quiz questions (optional)</h3>{quiz.length < 20 && <Button variant="secondary" onClick={() => setQuiz((l) => [...l, { q: "", options: ["", ""], correct: 0 }])}>Add a question</Button>}</div>
        {quiz.map((qn, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-lg border border-rule p-3">
            <TextField label={`Question ${i + 1}`} value={qn.q} onChange={(e) => setQ(i, (x) => ({ ...x, q: e.target.value }))} maxLength={300} />
            {qn.options.map((o, oi) => (
              <div key={oi} className="flex items-center gap-2">
                <input type="radio" aria-label={`Answer ${oi + 1} is correct`} name={`correct-${i}`} checked={qn.correct === oi} onChange={() => setQ(i, (x) => ({ ...x, correct: oi }))} />
                <input aria-label={`Answer ${oi + 1}`} className="h-9 flex-1 rounded-lg border border-rule bg-surface px-3 text-sm" value={o} maxLength={200} placeholder={`Answer ${oi + 1}`}
                  onChange={(e) => setQ(i, (x) => ({ ...x, options: x.options.map((v, k) => (k === oi ? e.target.value : v)) }))} />
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              {qn.options.length < 5 && <Button variant="quiet" onClick={() => setQ(i, (x) => ({ ...x, options: [...x.options, ""] }))}>Add an answer</Button>}
              <Button variant="quiet" onClick={() => setQuiz((l) => l.filter((_, k) => k !== i))}>Remove question</Button>
              <span className="text-xs text-muted">Select the circle beside the right answer.</span>
            </div>
            <TextField label="Why (shown after a wrong answer, optional)" value={qn.why ?? ""} onChange={(e) => setQ(i, (x) => ({ ...x, why: e.target.value }))} maxLength={300} />
          </div>
        ))}
      </div>
      {item && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={newVersion} onChange={(e) => setNewVersion(e.target.checked)} />People who already signed must read and sign this again (new version).</label>}
      {err && <Notice tone="error">{err}</Notice>}
      <div className="flex gap-2"><Button disabled={save.isPending || !f.title.trim()} onClick={() => save.mutate()}>Save</Button><Button variant="quiet" onClick={onClose}>Cancel</Button></div>
    </Section>
  );
}
