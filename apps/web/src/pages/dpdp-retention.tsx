import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField, Table, TextField } from "../components/ui";
import { api } from "../lib/api";
import { useCan } from "../lib/hooks";
import { errorText, Panel } from "./dpdp-readiness";
import { fmtDate } from "../lib/format";
import { ForDevelopers } from "../components/help";
import { Term } from "../components/help";

type Rule = { id: string; key: string; name: string; description: string; anchor: "LAST_ACTIVITY" | "PURPOSE_END" | "COLLECTED"; periodDays: number; lawDays: number | null;
  lawBasis: string; notify: boolean; thirdSchedule: boolean; active: boolean; tracked?: number; due?: number; erased?: number; notified?: number; nextDueAt?: string | null };
type Overview = { rules: Rule[]; thirdSchedule: string; webhooks: { notice: number; due: number } };
type Rec = { recordId: string; ruleName: string; status: string; dueAt: string | null; noticeSentAt: string | null; noticeChannel: string | null; erasedAt: string | null; reference: string | null };
const ANCHOR: Record<Rule["anchor"], string> = { LAST_ACTIVITY: "after the person's last activity", PURPOSE_END: "after the purpose ends", COLLECTED: "after collection" };
const blank: Rule = { id: "", key: "", name: "", description: "", anchor: "LAST_ACTIVITY", periodDays: 365, lawDays: null, lawBasis: "", notify: true, thirdSchedule: false, active: true };
const THIRD: Rule = { ...blank, key: "inactive-users", name: "Inactive users (Third Schedule)", anchor: "LAST_ACTIVITY", periodDays: 1095, thirdSchedule: true,
  description: "Erase after three years without the person using the service or exercising a right, except what is needed to access their account or virtual tokens." };
const date = (s: string | null | undefined) => (s ? fmtDate(s) : "–");
const years = (d: number) => (d % 365 === 0 ? `${d / 365} year${d === 365 ? "" : "s"}` : d % 30 === 0 ? `${d / 30} months` : `${d} days`);

