import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { BreachAlertsBanner } from "./breach-alerts";

// ------------------------------------------------------------------------------------ shared
export type Stage = "REPORTED" | "ASSESSING" | "CONTAINING" | "NOTIFYING" | "REMEDIATING" | "CLOSED" | "NOT_REPORTABLE";
export type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export const STAGE_LABEL: Record<Stage, string> = {
  REPORTED: "Reported", ASSESSING: "Assessing", CONTAINING: "Containing", NOTIFYING: "Notifying",
  REMEDIATING: "Remediating", CLOSED: "Closed", NOT_REPORTABLE: "Not reportable",
};
export const STAGE_ORDER: Stage[] = ["REPORTED", "ASSESSING", "CONTAINING", "NOTIFYING", "REMEDIATING", "CLOSED"];
export const DATA_CATEGORIES = ["Name", "Email address", "Phone number", "Postal address", "Date of birth", "Financial or payment data", "Government ID (Aadhaar, PAN, passport)", "Health data", "Children's data", "Passwords or credentials", "Location data", "Order or purchase history", "Other"];
export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");

export function severityTone(s: Severity): "neutral" | "notary" | "caution" | "danger" {
  return s === "CRITICAL" || s === "HIGH" ? "danger" : s === "MEDIUM" ? "caution" : "neutral";
}
export function stageTone(s: Stage): "neutral" | "notary" | "caution" | "danger" {
  return s === "CLOSED" || s === "NOT_REPORTABLE" ? "notary" : s === "REPORTED" || s === "ASSESSING" ? "caution" : "neutral";
}
/** "in 2 d 4 h", "in 35 min", "3 h overdue". */
export function dueText(dueAt: string | null, now = Date.now()): { text: string; overdue: boolean } {
  if (!dueAt) return { text: "–", overdue: false };
  const ms = new Date(dueAt).getTime() - now;
  const abs = Math.abs(ms), d = Math.floor(abs / 86_400_000), h = Math.floor((abs % 86_400_000) / 3_600_000), m = Math.floor((abs % 3_600_000) / 60_000);
  const span = d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
  return ms < 0 ? { text: `${span} overdue`, overdue: true } : { text: `in ${span}`, overdue: false };
}
export const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
export const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "–");

type Row = {
  id: string; reference: string; title: string; stage: Stage; severity: Severity; awareAt: string; peopleEstimate: number | null;
  reportable: boolean | null; closedAt: string | null; ownerName: string | null; nextDueAt: string | null; overdue: number; people: number;
};
type Summary = { open: number; overdue: number; next: { id: string; reference: string; title: string; label: string; dueAt: string } | null };

