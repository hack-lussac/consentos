import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Loading } from "../components/Loading";
import { Badge, Button, Empty, Notice, PageHeader, Section, Table, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { TextArea } from "./dpdp-readiness";

interface Client { id: string; name: string; slug: string; role: string; roleName: string; region: string; access: "ok" | "limited" | "locked"; note?: string; score: number | null; scoreDay: string | null; scoreChange: number | null; openRequests: number | null; overdueRequests: number | null; openBreaches: number | null; expiredDocuments: number | null; expiringDocuments: number | null; needsAttention: boolean; reasons: string[] }
export interface Brand { agencyName: string; contactEmail: string; website: string; footerText: string; showOnReports: boolean; logoDataUrl: string | null }

const message = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached. Check your connection and try again.");
const MAX_LOGO = 60 * 1024;

/** The signed-in person's agency profile, if they made one. Used to brand the reports they print. */
export function useAgencyBrand() {
  return useQuery({ queryKey: ["consultant", "profile"], queryFn: () => api.get<{ profile: Brand | null }>("/consultant/profile").then((r) => r.profile), staleTime: 5 * 60_000, retry: false });
}

/** "Prepared by <agency>" block for the top of a printed report. Shows nothing without a profile, or when it is switched off. */
export function AgencyBrand() {
  const { data } = useAgencyBrand();
  if (!data || !data.showOnReports) return null;
  return (
    <div className="flex items-center gap-4 border-b border-rule pb-4" data-testid="agency-brand">
      {data.logoDataUrl && <img src={data.logoDataUrl} alt={`${data.agencyName} logo`} className="max-h-14 max-w-[10rem] object-contain" />}
      <div className="text-sm">
        <p className="font-semibold">Prepared by {data.agencyName}</p>
        <p className="text-muted">{[data.contactEmail, data.website].filter(Boolean).join(" · ")}</p>
      </div>
    </div>
  );
}

/** Footer line for the end of a printed report. */
export function AgencyFooter() {
  const { data } = useAgencyBrand();
  if (!data || !data.showOnReports || !data.footerText) return null;
  return <p className="border-t border-rule pt-3 text-xs text-muted">{data.footerText}</p>;
}

function Trend({ c }: { c: Client }) {
  if (c.score === null) return <span className="text-muted">No score yet</span>;
  const ch = c.scoreChange;
  return <span><b className="text-base">{c.score}</b>{ch ? <span className={ch > 0 ? "ml-1 text-xs text-ok" : "ml-1 text-xs text-danger"}>{ch > 0 ? `+${ch}` : ch}</span> : null}<br /><span className="text-xs text-muted">as of {c.scoreDay}</span></span>;
}
const n = (v: number | null) => (v === null ? <span className="text-muted">-</span> : v);

function Clients() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["consultant", "clients"], queryFn: () => api.get<{ items: Client[] }>("/consultant/clients"), staleTime: 30_000 });
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState(false);
  const items = (q.data?.items ?? []).filter((c) => c.name.toLowerCase().includes(search.toLowerCase()) && (!only || c.needsAttention));
  const attention = (q.data?.items ?? []).filter((c) => c.needsAttention).length;
  return (
    <Section title="Your clients" description="Every company you belong to, with the figures your role lets you see. To add a client, ask them to invite you under Access and domains > People."
      actions={<Button variant="secondary" onClick={() => void api.get("/consultant/clients?fresh=1").then(() => qc.invalidateQueries({ queryKey: ["consultant", "clients"] }))}>Refresh</Button>}>
      {q.isLoading ? <Loading /> : q.isError ? <Notice tone="error">{message(q.error)}</Notice> : !q.data?.items.length ? <Empty title="No clients yet">Companies that invite you will appear here.</Empty> : (
        <>
          {attention > 0 && <Notice tone="warning">{attention} of {q.data.items.length} {attention === 1 ? "client needs" : "clients need"} attention. They are listed first.</Notice>}
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[14rem] flex-1"><TextField label="Find a client" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={only} onChange={(e) => setOnly(e.target.checked)} />Only those needing attention</label>
          </div>
          <Table caption="Clients" head={["Client", "Readiness", "Open requests", "Overdue", "Open breaches", "Documents", "Needs attention", ""]}>
            {items.map((c) => (
              <tr key={c.id}>
                <td><span className="font-medium">{c.name}</span><br /><span className="text-xs text-muted">{c.roleName} · {c.region.toUpperCase()}</span></td>
                <td><Trend c={c} /></td>
                <td>{n(c.openRequests)}</td>
                <td>{c.overdueRequests ? <Badge tone="danger">{c.overdueRequests}</Badge> : n(c.overdueRequests)}</td>
                <td>{c.openBreaches ? <Badge tone="danger">{c.openBreaches}</Badge> : n(c.openBreaches)}</td>
                <td>{c.expiredDocuments === null ? "-" : <>{c.expiredDocuments ? <Badge tone="danger">{c.expiredDocuments} expired</Badge> : null}{c.expiringDocuments ? <Badge tone="caution">{c.expiringDocuments} soon</Badge> : null}{!c.expiredDocuments && !c.expiringDocuments ? <span className="text-muted">OK</span> : null}</>}</td>
                <td className="max-w-[14rem] text-xs">{c.note ? <span className="text-muted">{c.note}</span> : c.reasons.length ? c.reasons.join(", ") : <span className="text-muted">Nothing urgent</span>}</td>
                <td className="text-right"><Link className="text-sm font-semibold text-brand underline" to={`/o/${c.id}`}>Open</Link></td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Section>
  );
}

function Profile() {
  const qc = useQueryClient();
  const q = useAgencyBrand();
  const [draft, setDraft] = useState<Partial<Brand> | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const cur = q.data ?? null;
  const v: Brand = { agencyName: "", contactEmail: "", website: "", footerText: "", showOnReports: true, logoDataUrl: null, ...(cur ?? {}), ...(draft ?? {}) };
  const set = (p: Partial<Brand>) => { setDraft({ ...(draft ?? {}), ...p }); setOk(null); };
  const save = useMutation({
    mutationFn: () => api.put<{ profile: Brand }>("/consultant/profile", { ...v, logoDataUrl: draft && "logoDataUrl" in draft ? draft.logoDataUrl : undefined }),
    onSuccess: () => { setOk("Saved. Your reports now carry this header."); setErr(null); setDraft(null); void qc.invalidateQueries({ queryKey: ["consultant", "profile"] }); },
    onError: (e) => { setOk(null); setErr(message(e)); },
  });
  const remove = useMutation({ mutationFn: () => api.request("DELETE", "/consultant/profile"), onSuccess: () => { setDraft(null); setOk("Agency profile removed."); void qc.invalidateQueries({ queryKey: ["consultant", "profile"] }); }, onError: (e) => setErr(message(e)) });
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!["image/png", "image/jpeg"].includes(f.type)) { setErr("Use a PNG or JPG logo."); return; }
    if (f.size > MAX_LOGO) { setErr("The logo must be smaller than 60 KB."); return; }
    const r = new FileReader();
    r.onload = () => { setErr(null); set({ logoDataUrl: String(r.result) }); };
    r.readAsDataURL(f);
  };
  const submit = (e: FormEvent) => { e.preventDefault(); setErr(null); save.mutate(); };
  if (q.isLoading) return <Loading />;
  return (
    <Section title="Agency profile and report branding" description="Reports you print or save as PDF (audit report, privacy request record, compliance and vendor reports) get a Prepared by header with your agency name and logo. Only you see this profile; it is not shared with clients.">
      {err && <Notice tone="error">{err}</Notice>}
      {ok && <Notice tone="success">{ok}</Notice>}
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        <TextField label="Agency name" value={v.agencyName} onChange={(e) => set({ agencyName: e.target.value })} required minLength={2} />
        <TextField label="Contact email" type="email" value={v.contactEmail} onChange={(e) => set({ contactEmail: e.target.value })} />
        <TextField label="Website (https://…)" value={v.website} onChange={(e) => set({ website: e.target.value })} />
        <label className="flex flex-col gap-1.5 text-sm"><span className="font-semibold">Logo (PNG or JPG, under 60 KB)</span><input type="file" accept="image/png,image/jpeg" onChange={(e) => pick(e.target.files?.[0])} /></label>
        <div className="md:col-span-2"><TextArea label="Footer line for the end of reports (optional)" value={v.footerText} onChange={(t) => set({ footerText: t })} rows={2} /></div>
        <label className="flex items-center gap-2 text-sm md:col-span-2"><input type="checkbox" className="h-4 w-4" checked={v.showOnReports} onChange={(e) => set({ showOnReports: e.target.checked })} />Show this on the reports I print</label>
        <div className="rounded-lg border border-rule p-3 md:col-span-2">
          <p className="mb-2 text-xs text-muted">Preview</p>
          <div className="flex items-center gap-4">
            {v.logoDataUrl && <img src={v.logoDataUrl} alt="" className="max-h-14 max-w-[10rem] object-contain" />}
            <div className="text-sm"><p className="font-semibold">Prepared by {v.agencyName || "your agency"}</p><p className="text-muted">{[v.contactEmail, v.website].filter(Boolean).join(" · ")}</p></div>
            {v.logoDataUrl && <Button type="button" variant="secondary" onClick={() => set({ logoDataUrl: null })}>Remove logo</Button>}
          </div>
        </div>
        <div className="flex gap-2 md:col-span-2">
          <Button type="submit" disabled={save.isPending}>Save profile</Button>
          {cur && <Button type="button" variant="secondary" disabled={remove.isPending} onClick={() => remove.mutate()}>Remove profile</Button>}
        </div>
      </form>
    </Section>
  );
}

export function ConsultantPage() {
  return (
    <>
      <PageHeader title="Clients" />
      <div className="flex flex-col gap-8"><Clients /><Profile /></div>
    </>
  );
}
