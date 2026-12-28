import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { Loading } from "../components/Loading";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, Table, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { TextArea } from "./dpdp-readiness";

interface Doc { id: string; title: string; category: string; description: string; linkType: string; linkId: string | null; linkName: string | null; expiresOn: string | null; remindDays: number; version: number; archived: boolean; fileName: string; size: number; by: string | null; updatedAt: string; daysLeft: number | null; state: "none" | "valid" | "expiring" | "expired" }
interface Version { version: number; fileName: string; size: number; sha256: string; scanEngine: string; scanNote: string; changeNote: string; uploadedAt: string; by: string | null }
interface List { items: Doc[]; summary: { total: number; expired: number; expiring: number } }

const CATEGORIES: Record<string, string> = { policy: "Policy", agreement: "Agreement or DPA", certificate: "Certificate", audit_evidence: "Audit evidence", notice: "Notice", other: "Other" };
const message = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached. Check your connection and try again.");
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const ACCEPT = ".pdf,.docx,.xlsx,.png,.jpg,.jpeg,.txt,.csv";

function StateBadge({ d }: { d: Doc }) {
  if (d.state === "expired") return <Badge tone="danger">Expired {d.expiresOn}</Badge>;
  if (d.state === "expiring") return <Badge tone="caution">{d.daysLeft === 0 ? "Expires today" : `${d.daysLeft} ${d.daysLeft === 1 ? "day" : "days"} left`}</Badge>;
  if (d.state === "valid") return <Badge tone="good">Valid to {d.expiresOn}</Badge>;
  return <Badge tone="neutral">No expiry</Badge>;
}

