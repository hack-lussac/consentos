import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { Loading } from "../components/Loading";
import { Badge, Button, Notice, PageHeader, Section, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { TextArea } from "./dpdp-readiness";

interface Settings {
  slug: string; enabled: boolean; headline: string; about: string; contactEmail: string; officerName: string; rightsWebsiteId: string | null; updatedAt: string | null;
  vendors: { id: string; name: string; service: string; country: string; offboarded: boolean; picked: boolean }[];
  documents: { id: string; title: string; category: string; expired: boolean; archived: boolean; picked: boolean }[];
  websites: { id: string; name: string }[];
}
const message = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached. Check your connection and try again.");

function Editor({ orgId, s }: { orgId: string; s: Settings }) {
  const qc = useQueryClient();
  const manage = useCan(orgId)("compliance:manage");
  const [f, setF] = useState({ enabled: s.enabled, headline: s.headline, about: s.about, contactEmail: s.contactEmail, officerName: s.officerName, rightsWebsiteId: s.rightsWebsiteId ?? "" });
  const [vendors, setVendors] = useState(new Set(s.vendors.filter((v) => v.picked).map((v) => v.id)));
  const [docs, setDocs] = useState(new Set(s.documents.filter((d) => d.picked).map((d) => d.id)));
  const [ok, setOk] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const toggle = (set: Set<string>, id: string, fn: (n: Set<string>) => void) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); fn(n); setOk(null); };
  const url = `${window.location.origin}/trust/${s.slug}`;
  const save = useMutation({
    mutationFn: () => api.put("/organizations/" + orgId + "/trust-center", { ...f, rightsWebsiteId: f.rightsWebsiteId || null, vendorIds: [...vendors], documentIds: [...docs] }),
    onSuccess: () => { setOk(f.enabled ? "Saved. Your Trust Center is live." : "Saved. Your Trust Center is switched off and not visible to anyone."); setErr(null); void qc.invalidateQueries({ queryKey: ["trust", orgId] }); },
    onError: (e) => { setOk(null); setErr(message(e)); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); setErr(null); save.mutate(); };
  return (
    <form onSubmit={submit} className="flex flex-col gap-8">
      {err && <Notice tone="error">{err}</Notice>}
      {ok && <Notice tone="success">{ok}</Notice>}
      <Section title="Publish" description="Anyone with the link can read the page. It shows only what you tick below, and never any personal data.">
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-4 w-4" disabled={!manage} checked={f.enabled} onChange={(e) => { setF({ ...f, enabled: e.target.checked }); setOk(null); }} />Show my Trust Center to the public</label>
        <p className="text-sm">Address: {f.enabled && s.updatedAt ? <a className="font-semibold text-brand underline" href={url} target="_blank" rel="noreferrer">{url}</a> : <span className="text-muted">{url} (live after you publish and save)</span>}</p>
      </Section>
      <Section title="What you say">
        <TextField label="Headline" value={f.headline} onChange={(e) => setF({ ...f, headline: e.target.value })} disabled={!manage} />
        <TextArea label="About how you protect data" value={f.about} onChange={(t) => setF({ ...f, about: t })} rows={5} />
        <div className="grid gap-3 md:grid-cols-2">
          <TextField label="Privacy contact email" type="email" value={f.contactEmail} onChange={(e) => setF({ ...f, contactEmail: e.target.value })} disabled={!manage} />
          <TextField label="Privacy officer or grievance officer name" value={f.officerName} onChange={(e) => setF({ ...f, officerName: e.target.value })} disabled={!manage} />
        </div>
        <SelectField label="Link to the privacy request form of" value={f.rightsWebsiteId} onChange={(e) => { setF({ ...f, rightsWebsiteId: e.target.value }); setOk(null); }} disabled={!manage}>
          <option value="">No request link</option>
          {s.websites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </SelectField>
      </Section>
      <Section title="Documents to share" description="Visitors can download these. Expired and archived documents are hidden automatically. Add files in Documents first.">
        {!s.documents.length ? <p className="text-sm text-muted">No documents yet.</p> : (
          <ul className="flex flex-col gap-2">
            {s.documents.filter((d) => !d.archived).map((d) => (
              <li key={d.id}><label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-4 w-4" disabled={!manage} checked={docs.has(d.id)} onChange={() => toggle(docs, d.id, setDocs)} />{d.title}{d.expired && <Badge tone="danger">Expired, hidden</Badge>}</label></li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Vendors to list" description="Companies that handle personal data for you. Choose only the ones you are happy to name.">
        {!s.vendors.length ? <p className="text-sm text-muted">No vendors yet.</p> : (
          <ul className="flex flex-col gap-2">
            {s.vendors.filter((v) => !v.offboarded).map((v) => (
              <li key={v.id}><label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-4 w-4" disabled={!manage} checked={vendors.has(v.id)} onChange={() => toggle(vendors, v.id, setVendors)} />{v.name}<span className="text-xs text-muted">{[v.service, v.country].filter(Boolean).join(" · ")}</span></label></li>
            ))}
          </ul>
        )}
      </Section>
      {manage && <div><Button type="submit" disabled={save.isPending}>Save Trust Center</Button></div>}
    </form>
  );
}

export function TrustCenterPage() {
  const { orgId = "" } = useParams();
  const q = useQuery({ queryKey: ["trust", orgId], queryFn: () => api.get<Settings>(`/organizations/${orgId}/trust-center`) });
  return (
    <>
      <PageHeader title="Trust Center" />
      {q.isLoading ? <Loading /> : q.isError || !q.data ? <Notice tone="error">{message(q.error)}</Notice> : <Editor key={q.data.updatedAt ?? "new"} orgId={orgId} s={q.data} />}
    </>
  );
}
