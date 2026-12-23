import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Empty, Notice } from "./ui";
import { Loading } from "./Loading";
import { api, ApiError } from "../lib/api";

const field = "w-full rounded-md border border-rule bg-surface px-3 py-2 text-sm";
type Action = { id: string; kind: "CONTAIN" | "REMEDIATE" | "PREVENT"; title: string; detail: string; ownerUserId: string | null; owner: string | null; dueAt: string | null; status: "OPEN" | "DONE" | "WAIVED"; doneNote: string; overdue: boolean };
type Plan = { data: Action[]; members: { id: string; name: string }[]; open: number; overdue: number };
type Vendors = { linked: { vendorId: string; name: string; role: "CAUSE" | "AFFECTED" | "INVOLVED"; note: string }[]; others: { id: string; name: string }[] };
const KIND: Record<Action["kind"], string> = { CONTAIN: "Contain", REMEDIATE: "Fix", PREVENT: "Prevent again" };
const ROLE = { CAUSE: "Caused it", AFFECTED: "Affected", INVOLVED: "Involved" } as const;
const msg = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "no date");

function Block({ title, children }: { title: string; children: ReactNode }) {
  return <section className="rounded-xl border border-rule bg-surface p-5"><h3 className="mb-3 text-base font-bold">{title}</h3>{children}</section>;
}

