import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Notice, PageHeader, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan, useOrg } from "../lib/hooks";
import { NextActions, ReportHeader, ScoreCard, type NextAction, type Verdict } from "../components/dpdp-score";
import "./dpdp-report.css";
import { ScoreNote } from "../components/help";

type Status = "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE";
type Check = { code: string; area: string; title: string; ref: string; status: Status; summary: string; details: string[]; fix: string; manual?: boolean; note?: string; confirmedAt?: string | null };
export type DpdpSettings = {
  contactName: string; contactRole: "DPO" | "CONTACT"; contactEmail: string; contactPhone: string; contactAddress: string; grievanceUrl: string; grievanceDays: number;
  isSdf: boolean; thirdSchedule: "NONE" | "ECOMMERCE" | "GAMING" | "SOCIAL"; children: "NO" | "POSSIBLE" | "YES"; disabilityGuardians: boolean; exemptions: string[];
  guardianLinkDays: number; guardianReview: boolean; saved?: boolean; attestations?: unknown;
};
type Readiness = { score: number | null; verdict: Verdict; daysLeft: number; dates: Record<string, string>; counts: Record<Status, number>; checks: Check[]; actions: NextAction[]; history: { day: string; score: number }[] };

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const TONE: Record<Status, "notary" | "caution" | "danger" | "neutral"> = { PASS: "notary", WARN: "caution", FAIL: "danger", NOT_APPLICABLE: "neutral" };
const WORD: Record<Status, string> = { PASS: "Done", WARN: "To do", FAIL: "Missing", NOT_APPLICABLE: "Not applicable" };
const FIX: Record<string, [string, string]> = {
  "dpdp-notice": ["dpdp/notice", "Open notices"], "dpdp-retention": ["dpdp/retention", "Open retention"], "dpdp-guardians": ["dpdp/guardians", "Open parental consent"],
  "dpdp-consent-managers": ["dpdp/consent-managers", "Open Consent Managers"],
  "dpdp-settings": ["dpdp#profile", "Edit profile"], dsr: ["dsr", "Open requests"], breaches: ["breaches", "Open breaches"], "vendor-risk": ["vendor-risk", "Open vendor risk"],
};

export function Panel({ title, description, actions, children, id }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="flex flex-col gap-4 rounded-xl border border-rule bg-surface p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <div className="mt-0.5 max-w-prose text-sm text-muted">{description}</div>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function TextArea({ label, value, onChange, rows = 3, hint, maxLength, dir }: { label: string; value: string; onChange: (v: string) => void; rows?: number; hint?: string; maxLength?: number; dir?: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-semibold">{label}</span>
      <textarea dir={dir} className="rounded-lg border border-rule bg-surface px-3 py-2 text-sm" rows={rows} value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="text-muted">{hint}</span>}
    </label>
  );
}

