import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { useEffect, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { Loading } from "../components/Loading";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { TextArea } from "./dpdp-readiness";

interface Code { id: string; websiteId: string; websiteName: string; code: string; name: string; place: string; intro: string; status: "active" | "revoked"; responses: number; lastResponseAt: string | null; createdAt: string }
interface Data { items: Code[]; websites: { id: string; name: string }[] }
const message = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached. Check your connection and try again.");
const link = (code: string) => `${window.location.origin}/qr/${code}`;

function QrImage({ code, name }: { code: string; name: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let live = true; QRCode.toDataURL(link(code), { width: 512, margin: 2, errorCorrectionLevel: "M" }).then((u) => live && setSrc(u)).catch(() => live && setSrc(null)); return () => { live = false; }; }, [code]);
  if (!src) return <div className="grid h-32 w-32 place-items-center rounded-lg border border-rule text-xs text-muted">Making the code…</div>;
  return (
    <div className="flex flex-col items-start gap-2">
      <img src={src} alt={`QR code for ${name}`} className="h-32 w-32 rounded-lg border border-rule bg-white" />
      <a className="text-sm font-semibold text-brand underline" href={src} download={`consent-qr-${name.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "code"}.png`}>Download image</a>
    </div>
  );
}

function CodeRow({ orgId, c, manage }: { orgId: string; c: Code; manage: boolean }) {
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const toggle = useMutation({
    mutationFn: () => api.patch(`/organizations/${orgId}/consent-qr/${c.id}`, { status: c.status === "active" ? "revoked" : "active" }),
    onSuccess: () => { setErr(null); void qc.invalidateQueries({ queryKey: ["consent-qr", orgId] }); },
    onError: (e) => setErr(message(e)),
  });
  const copy = async () => { try { await navigator.clipboard.writeText(link(c.code)); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setErr("Could not copy. Select the address and copy it by hand."); } };
  return (
    <li className="flex flex-wrap gap-5 rounded-xl border border-rule p-4">
      <QrImage code={c.code} name={c.name} />
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-base font-semibold">{c.name}</h3><Badge tone={c.status === "active" ? "notary" : "neutral"}>{c.status === "active" ? "On" : "Switched off"}</Badge></div>
        <p className="text-muted">{c.websiteName}{c.place ? ` · ${c.place}` : ""}</p>
        <p>{c.responses} {c.responses === 1 ? "answer" : "answers"}{c.lastResponseAt ? `, the latest on ${new Date(c.lastResponseAt).toLocaleDateString()}` : ""}</p>
        <p className="break-all text-xs text-muted">{link(c.code)}</p>
        {err && <p role="alert" className="text-red-700">{err}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={copy}>{copied ? "Copied" : "Copy address"}</Button>
          {c.status === "active" && <a className="rounded-lg border border-rule px-3 py-2 text-sm font-semibold" href={link(c.code)} target="_blank" rel="noreferrer">Open the page</a>}
          {manage && <Button variant={c.status === "active" ? "danger" : "secondary"} disabled={toggle.isPending} onClick={() => toggle.mutate()}>{c.status === "active" ? "Switch off" : "Switch on"}</Button>}
        </div>
      </div>
    </li>
  );
}

function NewCode({ orgId, sites }: { orgId: string; sites: Data["websites"] }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ websiteId: sites[0]?.id ?? "", name: "", place: "", intro: "" });
  const [err, setErr] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.post(`/organizations/${orgId}/consent-qr`, f),
    onSuccess: () => { setErr(null); setF({ ...f, name: "", place: "", intro: "" }); void qc.invalidateQueries({ queryKey: ["consent-qr", orgId] }); },
    onError: (e) => setErr(message(e)),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); setErr(null); create.mutate(); };
  if (!sites.length) return <Notice tone="info">Add a website first. A QR code asks for the same choices that website's banner shows.</Notice>;
  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-3">
      {err && <Notice tone="error">{err}</Notice>}
      <SelectField label="Website" value={f.websiteId} onChange={(e) => setF({ ...f, websiteId: e.target.value })}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
      <TextField label="Name of this code" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={80} hint="For example: Counter 1, or Diwali sale form." />
      <TextField label="Where it is used (optional)" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} maxLength={80} />
      <TextArea label="Message shown above the choices (optional)" value={f.intro} onChange={(v) => setF({ ...f, intro: v })} rows={3} />
      <div><Button type="submit" disabled={create.isPending || !f.name.trim()}>{create.isPending ? "Creating…" : "Create QR code"}</Button></div>
    </form>
  );
}

/** QR consent: print a code for a counter, form or event; people scan it and give or refuse consent on their phone. */
export function ConsentQrPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("website:manage");
  const q = useQuery({ queryKey: ["consent-qr", orgId], queryFn: () => api.get<Data>(`/organizations/${orgId}/consent-qr`) });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <Notice tone="error">{message(q.error)}</Notice>;
  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="QR consent">
        Print a QR code for a shop counter, a paper form or an event stand. A person scans it with their phone, chooses what they agree to, and gets a signed receipt. The choice goes into the same consent log as your banner, marked as given by QR.
      </PageHeader>
      {manage && <Section title="New QR code" description="Each code belongs to one website and shows that website's own purposes."><NewCode orgId={orgId} sites={q.data.websites} /></Section>}
      <Section title="Your codes" description="Switching a code off stops its page at once. Codes are never deleted, so past answers keep their source.">
        {q.data.items.length === 0 ? <Empty title="No QR codes yet">{manage ? "Create the first one above." : "Ask someone who manages websites to create one."}</Empty> : <ul className="flex flex-col gap-4">{q.data.items.map((c) => <CodeRow key={c.id} orgId={orgId} c={c} manage={manage} />)}</ul>}
      </Section>
      <Notice tone="info">If a person types an email or member number, their choice is kept under it so it can be found and changed later. ANTIMORA does not check that the email is theirs. Without it, the choice is kept under a random code that only the receipt carries.</Notice>
    </div>
  );
}
