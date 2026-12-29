import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { fmtDateTime } from "../lib/format";

type Settings = { weeklySummary: boolean; summaryDay: number; autopilot: boolean; lastSummaryAt: string | null; lastSummaryScore: number | null; lastAutopilotAt: string | null; autoRequests: boolean; autoVendors: boolean; autoTasks: boolean; monthlyReport: boolean; lastReportAt: string | null; alertEmails: string[] };
type Check = { key: string; label: string; level: "OK" | "WARN" | "PROBLEM"; text: string };
type Data = { settings: Settings; log: { id: string; kind: string; detail: string; at: string }[]; health: { checks: Check[]; workerAt: string | null; status: "OK" | "WARN" | "PROBLEM" } };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const tone = (l: Check["level"]) => (l === "OK" ? "notary" : l === "WARN" ? "caution" : "danger");
const word = (l: Check["level"]) => (l === "OK" ? "Working" : l === "WARN" ? "Needs setup" : "Problem");

function Toggle({ checked, onChange, disabled, label, hint }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string; hint: string }) {
  return (
    <label className="flex items-start gap-3">
      <input type="checkbox" className="mt-1 h-4 w-4 accent-[rgb(var(--notary))]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="block text-sm font-semibold">{label}</span><span className="block text-sm text-muted">{hint}</span></span>
    </label>
  );
}