/** The response plan for one breach: what must be done, by whom and by when, and which vendors were involved. */
export function BreachResponseTab({ base, manage }: { base: string; manage: boolean }) {
  const qc = useQueryClient();
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const plan = useQuery({ queryKey: ["breach-actions", base], queryFn: () => api.get<Plan>(`${base}/actions`) });
  const vend = useQuery({ queryKey: ["breach-vendors", base], queryFn: () => api.get<Vendors>(`${base}/vendors`) });
  const reload = () => { void qc.invalidateQueries({ queryKey: ["breach-actions", base] }); void qc.invalidateQueries({ queryKey: ["breach-vendors", base] }); };
  const run = <T,>(fn: (v: T) => Promise<unknown>, done: string) => ({ mutationFn: fn, onSuccess: () => { setFlash({ ok: true, text: done }); reload(); }, onError: (e: unknown) => setFlash({ ok: false, text: msg(e) }) });
  const [form, setForm] = useState({ kind: "CONTAIN" as Action["kind"], title: "", ownerUserId: "", dueAt: "" });
  const add = useMutation(run(() => api.post(`${base}/actions`, { kind: form.kind, title: form.title, ownerUserId: form.ownerUserId || null, dueAt: form.dueAt ? new Date(form.dueAt).toISOString() : null }).then(() => setForm({ ...form, title: "", dueAt: "" })), "Action added."));
  const edit = useMutation(run((v: { id: string; body: Record<string, unknown> }) => api.patch(`${base}/actions/${v.id}`, v.body), "Saved."));
  const del = useMutation(run((id: string) => api.del(`${base}/actions/${id}`), "Action removed."));
  const [vf, setVf] = useState({ vendorId: "", role: "CAUSE" as keyof typeof ROLE, note: "" });
  const link = useMutation(run(() => api.post(`${base}/vendors`, vf).then(() => setVf({ vendorId: "", role: "CAUSE", note: "" })), "Vendor linked."));
  const unlink = useMutation(run((id: string) => api.del(`${base}/vendors/${id}`), "Vendor unlinked."));
  if (plan.isLoading || vend.isLoading) return <Loading />;
  if (!plan.data) return <Notice tone="error">The response plan could not be loaded.</Notice>;
  const p = plan.data;
  const row = (a: Action) => (
    <li key={a.id} className="flex flex-col gap-1.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <b className={a.status !== "OPEN" ? "text-muted line-through" : ""}>{a.title}</b>
          <Badge tone="neutral">{KIND[a.kind]}</Badge>
          {a.status === "DONE" && <Badge tone="good">Done</Badge>}
          {a.status === "WAIVED" && <Badge tone="neutral">Not needed</Badge>}
          {a.overdue && <Badge tone="danger">Overdue</Badge>}
        </div>
        {manage && (
          <div className="flex flex-wrap gap-2">
            {a.status === "OPEN" ? (
              <>
                <Button variant="secondary" disabled={edit.isPending} onClick={() => { const n = window.prompt("What was done? (optional)"); if (n !== null) edit.mutate({ id: a.id, body: { status: "DONE", doneNote: n } }); }}>Mark done</Button>
                <Button variant="quiet" disabled={edit.isPending} onClick={() => { const n = window.prompt("Why is this not needed?"); if (n) edit.mutate({ id: a.id, body: { status: "WAIVED", doneNote: n } }); }}>Not needed</Button>
              </>
            ) : <Button variant="quiet" disabled={edit.isPending} onClick={() => edit.mutate({ id: a.id, body: { status: "OPEN" } })}>Reopen</Button>}
            <Button variant="quiet" disabled={del.isPending} onClick={() => { if (window.confirm("Remove this action?")) del.mutate(a.id); }}>Remove</Button>
          </div>
        )}
      </div>
      <p className="text-sm text-muted">{a.owner ? `Owner: ${a.owner}` : "No owner yet"} · Due {day(a.dueAt)}{a.doneNote ? ` · ${a.doneNote}` : ""}</p>
    </li>
  );
  return (
    <div className="flex flex-col gap-5">
      {flash && <Notice tone={flash.ok ? "success" : "error"}>{flash.text}</Notice>}
      <Block title="Response plan">
        <p className="mb-3 text-sm text-muted">{p.open ? `${p.open} open${p.overdue ? `, ${p.overdue} overdue` : ""}. The breach can't be closed until every action is done or marked not needed.` : p.data.length ? "Every action is done." : "Write down what must be done to contain this breach, fix it and stop it happening again."}</p>
        {!p.data.length ? <Empty title="No actions yet">Add the first step below.</Empty> : <ul className="flex flex-col divide-y divide-rule">{p.data.map((a) => row(a))}</ul>}
        {manage && (
          <form className="mt-4 grid grid-cols-1 gap-3 border-t border-rule pt-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (form.title.trim().length >= 3) add.mutate(undefined as never); }}>
            <label className="flex flex-col gap-1.5 text-sm font-semibold sm:col-span-2">What needs doing<input className={`${field} font-normal`} value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="For example: rotate the leaked access key" /></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Type<select className={`${field} font-normal`} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Action["kind"] })}>{(Object.keys(KIND) as Action["kind"][]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Owner<select className={`${field} font-normal`} value={form.ownerUserId} onChange={(e) => setForm({ ...form, ownerUserId: e.target.value })}><option value="">No owner yet</option>{p.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Due<input type="date" className={`${field} font-normal`} value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></label>
            <div className="flex items-end"><Button type="submit" disabled={add.isPending || form.title.trim().length < 3}>Add action</Button></div>
          </form>
        )}
      </Block>
      <Block title="Vendors involved">
        <p className="mb-3 text-sm text-muted">If a vendor caused or was hit by this breach, link them. The breach then shows on the vendor's profile.</p>
        {!vend.data?.linked.length ? <p className="text-sm text-muted">No vendor linked.</p> : (
          <ul className="flex flex-col divide-y divide-rule">{vend.data.linked.map((v) => (
            <li key={v.vendorId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <span><b>{v.name}</b> <Badge tone={v.role === "CAUSE" ? "danger" : "neutral"}>{ROLE[v.role]}</Badge>{v.note ? <span className="text-muted"> · {v.note}</span> : null}</span>
              {manage && <Button variant="quiet" disabled={unlink.isPending} onClick={() => unlink.mutate(v.vendorId)}>Unlink</Button>}
            </li>))}</ul>
        )}
        {manage && !!vend.data?.others.length && (
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-rule pt-4 sm:grid-cols-3">
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Vendor<select className={`${field} font-normal`} value={vf.vendorId} onChange={(e) => setVf({ ...vf, vendorId: e.target.value })}><option value="">Choose…</option>{vend.data.others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">Their part<select className={`${field} font-normal`} value={vf.role} onChange={(e) => setVf({ ...vf, role: e.target.value as keyof typeof ROLE })}>{(Object.keys(ROLE) as (keyof typeof ROLE)[]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select></label>
            <div className="flex items-end"><Button disabled={!vf.vendorId || link.isPending} onClick={() => link.mutate(undefined as never)}>Link vendor</Button></div>
          </div>
        )}
      </Block>
    </div>
  );
}