export function DpdpRetentionPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["dpdp-retention", orgId], queryFn: () => api.get<Overview>(`/organizations/${orgId}/dpdp/retention`) });
  const records = useQuery({ queryKey: ["dpdp-retention-records", orgId], queryFn: () => api.get<{ data: Rec[] }>(`/organizations/${orgId}/dpdp/retention/records`).then((r) => r.data) });
  const [edit, setEdit] = useState<Rule | null>(null);
  const [confirming, setConfirming] = useState<{ id: string; ref: string } | null>(null);
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["dpdp-retention", orgId] }), qc.invalidateQueries({ queryKey: ["dpdp-retention-records", orgId] })]);
  const saveRule = useMutation({
    mutationFn: (r: Rule) => {
      const { id, tracked: _t, due: _d, erased: _e, notified: _n, nextDueAt: _x, ...body } = r;
      return id ? api.request<{ datesChanged: number }>("PUT", `/organizations/${orgId}/dpdp/retention/rules/${id}`, body) : api.post<{ datesChanged?: number }>(`/organizations/${orgId}/dpdp/retention/rules`, body);
    },
    onSuccess: async (r) => { await refresh(); setEdit(null); setFlash({ tone: "success", text: `Rule saved.${r.datesChanged ? ` New erasure dates for ${r.datesChanged} people.` : ""}` }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/organizations/${orgId}/dpdp/retention/rules/${id}`),
    onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Rule deleted." }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const confirm = useMutation({
    mutationFn: (b: { recordId: string; reference: string }) => api.post<{ confirmed: number }>(`/organizations/${orgId}/dpdp/retention/confirm`, b),
    onSuccess: async () => { await refresh(); setConfirming(null); setFlash({ tone: "success", text: "Erasure confirmed. The identifier and email address were removed; the proof is kept." }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const o = data.data;
  const hasThird = o?.rules.some((r) => r.thirdSchedule && r.active);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Keep and delete data">
        Personal data must be erased once its purpose is served (section 8(7)). Set how long each purpose keeps data; your systems tell ANTIMORA when people
        use the service; ANTIMORA tells people 48 hours before erasure (<Term k="Rule 8(2)" />) and asks your systems to erase on the day.
      </PageHeader>
      {data.isError && <Notice tone="error">{errorText(data.error)}</Notice>}
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {o && o.thirdSchedule !== "NONE" && !hasThird && (
        <Notice tone="warning">
          Your profile says you are in a Third Schedule class: data must be erased three years after a person last used the service.{" "}
          {manage && <Button variant="secondary" onClick={() => setEdit(THIRD)}>Add the three-year rule</Button>}
        </Notice>
      )}
      {o && o.webhooks.notice === 0 && (
        <Notice tone="info">
          People you track without an email address can only be told through your app. Subscribe an endpoint to <code>dpdp.erasure_notice</code> and{" "}
          <code>dpdp.erasure_due</code> on the <Link className="underline" to={`/o/${orgId}/integrations`}>Integrations</Link> page.
        </Notice>
      )}

      <Panel title="Rules" actions={manage && <Button variant="secondary" onClick={() => setEdit({ ...blank })}>Add rule</Button>}>
        {!o?.rules.length ? <Empty title="No retention rules yet">Add one per purpose, e.g. “Newsletter: 30 days after unsubscribing”.</Empty> : (
          <Table caption="Retention rules" head={["Rule", "Keeps data", "Tracked", "Due now", "Erased", ""]}>
            {o.rules.map((r) => (
              <tr key={r.id}>
                <td><p className="font-semibold">{r.name} {!r.active && <Badge>off</Badge>} {r.thirdSchedule && <Badge tone="notary">Third Schedule</Badge>}</p><code className="text-xs text-muted">{r.key}</code></td>
                <td>{years(r.periodDays)} {ANCHOR[r.anchor]}{r.lawDays ? <span className="block text-xs text-muted">at least {years(r.lawDays)}: {r.lawBasis}</span> : null}{!r.notify && <span className="block text-xs text-muted">no 48-hour notice</span>}</td>
                <td>{r.tracked}{r.nextDueAt ? <span className="block text-xs text-muted">next {date(r.nextDueAt)}</span> : null}</td>
                <td>{r.due ? <Badge tone="caution">{r.due}</Badge> : 0}</td>
                <td>{r.erased}</td>
                <td className="whitespace-nowrap">{manage && <><Button variant="quiet" onClick={() => setEdit(r)}>Edit</Button>
                  {!r.tracked && !r.due && !r.erased && <Button variant="quiet" onClick={() => del.mutate(r.id)}>Delete</Button>}</>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      {edit && (
        <Panel title={edit.id ? `Edit “${edit.name}”` : "New rule"}>
          <div className="grid gap-4 md:grid-cols-2">
            <TextField label="Name" value={edit.name} maxLength={200} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <TextField label="Key (used by your systems)" value={edit.key} maxLength={64} onChange={(e) => setEdit({ ...edit, key: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "-") })} hint="e.g. newsletter, orders" />
            <TextField label="Keep for (days)" type="number" min={1} max={36500} value={edit.periodDays} onChange={(e) => setEdit({ ...edit, periodDays: Number(e.target.value) || 1 })} hint={years(edit.periodDays)} />
            <SelectField label="Counted from" value={edit.anchor} onChange={(e) => setEdit({ ...edit, anchor: e.target.value as Rule["anchor"] })}>
              <option value="LAST_ACTIVITY">The person's last activity (login, purchase, contact)</option>
              <option value="PURPOSE_END">The end of the purpose (your systems say when)</option>
              <option value="COLLECTED">When the data was collected</option>
            </SelectField>
            <TextField label="A law requires keeping it at least (days, optional)" type="number" min={1} max={36500} value={edit.lawDays ?? ""} onChange={(e) => setEdit({ ...edit, lawDays: e.target.value ? Number(e.target.value) : null })} />
            <TextField label="Which law" value={edit.lawBasis} maxLength={500} onChange={(e) => setEdit({ ...edit, lawBasis: e.target.value })} hint="e.g. Income-tax Act: books of account kept for 8 years" />
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={edit.notify} onChange={(e) => setEdit({ ...edit, notify: e.target.checked })} />
              <span>Tell people at least 48 hours before erasure (required for Third Schedule classes; good practice for everyone)</span></label>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={edit.thirdSchedule} onChange={(e) => setEdit({ ...edit, thirdSchedule: e.target.checked })} />
              <span>Third Schedule rule (never earlier than three years after the Rules began)</span></label>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /><span>Active</span></label>
          </div>
          <div className="flex gap-2">
            <Button onClick={() => saveRule.mutate(edit)} disabled={saveRule.isPending}>{saveRule.isPending ? "Saving…" : "Save rule"}</Button>
            <Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
          </div>
        </Panel>
      )}

      <Panel title="Notices and erasures" description="The last 100. Confirm an erasure here when your team erased the data by hand.">
        {!records.data?.length ? <p className="text-sm text-muted">Nothing yet.</p> : (
          <Table caption="Recent erasure notices and erasures" head={["Rule", "Status", "Told", "Erase on", "Erased", ""]}>
            {records.data.map((r) => (
              <tr key={r.recordId}>
                <td>{r.ruleName}<code className="block text-xs text-muted">{r.recordId.slice(0, 8)}</code></td>
                <td><Badge tone={r.status === "ERASED" ? "notary" : r.status === "DUE" ? "caution" : "neutral"}>{r.status === "NOTICE_SENT" ? "Told" : r.status === "DUE" ? "Erase now" : "Erased"}</Badge></td>
                <td>{date(r.noticeSentAt)}{r.noticeChannel ? <span className="block text-xs text-muted">{r.noticeChannel === "EMAIL" ? "by email" : "through your app"}</span> : null}</td>
                <td>{date(r.dueAt)}</td>
                <td>{date(r.erasedAt)}{r.reference ? <span className="block text-xs text-muted">{r.reference}</span> : null}</td>
                <td>{manage && r.status === "DUE" && (confirming?.id === r.recordId ? (
                  <span className="flex items-end gap-2">
                    <TextField label="Reference (ticket or job)" value={confirming.ref} maxLength={200} onChange={(e) => setConfirming({ id: r.recordId, ref: e.target.value })} />
                    <Button onClick={() => confirm.mutate({ recordId: r.recordId, reference: confirming.ref })} disabled={confirm.isPending}>Confirm</Button>
                  </span>
                ) : <Button variant="secondary" onClick={() => setConfirming({ id: r.recordId, ref: "" })}>Confirm erased</Button>)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      <Panel title="Connect your systems" description={<>Your own systems tell ANTIMORA when people are active, and confirm when data is erased. A developer sets this up once with an API key from the <Link className="underline" to={`/o/${orgId}/developer`}>Developer portal</Link>.</>}>
        <ForDevelopers title="Show the API calls">
          <pre className="overflow-x-auto rounded-lg bg-paper p-3 text-xs">{`# Each time a person logs in, buys or contacts you (resets their clock, cancels a pending notice)
POST /api/v1/integrations/machine/dpdp/activity
{ "subjectId": "your-user-id", "purposes": ["newsletter"], "email": "optional, for the 48-hour notice" }

# When a purpose ends for a person (e.g. they unsubscribed)
{ "subjectId": "your-user-id", "purposes": ["newsletter"], "purposeEnded": true }

# People to erase now (also sent as the dpdp.erasure_due webhook)
GET  /api/v1/integrations/machine/dpdp/erasures

# After you erased them
POST /api/v1/integrations/machine/dpdp/erasures/confirm
{ "subjectId": "your-user-id", "purpose": "newsletter", "reference": "job-123" }`}</pre>
        </ForDevelopers>
      </Panel>
    </div>
  );
}