async function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function UploadForm({ orgId, linkType, linkId, onDone, onCancel }: { orgId: string; linkType: string; linkId: string | null; onDone: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("policy");
  const [description, setDescription] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const up = useMutation({
    mutationFn: () => {
      const f = new FormData();
      f.set("title", title); f.set("category", category); f.set("description", description); f.set("expiresOn", expiresOn);
      f.set("linkType", linkType); if (linkId) f.set("linkId", linkId);
      f.set("file", file!);
      return api.request("POST", `/organizations/${orgId}/documents`, f);
    },
    onSuccess: onDone,
    onError: (e) => setErr(message(e)),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); setErr(null); up.mutate(); };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border border-rule bg-paper/60 p-4">
      <h3 className="text-sm font-semibold">Upload a document</h3>
      {err && <Notice tone="error">{err}</Notice>}
      <TextField label="Title" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} />
      <div className="grid gap-3 md:grid-cols-2">
        <SelectField label="Type" value={category} onChange={(e) => setCategory(e.target.value)}>
          {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </SelectField>
        <TextField label="Expires on (optional)" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
      </div>
      <TextArea label="Notes (optional)" value={description} onChange={setDescription} rows={2} />
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-semibold">File (PDF, Word, Excel, image, text or CSV, up to 10 MB)</span>
        <input type="file" accept={ACCEPT} required onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <p className="text-xs text-muted">Every file is checked for viruses and risky content before it is saved. If an expiry date is set, you get emails as it gets close.</p>
      <div className="flex gap-2">
        <Button type="submit" disabled={up.isPending || !file}>{up.isPending ? "Checking and saving…" : "Upload"}</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function Detail({ orgId, doc, manage, onChanged }: { orgId: string; doc: Doc; manage: boolean; onChanged: () => void }) {
  const base = `/organizations/${orgId}/documents/${doc.id}`;
  const [note, setNote] = useState("");
  const [expiresOn, setExpiresOn] = useState(doc.expiresOn ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const v = useQuery({ queryKey: ["document", orgId, doc.id], queryFn: () => api.get<{ versions: Version[] }>(base) });
  const replace = useMutation({
    mutationFn: () => {
      const f = new FormData(); f.set("changeNote", note); f.set("expiresOn", expiresOn); f.set("file", file!);
      return api.request("POST", `${base}/versions`, f);
    },
    onSuccess: () => { setOk("New version saved. The earlier versions are kept."); setErr(null); setNote(""); setFile(null); void v.refetch(); onChanged(); },
    onError: (e) => { setOk(null); setErr(message(e)); },
  });
  const archive = useMutation({ mutationFn: () => api.patch(base, { archived: !doc.archived }), onSuccess: onChanged, onError: (e) => setErr(message(e)) });
  const get = async (version?: number, name?: string) => {
    try { await save(await api.getBlob(version ? `${base}/versions/${version}/download` : `${base}/download`), name ?? doc.fileName); } catch (e) { setErr(message(e)); }
  };
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-rule bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{doc.title}</h3>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void get()}>Download current</Button>
          {manage && <Button variant="secondary" disabled={archive.isPending} onClick={() => archive.mutate()}>{doc.archived ? "Restore" : "Archive"}</Button>}
        </div>
      </div>
      {err && <Notice tone="error">{err}</Notice>}
      {ok && <Notice tone="success">{ok}</Notice>}
      {doc.description && <p className="text-sm text-muted">{doc.description}</p>}
      {manage && !doc.archived && (
        <form onSubmit={(e) => { e.preventDefault(); setErr(null); replace.mutate(); }} className="grid gap-3 rounded-lg border border-rule bg-paper/60 p-3 md:grid-cols-2">
          <h4 className="text-sm font-semibold md:col-span-2">Replace with a new version</h4>
          <TextField label="What changed" value={note} onChange={(e) => setNote(e.target.value)} />
          <TextField label="New expiry date" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
          <label className="flex flex-col gap-1.5 text-sm md:col-span-2"><span className="font-semibold">New file</span>
            <input type="file" accept={ACCEPT} required onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          <div className="md:col-span-2"><Button type="submit" disabled={replace.isPending || !file}>{replace.isPending ? "Checking and saving…" : "Save new version"}</Button></div>
        </form>
      )}
      {v.isLoading ? <Loading /> : (
        <Table caption="Versions" head={["Version", "File", "When", "By", "Safety check", ""]}>
          {v.data?.versions.map((x) => (
            <tr key={x.version}>
              <td>v{x.version}{x.version === doc.version ? <span className="ml-1 text-xs text-muted">(current)</span> : null}</td>
              <td>{x.fileName}<br /><span className="text-xs text-muted">{size(x.size)} · {x.changeNote}</span></td>
              <td className="whitespace-nowrap">{new Date(x.uploadedAt).toLocaleString()}</td>
              <td>{x.by ?? "-"}</td>
              <td className="text-xs">{x.scanEngine === "clamav+built-in" ? "Antivirus and built-in checks" : "Built-in checks"}</td>
              <td className="text-right"><Button variant="secondary" onClick={() => void get(x.version, x.fileName)}>Download</Button></td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

/** The library, or the same list limited to one vendor or privacy request. */
export function DocumentLibrary({ orgId, linkType, linkId, title, description }: { orgId: string; linkType?: "vendor" | "privacy_request"; linkId?: string; title: string; description: string }) {
  const can = useCan(orgId);
  const manage = can("compliance:manage");
  const qc = useQueryClient();
  const [filter, setFilter] = useState("");
  const [category, setCategory] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const qs = new URLSearchParams();
  if (linkType && linkId) { qs.set("linkType", linkType); qs.set("linkId", linkId); }
  if (filter) qs.set("state", filter);
  if (category) qs.set("category", category);
  if (showArchived) qs.set("archived", "true");
  const key = ["documents", orgId, qs.toString()];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<List>(`/organizations/${orgId}/documents?${qs.toString()}`) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["documents", orgId] }); void qc.invalidateQueries({ queryKey: ["document", orgId] }); };
  const s = q.data?.summary;
  return (
    <Section title={title} description={description} actions={manage ? <Button onClick={() => setAdding(true)}>Upload document</Button> : undefined}>
      {s && !linkId && (s.expired > 0 || s.expiring > 0) && (
        <Notice tone={s.expired ? "warning" : "info"}>{s.expired ? `${s.expired} expired. ` : ""}{s.expiring ? `${s.expiring} expiring soon. ` : ""}Upload renewed versions to keep your records current.</Notice>
      )}
      {adding && <UploadForm orgId={orgId} linkType={linkType ?? "none"} linkId={linkId ?? null} onDone={() => { setAdding(false); refresh(); }} onCancel={() => setAdding(false)} />}
      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All</option><option value="expired">Expired</option><option value="expiring">Expiring soon</option><option value="valid">Valid</option><option value="none">No expiry</option>
        </SelectField>
        <SelectField label="Type" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All types</option>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </SelectField>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Include archived</label>
      </div>
      {q.isLoading ? <Loading /> : q.isError ? <Notice tone="error">{message(q.error)}</Notice> : !q.data?.items.length ? (
        <Empty title="No documents yet">{manage ? "Upload a policy, agreement or certificate to keep it with its expiry date." : "Nothing has been uploaded here."}</Empty>
      ) : (
        <>
          <Table caption="Documents" head={["Document", "Type", "Belongs to", "Expiry", "Version", ""]}>
            {q.data.items.map((d) => (
              <tr key={d.id}>
                <td><span className="font-medium">{d.title}</span>{d.archived ? <span className="ml-2 text-xs text-muted">(archived)</span> : null}<br /><span className="text-xs text-muted">{d.fileName} · {size(d.size)}</span></td>
                <td>{CATEGORIES[d.category] ?? d.category}</td>
                <td>{d.linkName ?? <span className="text-muted">Whole company</span>}</td>
                <td><StateBadge d={d} /></td>
                <td>v{d.version}</td>
                <td className="text-right"><Button variant="secondary" onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? "Close" : "Open"}</Button></td>
              </tr>
            ))}
          </Table>
          {open && q.data.items.find((d) => d.id === open) && <Detail key={open} orgId={orgId} doc={q.data.items.find((d) => d.id === open)!} manage={manage} onChanged={refresh} />}
        </>
      )}
    </Section>
  );
}

export function DocumentsPage() {
  const { orgId = "" } = useParams();
  return (
    <>
      <PageHeader title="Documents" />
      <DocumentLibrary orgId={orgId} title="Document library" description="Policies, agreements, certificates and audit evidence in one place. Each file is checked before it is saved, old versions are kept, and you get emails before a document expires." />
    </>
  );
}
