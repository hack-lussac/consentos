import { useState } from "react";
import { VendorChecklist } from "../components/VendorChecklist";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, Table, TextField } from "../components/ui";
import { VendorImport } from "../components/VendorImport";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { fmtDate } from "../lib/format";

type Level = "LOW" | "MEDIUM" | "HIGH";
type Vendor = {
  id: string; name: string; role: "PROCESSOR" | "RECIPIENT" | "JOINT"; service: string; website: string; country: string; dataTypes: string[]; contactName: string; contactEmail: string;
  owner: string | null; ownerName: string | null; status: "ACTIVE" | "UNDER_REVIEW" | "OFFBOARDED"; agreementStatus: "NONE" | "REQUESTED" | "SIGNED"; agreementSignedAt: string | null; agreementExpiresAt: string | null;
  securityReview: "NOT_DONE" | "PASSED" | "ISSUES"; lastReviewedAt: string | null; reviewEveryMonths: number; nextReviewAt: string | null; notes: string; source: string;
  risk: { level: Level; score: number; issues: string[] };
};
type List = { data: Vendor[]; summary: { total: number; high: number; noAgreement: number; expiring: number; overseas: number; reviewDue: number } };
type Suggestion = { name: string; country: string; role: string; source: "RECORDS" | "COOKIES"; why: string; dataTypes: string[] };

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const ROLE: Record<string, string> = { PROCESSOR: "Processes data for us", RECIPIENT: "Receives data from us", JOINT: "Decides with us (joint)" };
const STATUS: Record<string, string> = { ACTIVE: "Active", UNDER_REVIEW: "Under review", OFFBOARDED: "Stopped using" };
const AGREEMENT: Record<string, string> = { NONE: "No agreement", REQUESTED: "Requested", SIGNED: "Signed" };
const SECURITY: Record<string, string> = { NOT_DONE: "Not reviewed", PASSED: "Passed", ISSUES: "Problems found" };
const tone = (l: Level) => (l === "HIGH" ? "danger" : l === "MEDIUM" ? "caution" : "neutral");
const LEVEL: Record<Level, string> = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" };