export function DpdpReadinessPage() {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const manage = can("compliance:manage");
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["dpdp-readiness", orgId], queryFn: () => api.get<Readiness>(`/organizations/${orgId}/dpdp/readiness`) });
  const settings = useQuery({ queryKey: ["dpdp-settings", orgId], queryFn: () => api.get<{ settings: DpdpSettings; orgName: string; fourthSchedule: Record<string, string> }>(`/organizations/${orgId}/dpdp/settings`) });
  const [s, setS] = useState<DpdpSettings | null>(null);
  useEffect(() => { if (settings.data) setS(settings.data.settings); }, [settings.data]);
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["dpdp-readiness", orgId] }), qc.invalidateQueries({ queryKey: ["dpdp-settings", orgId] })]);
  const save = useMutation({
    mutationFn: () => {
      const { saved: _s, attestations: _a, ...body } = s!;
      return api.request("PUT", `/organizations/${orgId}/dpdp/settings`, body);
    },
    onSuccess: async () => { await refresh(); setFlash({ tone: "success", text: "Profile saved." }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const attest = useMutation({
    mutationFn: (b: { code: string; done: boolean; note: string }) => api.post(`/organizations/${orgId}/dpdp/attestations`, b),
    onSuccess: refresh,
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const set = (p: Partial<DpdpSettings>) => s && setS({ ...s, ...p });
  const r = data.data;
  const org = useOrg(orgId).data;
  // Compare with the oldest point in the last 30 days (or the first ever), so the change means something.
  const prev = r && r.history.length > 1 ? (r.history.find((h) => Date.parse(h.day) >= Date.parse(r.history.at(-1)!.day) - 30 * 86_400_000 && h.day !== r.history.at(-1)!.day) ?? r.history[0]!) : null;
  const fixLink = (a: NextAction) => {
    const f = FIX[a.fix];
    if (f) return { to: `/o/${orgId}/${f[0]}`, label: f[1] };
    const c = r?.checks.find((x) => x.code === a.code);
    return c?.manual ? { to: `/o/${orgId}/dpdp#check-${c.code}`, label: "Confirm" } : null;
  };
  const areas = r ? [...new Set(r.checks.map((c) => c.area))] : [];

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader title="DPDP readiness report" org={org?.name ?? ""} />
      <div className="no-print">
        <PageHeader title="DPDP readiness">
          India's Digital Personal Data Protection Act, 2023 and the DPDP Rules, 2025. The main duties apply from 13 May 2027. ANTIMORA checks what it can see
          and lists the rest for you to confirm. This is a working checklist, not legal advice.
        </PageHeader>
        <div className="-mt-2 mb-6"><ScoreNote orgId={orgId} current="readiness" /></div>
        <div className="-mt-4 flex flex-wrap gap-2">
          <Button variant="secondary" disabled={!r} onClick={() => window.print()}>Download report (PDF)</Button>
          <Link to={`/o/${orgId}/dpdp/scan`} className="inline-flex items-center rounded-lg px-3 text-sm font-semibold text-notary underline-offset-2 hover:underline">Scan a website</Link>
        </div>
      </div>
      {data.isError && <Notice tone="error">{errorText(data.error)}</Notice>}
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {r && (
        <div className="grid gap-4 sm:grid-cols-3">
          <ScoreCard score={r.score} verdict={r.verdict} previous={prev} label="DPDP readiness score" />
          <div className="rounded-xl border border-rule bg-surface p-5">
            <p className="text-sm text-muted">Days until 13 May 2027</p>
            <p className="mt-1 text-4xl font-bold tabular-nums">{r.daysLeft > 0 ? r.daysLeft : "In force"}</p>
            <p className="mt-1 text-sm text-muted">When notice, consent, rights, breach and children’s duties apply.</p>
          </div>
          <div className="flex flex-col gap-2 rounded-xl border border-rule bg-surface p-5 text-sm">
            <p className="text-sm text-muted">Checks</p>
            <div className="flex flex-wrap gap-2"><Badge tone="good">{r.counts.PASS} done</Badge><Badge tone="caution">{r.counts.WARN} to do</Badge><Badge tone="danger">{r.counts.FAIL} missing</Badge></div>
            {r.counts.NOT_APPLICABLE > 0 && <p className="text-xs text-muted">{r.counts.NOT_APPLICABLE} don’t apply to you and aren’t scored.</p>}
          </div>
        </div>
      )}

      {r && (
        <Panel title="Next actions" description="What to do first: missing items before unconfirmed ones, and the duties with the biggest legal risk first.">
          <NextActions actions={r.actions} fixLink={fixLink} empty="Nothing open. Keep confirming the manual items as things change." />
        </Panel>
      )}

      {r && areas.map((area) => (
        <Panel key={area} title={area}>
          <ul className="flex flex-col divide-y divide-rule">
            {r.checks.filter((c) => c.area === area).map((c) => (
              <CheckRow key={c.code} c={c} orgId={orgId} manage={manage} onAttest={(done, note) => attest.mutate({ code: c.code, done, note })} busy={attest.isPending} />
            ))}
          </ul>
        </Panel>
      ))}

      {s && (
        <div className="no-print"><Panel id="profile" title="Your DPDP profile" description="Used by the checklist, printed on your notices, and used for parental consent.">
          <fieldset disabled={!manage} className="grid gap-4 md:grid-cols-2">
            <TextField label="Contact person or DPO" value={s.contactName} maxLength={200} onChange={(e) => set({ contactName: e.target.value })} hint="Answers people's questions about their personal data (Rule 9)" />
            <SelectField label="Role" value={s.contactRole} onChange={(e) => set({ contactRole: e.target.value as DpdpSettings["contactRole"] })}>
              <option value="CONTACT">Contact person</option><option value="DPO">Data Protection Officer</option>
            </SelectField>
            <TextField label="Email" type="email" value={s.contactEmail} maxLength={254} onChange={(e) => set({ contactEmail: e.target.value })} />
            <TextField label="Phone" value={s.contactPhone} maxLength={40} onChange={(e) => set({ contactPhone: e.target.value })} />
            <TextField label="Address" value={s.contactAddress} maxLength={500} onChange={(e) => set({ contactAddress: e.target.value })} className="md:col-span-2" />
            <TextField label="Grievance page" value={s.grievanceUrl} maxLength={500} placeholder="https://" onChange={(e) => set({ grievanceUrl: e.target.value })} hint="Where people raise a grievance; your privacy request portal works" />
            <TextField label="Grievances answered within (days)" type="number" min={1} max={90} value={s.grievanceDays} onChange={(e) => set({ grievanceDays: Math.min(90, Math.max(1, Number(e.target.value) || 1)) })} hint="At most 90 days (Rule 14(3))" />
            <SelectField label="Third Schedule class (Rule 8)" value={s.thirdSchedule} onChange={(e) => set({ thirdSchedule: e.target.value as DpdpSettings["thirdSchedule"] })}>
              <option value="NONE">None of these</option>
              <option value="ECOMMERCE">E-commerce, 2 crore+ registered users in India</option>
              <option value="GAMING">Online gaming, 50 lakh+ registered users in India</option>
              <option value="SOCIAL">Social media, 2 crore+ registered users in India</option>
            </SelectField>
            <SelectField label="Do children (under 18) use your services?" value={s.children} onChange={(e) => set({ children: e.target.value as DpdpSettings["children"] })}>
              <option value="NO">No</option><option value="POSSIBLE">Possibly</option><option value="YES">Yes</option>
            </SelectField>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={s.isSdf} onChange={(e) => set({ isSdf: e.target.checked })} />
              <span>We are notified as a <strong>Significant Data Fiduciary</strong> (section 10): adds the DPO, auditor, yearly DPIA and audit items.</span></label>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={s.disabilityGuardians} onChange={(e) => set({ disabilityGuardians: e.target.checked })} />
              <span>We serve <strong>persons with disability who have a lawful guardian</strong> (Rule 11).</span></label>
            <TextField label="Parent link valid for (days)" type="number" min={1} max={30} value={s.guardianLinkDays} onChange={(e) => set({ guardianLinkDays: Math.min(30, Math.max(1, Number(e.target.value) || 7)) })} />
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={s.guardianReview} onChange={(e) => set({ guardianReview: e.target.checked })} />
              <span>A person on our team reviews the identity details parents give before consent counts. Recommended; guardianship orders are always reviewed.</span></label>
            <fieldset className="md:col-span-2">
              <legend className="mb-2 text-sm font-semibold">Fourth Schedule exemptions you rely on (Rule 12)</legend>
              <div className="grid gap-2">
                {Object.entries(settings.data?.fourthSchedule ?? {}).map(([code, text]) => (
                  <label key={code} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={s.exemptions.includes(code)}
                      onChange={(e) => set({ exemptions: e.target.checked ? [...s.exemptions, code] : s.exemptions.filter((x) => x !== code) })} />
                    <span><strong>{code}</strong> {text}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </fieldset>
          {manage && <div><Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save profile"}</Button></div>}
        </Panel></div>
      )}
    </div>
  );
}

function CheckRow({ c, orgId, manage, onAttest, busy }: { c: Check; orgId: string; manage: boolean; onAttest: (done: boolean, note: string) => void; busy: boolean }) {
  const [note, setNote] = useState(c.note ?? "");
  const [open, setOpen] = useState(false);
  const fix = FIX[c.fix];
  return (
    <li id={`check-${c.code}`} className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{c.title} <span className="text-xs font-normal text-muted">{c.ref}</span></p>
          <p className="text-sm text-muted">{c.summary}</p>
          {c.details.length > 0 && <ul className="mt-1 list-disc pl-5 text-sm text-muted">{c.details.map((d) => <li key={d}>{d}</li>)}</ul>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge tone={TONE[c.status]}>{WORD[c.status]}</Badge>
          {fix && c.status !== "PASS" && c.status !== "NOT_APPLICABLE" && <Link className="text-sm font-semibold text-notary underline" to={`/o/${orgId}/${fix[0]}`}>{fix[1]}</Link>}
          {c.manual && manage && <Button variant="secondary" onClick={() => setOpen(!open)}>{c.status === "PASS" ? "Change" : "Confirm"}</Button>}
        </div>
      </div>
      {open && c.manual && (
        <div className="flex flex-wrap items-end gap-2">
          <TextField label="How (optional)" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} className="min-w-64 flex-1" />
          <Button disabled={busy} onClick={() => { onAttest(true, note); setOpen(false); }}>Mark done</Button>
          {c.status === "PASS" && <Button variant="danger" disabled={busy} onClick={() => { onAttest(false, note); setOpen(false); }}>Mark not done</Button>}
        </div>
      )}
    </li>
  );
}