/** Extra addresses that receive the weekly summary, the monthly report and support-access notices, besides the people who manage compliance. */
function AlertEmails({ orgId, list, canEdit, onDone }: { orgId: string; list: string[]; canEdit: boolean; onDone: (m: { tone: "success" | "error"; text: string }) => void }) {
  const qc = useQueryClient();
  const [value, setValue] = useState("");
  const put = useMutation({
    mutationFn: (emails: string[]) => api.request<{ alertEmails: string[] }>("PUT", `/organizations/${orgId}/automation/alert-emails`, { emails }),
    onSuccess: () => { setValue(""); qc.invalidateQueries({ queryKey: ["automation", orgId] }); onDone({ tone: "success", text: "Alert emails saved." }); },
    onError: (e) => onDone({ tone: "error", text: errorText(e) }),
  });
  const test = useMutation({
    mutationFn: (email: string) => api.post<{ sent: boolean }>(`/organizations/${orgId}/automation/alert-emails/test`, { email }),
    onSuccess: (r) => onDone(r.sent ? { tone: "success", text: "Test sent. Check that inbox in a minute." } : { tone: "error", text: "Nothing was sent. Email may not be set up yet; see System health below." }),
    onError: (e) => onDone({ tone: "error", text: errorText(e) }),
  });
  return (
    <Section title="Alert emails" description="Extra addresses that get the weekly summary, the monthly report and support-access notices, as well as the people who manage compliance here. Up to 5.">
      {list.length === 0 && <p className="text-sm text-muted">No extra addresses yet. Only the people who manage compliance are emailed.</p>}
      <ul className="flex flex-col gap-2">
        {list.map((e) => (
          <li key={e} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule px-3 py-2">
            <span className="break-all text-sm font-semibold">{e}</span>
            {canEdit && (
              <span className="flex gap-2">
                <Button variant="secondary" disabled={test.isPending} onClick={() => test.mutate(e)}>Send test</Button>
                <Button variant="danger" disabled={put.isPending} onClick={() => put.mutate(list.filter((x) => x !== e))}>Remove</Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {canEdit && list.length < 5 && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(ev) => { ev.preventDefault(); if (value.trim()) put.mutate([...list, value.trim()]); }}>
          <div className="min-w-[16rem] flex-1"><TextField label="Add an email address" type="email" value={value} onChange={(ev) => setValue(ev.target.value)} placeholder="alerts@yourcompany.com" /></div>
          <Button type="submit" disabled={put.isPending || !value.trim()}>{put.isPending ? "Saving…" : "Add"}</Button>
        </form>
      )}
      {!canEdit && <p className="text-sm text-muted">Only people who can change organization settings can edit this list.</p>}
    </Section>
  );
}

export function AutomationPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const canAlert = useCan(orgId)("organization:update");
  const qc = useQueryClient();
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const q = useQuery({ queryKey: ["automation", orgId], queryFn: () => api.get<Data>(`/organizations/${orgId}/automation`), refetchInterval: 60_000 });
  const save = useMutation({
    mutationFn: (b: Partial<Pick<Settings, "weeklySummary" | "summaryDay" | "autopilot" | "autoRequests" | "autoVendors" | "autoTasks" | "monthlyReport">>) => api.request<Settings>("PUT", `/organizations/${orgId}/automation`, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["automation", orgId] }), onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const send = useMutation({
    mutationFn: () => api.post<{ sent: number }>(`/organizations/${orgId}/automation/send-summary`),
    onSuccess: (r) => setFlash(r.sent ? { tone: "success", text: "Sent. Check your inbox in a minute." } : { tone: "error", text: "Nothing was sent. Email may not be set up yet; see System health below." }),
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const sendReport = useMutation({
    mutationFn: () => api.post<{ sent: number }>(`/organizations/${orgId}/automation/send-report`),
    onSuccess: (r) => setFlash(r.sent ? { tone: "success", text: "Sent. Check your inbox in a minute." } : { tone: "error", text: "Nothing was sent. Email may not be set up yet; see System health below." }),
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const d = q.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Automation">What ANTIMORA does on its own in the background, what it did lately, and whether everything behind the scenes is running.</PageHeader>
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {q.isError && <Notice tone="error">{errorText(q.error)}</Notice>}
      {d && (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <Section title="Autopilot" description="Setup and follow-up work that happens by itself, from the moment a client adds their data.">
              <Toggle checked={d.settings.autopilot} disabled={!manage || save.isPending} onChange={(v) => save.mutate({ autopilot: v })} label="Do the setup work automatically"
                hint="Sorts cookies it recognises into groups after each scan, and drafts a privacy notice for each website that has none." />
              <div className="flex flex-col gap-3 border-t border-rule pt-3">
                <Toggle checked={d.settings.autoRequests} disabled={!manage || save.isPending || !d.settings.autopilot} onChange={(v) => save.mutate({ autoRequests: v })} label="Handle new privacy requests"
                  hint="Gives each new request an owner (whoever has the fewest open), emails the person to confirm it arrived and when to expect an answer, and tells the owner." />
                <Toggle checked={d.settings.autoVendors} disabled={!manage || save.isPending || !d.settings.autopilot} onChange={(v) => save.mutate({ autoVendors: v })} label="Fill the vendor register"
                  hint="Adds the companies found in your cookie scans and data list. They start as 'no agreement', so the gaps are visible." />
                <Toggle checked={d.settings.autoTasks} disabled={!manage || save.isPending || !d.settings.autopilot} onChange={(v) => save.mutate({ autoTasks: v })} label="Open and close fix tasks"
                  hint="Opens a task for each serious data finding (due in 14 days) and closes it when a re-scan no longer finds the data." />
              </div>
              <p className="text-sm text-muted">Anything that publishes or deletes stays manual: banners, privacy notices and erasing data wait for a person's click.</p>
              <p className="text-sm text-muted">{d.settings.lastAutopilotAt ? `Last checked ${fmtDateTime(d.settings.lastAutopilotAt)}.` : "Not run yet. It starts a few minutes after you add a website."}</p>
            </Section>
            <Section title="Weekly summary" description="One short email with your score, what needs attention and the week's activity, sent to everyone who manages compliance.">
              <Toggle checked={d.settings.weeklySummary} disabled={!manage || save.isPending} onChange={(v) => save.mutate({ weeklySummary: v })} label="Email the weekly summary"
                hint="New organizations get their first one after three days." />
              <Toggle checked={d.settings.monthlyReport} disabled={!manage || save.isPending} onChange={(v) => save.mutate({ monthlyReport: v })} label="Email a monthly report"
                hint="On the 1st of each month: every area in a few lines, with a link to the full audit report." />
              <div className="flex flex-wrap items-end gap-3">
                <SelectField label="Send on" value={d.settings.summaryDay} disabled={!manage || save.isPending} onChange={(e) => save.mutate({ summaryDay: Number(e.target.value) })}>
                  {DAYS.map((n, i) => <option key={n} value={i}>{n}</option>)}
                </SelectField>
                {manage && <Button variant="secondary" disabled={send.isPending} onClick={() => { setFlash(null); send.mutate(); }}>{send.isPending ? "Sending…" : "Send me one now"}</Button>}
                {manage && <Button variant="secondary" disabled={sendReport.isPending} onClick={() => { setFlash(null); sendReport.mutate(); }}>{sendReport.isPending ? "Sending…" : "Send me the monthly report"}</Button>}
              </div>
              <p className="text-sm text-muted">{d.settings.lastSummaryAt ? `Last sent ${fmtDateTime(d.settings.lastSummaryAt)}${d.settings.lastSummaryScore !== null ? `, score ${d.settings.lastSummaryScore}` : ""}.` : "Not sent yet."}</p>
            </Section>
          </div>
          <AlertEmails orgId={orgId} list={d.settings.alertEmails ?? []} canEdit={canAlert} onDone={setFlash} />
          <Section title="System health" description="A daily self-check of the parts that run behind the scenes."
            actions={<Badge tone={tone(d.health.status)}>{d.health.status === "OK" ? "All good" : d.health.status === "WARN" ? "Needs setup" : "Problem found"}</Badge>}>
            <ul className="divide-y divide-rule">
              {d.health.checks.map((c) => (
                <li key={c.key} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2.5">
                  <span className="w-44 shrink-0 text-sm font-semibold">{c.label}</span>
                  <Badge tone={tone(c.level)}>{word(c.level)}</Badge>
                  <span className="min-w-0 flex-1 basis-64 text-sm text-muted">{c.text}</span>
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted">To be told when the worker itself stops, point a free uptime monitor (for example UptimeRobot) at <code>/health/background</code> on your API address. It answers 200 while the worker runs and 503 when it stops.</p>
          </Section>
          <Section title="What happened lately">
            {d.log.length === 0 ? <Empty title="Nothing yet">Cookies sorted, notices drafted and summaries sent show up here.</Empty> : (
              <ul className="divide-y divide-rule">
                {d.log.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm"><span>{l.detail}</span><span className="text-muted">{fmtDateTime(l.at)}</span></li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