export function VendorsPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Vendor | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [filter, setFilter] = useState("active");
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const q = useQuery({ queryKey: ["vendors", orgId], queryFn: () => api.get<List>(`/organizations/${orgId}/vendors`) });
  const sugg = useQuery({ queryKey: ["vendor-suggestions", orgId], queryFn: () => api.get<{ data: Suggestion[] }>(`/organizations/${orgId}/vendors/suggestions`), enabled: manage });
  const refresh = () => Promise.all(["vendors", "vendor-suggestions"].map((k) => qc.invalidateQueries({ queryKey: [k, orgId] })));
  const review = useMutation({
    mutationFn: (v: { id: string; result: "PASSED" | "ISSUES" }) => api.post(`/organizations/${orgId}/vendors/${v.id}/reviewed`, { result: v.result }),
    onSuccess: refresh, onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/organizations/${orgId}/vendors/${id}`), onSuccess: refresh, onError: (e) => setFlash({ tone: "error", text: errorText(e) }) });
  const csv = async () => {
    try {
      const blob = await api.getBlob(`/organizations/${orgId}/vendors.csv`);
      const url = URL.createObjectURL(blob); const el = document.createElement("a"); el.href = url; el.download = "vendor-register.csv"; el.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setFlash({ tone: "error", text: errorText(e) }); }
  };

  const all = q.data?.data ?? [];
  const rows = all.filter((v) => (filter === "active" ? v.status !== "OFFBOARDED" : filter === "high" ? v.status !== "OFFBOARDED" && v.risk.level === "HIGH" : filter === "stopped" ? v.status === "OFFBOARDED" : true));
  const s = q.data?.summary;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Vendors">
        Every company that handles personal data for you. Keep the agreement, the security check and the renewal dates in one place. ANTIMORA emails the owner a month before an agreement ends and when a yearly review is due.
      </PageHeader>
      <p className="-mt-3 text-sm"><Link to={`/o/${orgId}/vendor-risk-report`} className="underline">Open the vendor risk report</Link></p>
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {q.isError && <Notice tone="error">{errorText(q.error)}</Notice>}
      {s && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[["Vendors", s.total, false], ["High risk", s.high, s.high > 0], ["No signed agreement", s.noAgreement, s.noAgreement > 0], ["Agreement ending soon", s.expiring, s.expiring > 0], ["Outside India", s.overseas, false]].map(([label, n, warn]) => (
            <div key={String(label)} className="rounded-xl border border-rule bg-surface p-4">
              <div className={`text-2xl font-semibold ${warn ? "text-danger" : ""}`}>{String(n)}</div>
              <div className="text-sm text-muted">{String(label)}</div>
            </div>
          ))}
        </div>
      )}
      {manage && !!sugg.data?.data.length && editing === null && <Suggestions orgId={orgId} items={sugg.data.data} onDone={(n) => { setFlash({ tone: "success", text: `${n} vendor${n === 1 ? "" : "s"} added. Fill in the agreement and security details for each.` }); void refresh(); }} onError={(t) => setFlash({ tone: "error", text: t })} />}
      {manage && importing && <VendorImport orgId={orgId} onClose={() => setImporting(false)} onDone={() => void refresh()} />}
      {editing && editing !== "new" && <VendorChecklist key={`c-${editing.id}`} orgId={orgId} vendorId={editing.id} defaultEmail={editing.contactEmail ?? ""} manage={manage} />}
      {editing && <VendorForm key={editing === "new" ? "new" : editing.id} orgId={orgId} vendor={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }} />}
      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="active">Vendors we use</option><option value="high">High risk</option><option value="stopped">Stopped using</option><option value="all">Everything</option></SelectField>
        {manage && editing === null && <Button onClick={() => setEditing("new")}>Add a vendor</Button>}
        <Button variant="secondary" onClick={() => void csv()}>Download (CSV)</Button>
        {manage && !importing && editing === null && <Button variant="secondary" onClick={() => setImporting(true)}>Import (CSV)</Button>}
      </div>
      {q.data && !rows.length && <Empty title="No vendors here">List every company that gets, stores or processes personal data for you: your payment provider, email tool, cloud host, analytics. {manage ? "Add one, or import the ones ANTIMORA already found." : ""}</Empty>}
      {rows.length > 0 && (
        <Table head={["Vendor", "What they do", "Agreement", "Security", "Next review", "Risk", ""]} caption="Vendor register">
          {rows.map((v) => (
            <tr key={v.id}>
              <td>
                <div className="font-semibold"><Link to={`/o/${orgId}/vendors/${v.id}`} className="underline decoration-rule underline-offset-2 hover:decoration-notary">{v.name}</Link></div>
                <div className="text-xs text-muted">{ROLE[v.role]}{v.country ? ` · ${v.country}` : ""}{v.ownerName ? ` · owner ${v.ownerName}` : ""}</div>
                {v.status !== "ACTIVE" && <Badge>{STATUS[v.status]}</Badge>}
              </td>
              <td className="max-w-xs text-sm">{v.service || <span className="text-muted">Not described</span>}{v.dataTypes.length > 0 && <div className="mt-1 text-xs text-muted">{v.dataTypes.slice(0, 5).join(", ")}{v.dataTypes.length > 5 ? "…" : ""}</div>}</td>
              <td className="text-sm">{AGREEMENT[v.agreementStatus]}{v.agreementExpiresAt && <div className="text-xs text-muted">ends {fmtDate(v.agreementExpiresAt)}</div>}</td>
              <td className="text-sm">{SECURITY[v.securityReview]}{v.lastReviewedAt && <div className="text-xs text-muted">on {fmtDate(v.lastReviewedAt)}</div>}</td>
              <td className="text-sm">{v.nextReviewAt ? fmtDate(v.nextReviewAt) : <span className="text-muted">Not set</span>}</td>
              <td>
                <Badge tone={tone(v.risk.level)}>{LEVEL[v.risk.level]}</Badge>
                {v.risk.issues.length > 0 && <ul className="mt-1 max-w-[16rem] list-disc pl-4 text-xs text-muted">{v.risk.issues.slice(0, 3).map((i) => <li key={i}>{i}</li>)}</ul>}
              </td>
              <td className="text-right">
                {manage && (
                  <div className="flex flex-col items-end gap-1.5">
                    <Button variant="secondary" onClick={() => setEditing(v)}>Edit</Button>
                    {v.status !== "OFFBOARDED" && <Button variant="quiet" disabled={review.isPending} onClick={() => review.mutate({ id: v.id, result: "PASSED" })}>Mark reviewed</Button>}
                    <Button variant="quiet" disabled={remove.isPending} onClick={() => { if (window.confirm(`Remove ${v.name} from the register?`)) remove.mutate(v.id); }}>Remove</Button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

function Suggestions({ orgId, items, onDone, onError }: { orgId: string; items: Suggestion[]; onDone: (n: number) => void; onError: (t: string) => void }) {
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const sel = picked ?? new Set(items.map((i) => i.name));
  const go = useMutation({ mutationFn: () => api.post<{ added: number }>(`/organizations/${orgId}/vendors/import`, { names: [...sel] }), onSuccess: (r) => onDone(r.added), onError: (e) => onError(errorText(e)) });
  const toggle = (n: string) => { const s = new Set(sel); if (s.has(n)) s.delete(n); else s.add(n); setPicked(s); };
  return (
    <Section title="Vendors ANTIMORA already found" description="These are named in your data list or set cookies on your websites, but are not in the register yet.">
      <ul className="flex flex-col gap-2">
        {items.slice(0, 12).map((i) => (
          <li key={i.name} className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-1" aria-label={`Add ${i.name}`} checked={sel.has(i.name)} onChange={() => toggle(i.name)} />
            <span><strong>{i.name}</strong> <span className="text-muted">{i.why}</span></span>
          </li>
        ))}
      </ul>
      {items.length > 12 && <p className="text-xs text-muted">And {items.length - 12} more. Add these first, then come back.</p>}
      <div><Button disabled={!sel.size || go.isPending} onClick={() => go.mutate()}>Add {sel.size} to the register</Button></div>
    </Section>
  );
}

function VendorForm({ orgId, vendor, onClose, onSaved }: { orgId: string; vendor: Vendor | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: vendor?.name ?? "", role: vendor?.role ?? "PROCESSOR", service: vendor?.service ?? "", website: vendor?.website ?? "", country: vendor?.country ?? "India", dataTypes: (vendor?.dataTypes ?? []).join(", "),
    contactName: vendor?.contactName ?? "", contactEmail: vendor?.contactEmail ?? "", owner: vendor?.owner ?? "", status: vendor?.status ?? "ACTIVE",
    agreementStatus: vendor?.agreementStatus ?? "NONE", agreementSignedAt: vendor?.agreementSignedAt ?? "", agreementExpiresAt: vendor?.agreementExpiresAt ?? "",
    securityReview: vendor?.securityReview ?? "NOT_DONE", lastReviewedAt: vendor?.lastReviewedAt ?? "", reviewEveryMonths: String(vendor?.reviewEveryMonths ?? 12), notes: vendor?.notes ?? "",
  });
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const members = useQuery({ queryKey: ["members-lite", orgId], queryFn: () => api.get<{ data: { userId: string; displayName: string | null; email?: string }[] }>(`/organizations/${orgId}/members`).then((r) => r.data).catch(() => []) });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(), role: f.role, service: f.service, website: f.website, country: f.country, dataTypes: f.dataTypes.split(",").map((x) => x.trim()).filter(Boolean),
        contactName: f.contactName, contactEmail: f.contactEmail, owner: f.owner || null, status: f.status, agreementStatus: f.agreementStatus,
        agreementSignedAt: f.agreementSignedAt || null, agreementExpiresAt: f.agreementExpiresAt || null, securityReview: f.securityReview, lastReviewedAt: f.lastReviewedAt || null,
        reviewEveryMonths: Math.min(60, Math.max(1, Number(f.reviewEveryMonths) || 12)), notes: f.notes,
      };
      return vendor ? api.patch(`/organizations/${orgId}/vendors/${vendor.id}`, body) : api.post(`/organizations/${orgId}/vendors`, body);
    },
    onSuccess: onSaved, onError: (e) => setErr(errorText(e)),
  });
  return (
    <Section title={vendor ? `Edit ${vendor.name}` : "Add a vendor"} description="Only what you know now is needed. The register shows what is still missing.">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <TextField label="Vendor name" value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={120} />
        <SelectField label="Their role" value={f.role} onChange={(e) => set("role", e.target.value)}>{Object.entries(ROLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
        <TextField label="Country where data is kept" value={f.country} onChange={(e) => set("country", e.target.value)} maxLength={60} />
        <TextField label="What they do for you" value={f.service} onChange={(e) => set("service", e.target.value)} placeholder="Takes card payments" maxLength={400} className="sm:col-span-2" />
        <TextField label="Website" value={f.website} onChange={(e) => set("website", e.target.value)} maxLength={300} />
        <TextField label="Personal data they get (separate with commas)" value={f.dataTypes} onChange={(e) => set("dataTypes", e.target.value)} placeholder="Name, email, card number" className="sm:col-span-3" />
        <SelectField label="Agreement" value={f.agreementStatus} onChange={(e) => set("agreementStatus", e.target.value)}>{Object.entries(AGREEMENT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
        <TextField label="Signed on" type="date" value={f.agreementSignedAt} onChange={(e) => set("agreementSignedAt", e.target.value)} />
        <TextField label="Ends on" type="date" value={f.agreementExpiresAt} onChange={(e) => set("agreementExpiresAt", e.target.value)} hint="You get an email 30 days before." />
        <SelectField label="Security check" value={f.securityReview} onChange={(e) => set("securityReview", e.target.value)}>{Object.entries(SECURITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
        <TextField label="Last reviewed on" type="date" value={f.lastReviewedAt} onChange={(e) => set("lastReviewedAt", e.target.value)} />
        <TextField label="Review every (months)" type="number" min={1} max={60} value={f.reviewEveryMonths} onChange={(e) => set("reviewEveryMonths", e.target.value)} />
        <SelectField label="Who looks after this vendor" value={f.owner} onChange={(e) => set("owner", e.target.value)}><option value="">Nobody yet</option>{members.data?.map((m) => <option key={m.userId} value={m.userId}>{m.displayName ?? m.email ?? m.userId}</option>)}</SelectField>
        <TextField label="Contact at the vendor" value={f.contactName} onChange={(e) => set("contactName", e.target.value)} maxLength={120} />
        <TextField label="Contact email" type="email" value={f.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} maxLength={254} />
        <SelectField label="Status" value={f.status} onChange={(e) => set("status", e.target.value)}>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
        <TextField label="Notes" value={f.notes} onChange={(e) => set("notes", e.target.value)} maxLength={2000} className="sm:col-span-2" />
      </div>
      {err && <Notice tone="error">{err}</Notice>}
      <div className="flex gap-2"><Button disabled={save.isPending || !f.name.trim()} onClick={() => save.mutate()}>Save vendor</Button><Button variant="quiet" onClick={onClose}>Cancel</Button></div>
    </Section>
  );
}