/** Dashboard card: open breaches and the nearest deadline. */
export function BreachCard({ orgId }: { orgId: string }) {
  const q = useQuery({ queryKey: ["breach-summary", orgId], queryFn: () => api.get<Summary>(`/organizations/${orgId}/breaches/summary`), refetchInterval: 60_000 });
  if (!q.data || (!q.data.open && !q.data.overdue)) return null;
  const due = q.data.next ? dueText(q.data.next.dueAt) : null;
  return (
    <section className={`rounded-xl border p-5 ${q.data.overdue ? "border-danger/40 bg-danger/[0.05]" : "border-caution/40 bg-caution/[0.06]"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            {q.data.open} open breach{q.data.open === 1 ? "" : "es"}
            {q.data.overdue ? `, ${q.data.overdue} deadline${q.data.overdue === 1 ? "" : "s"} missed` : ""}
          </h2>
          {q.data.next && due && (
            <p className="mt-1 text-sm">
              Next: {q.data.next.label} for {q.data.next.reference}, <span className={due.overdue ? "font-semibold text-danger" : "font-semibold"}>{due.text}</span>.
            </p>
          )}
        </div>
        <Link to={q.data.next ? `/o/${orgId}/breaches/${q.data.next.id}` : `/o/${orgId}/breaches`} className="text-sm font-semibold text-notary underline">
          Open breaches
        </Link>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------ page
export function BreachesPage() {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const manage = can("compliance:manage");
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [scope, setScope] = useState<"open" | "closed" | "all">("open");
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    title: "", description: "", beganAt: "", awareAt: toLocalInput(new Date().toISOString()), systems: "", peopleEstimate: "",
    categories: [] as string[], certInApplies: false, gdprApplies: false,
  });

  const summary = useQuery({ queryKey: ["breach-summary", orgId], queryFn: () => api.get<Summary>(`/organizations/${orgId}/breaches/summary`), refetchInterval: 60_000 });
  const list = useQuery({ queryKey: ["breaches", orgId, scope], queryFn: () => api.get<{ data: Row[] }>(`/organizations/${orgId}/breaches?scope=${scope}`).then((r) => r.data), refetchInterval: 60_000 });
  const create = useMutation({
    mutationFn: () => api.post<{ id: string; reference: string }>(`/organizations/${orgId}/breaches`, {
      title: form.title, description: form.description, awareAt: fromLocalInput(form.awareAt), beganAt: fromLocalInput(form.beganAt),
      systems: form.systems.split(",").map((s) => s.trim()).filter(Boolean), dataCategories: form.categories,
      peopleEstimate: form.peopleEstimate ? Number(form.peopleEstimate) : null, certInApplies: form.certInApplies, gdprApplies: form.gdprApplies,
    }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["breaches", orgId] });
      await qc.invalidateQueries({ queryKey: ["breach-summary", orgId] });
      navigate(`/o/${orgId}/breaches/${r.id}`);
    },
    onError: (e) => setError(errorText(e)),
  });

  const toggle = (c: string) => setForm((f) => ({ ...f, categories: f.categories.includes(c) ? f.categories.filter((x) => x !== c) : [...f.categories, c] }));
  const next = summary.data?.next ? dueText(summary.data.next.dueAt) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Breaches">
        Record personal data breaches, assess them, and send the Data Protection Board report (within 72 hours of becoming aware) and
        the notice to affected people. Deadlines and reminders are automatic.
      </PageHeader>
      <BreachAlertsBanner orgId={orgId} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-rule bg-surface p-4">
          <p className="text-sm text-muted">Open breaches</p>
          <p className="mt-1 text-3xl font-bold tabular-nums">{summary.data?.open ?? "…"}</p>
        </div>
        <div className={`rounded-xl border p-4 ${summary.data?.overdue ? "border-danger/40 bg-danger/[0.05]" : "border-rule bg-surface"}`}>
          <p className="text-sm text-muted">Missed deadlines</p>
          <p className={`mt-1 text-3xl font-bold tabular-nums ${summary.data?.overdue ? "text-danger" : ""}`}>{summary.data?.overdue ?? "…"}</p>
        </div>
        <div className="rounded-xl border border-rule bg-surface p-4">
          <p className="text-sm text-muted">Next deadline</p>
          {summary.data?.next && next ? (
            <Link to={`/o/${orgId}/breaches/${summary.data.next.id}`} className="mt-1 block">
              <span className={`text-lg font-bold ${next.overdue ? "text-danger" : ""}`}>{next.text}</span>
              <span className="block text-xs text-muted">{summary.data.next.label}, {summary.data.next.reference}</span>
            </Link>
          ) : (
            <p className="mt-1 text-lg font-semibold text-muted">None</p>
          )}
        </div>
      </div>

      {manage && (
        <div>
          {!showForm ? (
            <Button onClick={() => setShowForm(true)}>Report a breach</Button>
          ) : (
            <section className="rounded-xl border border-rule bg-surface p-5 md:p-6">
              <h2 className="text-base font-semibold">Report a breach</h2>
              <p className="mt-0.5 text-sm text-muted">Record it now, even with partial facts. The 72-hour clock runs from when you became aware.</p>
              <form
                className="mt-4 grid gap-4 md:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setError("");
                  create.mutate();
                }}
              >
                <TextField className="md:col-span-2" label="Short title" required minLength={3} maxLength={200} placeholder="Customer export left in a public storage bucket"
                  value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                <label className="flex flex-col gap-1.5 md:col-span-2">
                  <span className="text-sm font-semibold">What happened</span>
                  <textarea className="min-h-24 rounded-lg border border-rule bg-surface p-3 text-sm" maxLength={10000}
                    placeholder="What was exposed, changed or lost, how it was found, and what has been done so far."
                    value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                </label>
                <TextField label="Became aware at" type="datetime-local" required value={form.awareAt} onChange={(e) => setForm({ ...form, awareAt: e.target.value })}
                  hint="The reporting clock starts here." />
                <TextField label="Began at (if known)" type="datetime-local" value={form.beganAt} onChange={(e) => setForm({ ...form, beganAt: e.target.value })} />
                <TextField label="Systems involved" placeholder="Orders database, S3 bucket" value={form.systems} onChange={(e) => setForm({ ...form, systems: e.target.value })}
                  hint="Separate with commas." />
                <TextField label="People affected (estimate)" type="number" min={0} value={form.peopleEstimate} onChange={(e) => setForm({ ...form, peopleEstimate: e.target.value })} />
                <fieldset className="md:col-span-2">
                  <legend className="text-sm font-semibold">Personal data involved</legend>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {DATA_CATEGORIES.map((c) => (
                      <label key={c} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${form.categories.includes(c) ? "border-notary bg-notary/10 text-notary" : "border-rule"}`}>
                        <input type="checkbox" className="sr-only" checked={form.categories.includes(c)} onChange={() => toggle(c)} />
                        {c}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5" checked={form.certInApplies} onChange={(e) => setForm({ ...form, certInApplies: e.target.checked })} />
                  <span>It's a cyber security incident that must also be reported to CERT-In (6-hour deadline)</span>
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5" checked={form.gdprApplies} onChange={(e) => setForm({ ...form, gdprApplies: e.target.checked })} />
                  <span>People in the EU are affected (GDPR: supervisory authority within 72 hours)</span>
                </label>
                {error && <div className="md:col-span-2"><Notice tone="error">{error}</Notice></div>}
                <div className="flex gap-2 md:col-span-2">
                  <Button disabled={create.isPending}>{create.isPending ? "Saving…" : "Record breach"}</Button>
                  <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
                </div>
              </form>
            </section>
          )}
        </div>
      )}

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Breach register</h2>
          <div role="tablist" aria-label="Show" className="inline-flex rounded-lg border border-rule bg-surface p-0.5 text-sm">
            {(["open", "closed", "all"] as const).map((s) => (
              <button key={s} role="tab" aria-selected={scope === s} onClick={() => setScope(s)}
                className={`rounded-md px-3 py-1 ${scope === s ? "bg-notary text-white" : "text-muted hover:text-ink"}`}>
                {s === "open" ? "Open" : s === "closed" ? "Closed" : "All"}
              </button>
            ))}
          </div>
        </div>
        {list.isLoading ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : list.isError ? (
          <Notice tone="error">{errorText(list.error)}</Notice>
        ) : !list.data?.length ? (
          <Empty title={scope === "open" ? "No open breaches" : "No breaches here"}>
            {scope === "open" ? "When something goes wrong, record it here straight away; the deadlines start from when you became aware." : "Closed and not-reportable incidents appear here."}
          </Empty>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-rule bg-surface">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Breach register</caption>
              <thead className="border-b border-rule bg-paper/70">
                <tr>
                  {["Reference", "Breach", "Stage", "Severity", "Next deadline", "People", "Became aware"].map((h) => (
                    <th key={h} scope="col" className="px-4 py-2.5">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {list.data.map((b) => {
                  const due = b.stage === "CLOSED" || b.stage === "NOT_REPORTABLE" ? null : dueText(b.nextDueAt);
                  return (
                    <tr key={b.id}>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums">
                        <Link to={`/o/${orgId}/breaches/${b.id}`} className="text-notary underline">{b.reference}</Link>
                      </td>
                      <td className="px-4 py-3">{b.title}</td>
                      <td className="px-4 py-3"><Badge tone={stageTone(b.stage)}>{STAGE_LABEL[b.stage]}</Badge></td>
                      <td className="px-4 py-3"><Badge tone={severityTone(b.severity)}>{b.severity.charAt(0) + b.severity.slice(1).toLowerCase()}</Badge></td>
                      <td className={`whitespace-nowrap px-4 py-3 ${due?.overdue ? "font-semibold text-danger" : ""}`}>{due ? due.text : "–"}</td>
                      <td className="px-4 py-3 tabular-nums">{b.people || b.peopleEstimate || "–"}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted">{fmt(b.awareAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
