import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField, Table, TextField } from "../components/ui";
import { api } from "../lib/api";
import { useCan } from "../lib/hooks";
import { errorText, Panel, TextArea } from "./dpdp-readiness";
import { fmtDate, fmtDateTime } from "../lib/format";
import { ForDevelopers } from "../components/help";

type Purpose = { key: string; name: string; description: string };
type Req = { id: string; reference: string; kind: "CHILD" | "DISABILITY"; status: string; childLabel: string; guardianEmail: string | null; purposes: Purpose[]; granted: string[];
  method: string | null; submittedAt: string | null; verifiedAt: string | null; withdrawnAt: string | null; expiresAt: string | null; createdVia: string; createdAt: string; reviewNote: string };
type Detail = Req & { childId: string | null; guardianName: string | null; documents: { id: string; fileName: string; size: number; removedAt: string | null }[];
  verification: { adult: boolean | null; age: number | null; relationship: string | null; idType: string | null; idLast4: string | null; records: { note: string } | null;
    authority: string | null; orderNumber: string | null; orderDate: string | null; declaredAt: string | null } };
const STATUS: Record<string, [string, "notary" | "caution" | "danger" | "neutral"]> = {
  SENT: ["Waiting for the guardian", "neutral"], SUBMITTED: ["Review needed", "caution"], VERIFIED: ["Consent verified", "notary"], REJECTED: ["Details not accepted", "danger"],
  REFUSED: ["Refused", "danger"], EXPIRED: ["Link expired", "neutral"], WITHDRAWN: ["Withdrawn", "neutral"],
};
const METHOD: Record<string, string> = { RECORDS: "Your records (Rule 10(1)(a))", SELF_DECLARED: "Identity and age given by the guardian (Rule 10(1)(b))", GUARDIAN_ORDER: "Guardianship order (Rule 11)" };
const when = (s: string | null) => (s ? fmtDateTime(s) : "–");

export function DpdpGuardiansPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const qc = useQueryClient();
  const [scope, setScope] = useState<"open" | "all">("open");
  const list = useQuery({ queryKey: ["dpdp-guardians", orgId, scope], queryFn: () => api.get<{ data: Req[] }>(`/organizations/${orgId}/dpdp/guardians?scope=${scope}`).then((r) => r.data) });
  const [openId, setOpenId] = useState<string | null>(null);
  const detail = useQuery({ queryKey: ["dpdp-guardian", orgId, openId], enabled: !!openId && manage, queryFn: () => api.get<Detail>(`/organizations/${orgId}/dpdp/guardians/${openId}`) });
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [note, setNote] = useState("");
  const [form, setForm] = useState<{ kind: "CHILD" | "DISABILITY"; childId: string; childLabel: string; guardianEmail: string; guardianName: string; purposes: Purpose[] } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["dpdp-guardians", orgId] });
  const create = useMutation({
    mutationFn: () => api.post<{ link: string; emailed: boolean; reference: string }>(`/organizations/${orgId}/dpdp/guardians`, {
      kind: form!.kind, childId: form!.childId, childLabel: form!.childLabel, guardianEmail: form!.guardianEmail || null, guardianName: form!.guardianName || null, purposes: form!.purposes,
    }),
    onSuccess: async (r) => { await refresh(); setForm(null); setFlash({ tone: "success", text: `${r.reference} created. ${r.emailed ? "The guardian was emailed a private link." : `Give the guardian this private link: ${r.link}`}` }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const review = useMutation({
    mutationFn: (approve: boolean) => api.post(`/organizations/${orgId}/dpdp/guardians/${openId}/review`, { approve, note }),
    onSuccess: async () => { await refresh(); await qc.invalidateQueries({ queryKey: ["dpdp-guardian", orgId, openId] }); setNote(""); setFlash({ tone: "success", text: "Review saved. Your systems were told through the dpdp.guardian_consent webhook." }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const resend = useMutation({
    mutationFn: (id: string) => api.post<{ link: string; emailed: boolean }>(`/organizations/${orgId}/dpdp/guardians/${id}/resend`),
    onSuccess: async (r) => { await refresh(); setFlash({ tone: "success", text: r.emailed ? "A new link was emailed." : `New private link: ${r.link}` }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const download = async (docId: string, name: string) => {
    try {
      const blob = await api.getBlob(`/organizations/${orgId}/dpdp/guardians/${openId}/documents/${docId}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setFlash({ tone: "error", text: errorText(e) }); }
  };
  const d = detail.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Parental consent">
        Before processing a child's personal data you need the verifiable consent of a parent (section 9(1), Rule 10); for a person with a disability who has a
        lawful guardian, the guardian's (Rule 11). Start requests from your sign-up flow through the API, or here.
      </PageHeader>
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}

      <Panel title="Requests" actions={<div className="flex items-end gap-2">
        <SelectField label="Show" hideLabel value={scope} onChange={(e) => setScope(e.target.value as "open" | "all")}><option value="open">Open</option><option value="all">All</option></SelectField>
        {manage && <Button variant="secondary" onClick={() => setForm({ kind: "CHILD", childId: "", childLabel: "", guardianEmail: "", guardianName: "", purposes: [{ key: "account", name: "", description: "" }] })}>New request</Button>}
      </div>}>
        {list.isError && <Notice tone="error">{errorText(list.error)}</Notice>}
        {!list.data?.length ? <Empty title={scope === "open" ? "Nothing waiting" : "No requests yet"}>Requests appear here when your sign-up flow or your team starts one.</Empty> : (
          <Table caption="Guardian consent requests" head={["Reference", "For", "Status", "Purposes", "Started", ""]}>
            {list.data.map((r) => (
              <tr key={r.id} className={openId === r.id ? "bg-paper" : undefined}>
                <td className="font-semibold">{r.reference}<span className="block text-xs font-normal text-muted">{r.kind === "CHILD" ? "Child" : "Person with disability"} · {r.createdVia === "API" ? "API" : "ANTIMORA"}</span></td>
                <td>{r.childLabel || "–"}<span className="block text-xs text-muted">{r.guardianEmail ?? "link given directly"}</span></td>
                <td><Badge tone={STATUS[r.status]?.[1] ?? "neutral"}>{STATUS[r.status]?.[0] ?? r.status}</Badge></td>
                <td>{r.granted.length ? `${r.granted.length} of ${r.purposes.length} granted` : `${r.purposes.length}`}</td>
                <td>{fmtDate(r.createdAt)}</td>
                <td className="whitespace-nowrap">{manage && <Button variant="quiet" onClick={() => setOpenId(openId === r.id ? null : r.id)}>{openId === r.id ? "Close" : "Open"}</Button>}
                  {manage && (r.status === "SENT" || r.status === "EXPIRED") && <Button variant="quiet" onClick={() => resend.mutate(r.id)}>New link</Button>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      {openId && d && (
        <Panel title={`${d.reference}: ${STATUS[d.status]?.[0] ?? d.status}`} description={d.method ? METHOD[d.method] : undefined}>
          <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
            <div><dt className="text-muted">Your id for the {d.kind === "CHILD" ? "child" : "person"}</dt><dd><code>{d.childId}</code></dd></div>
            <div><dt className="text-muted">Guardian</dt><dd>{d.guardianName ?? "–"} {d.guardianEmail ? `(${d.guardianEmail})` : ""}</dd></div>
            {d.verification.records && <div className="md:col-span-2"><dt className="text-muted">Verified from your records</dt><dd>{d.verification.records.note}</dd></div>}
            {d.verification.adult !== null && <div><dt className="text-muted">Age given</dt><dd>{d.verification.age} (adult)</dd></div>}
            {d.verification.relationship && <div><dt className="text-muted">Relationship</dt><dd>{d.verification.relationship === "PARENT" ? "Parent" : "Lawful guardian"}</dd></div>}
            {d.verification.idType && <div><dt className="text-muted">ID</dt><dd>{d.verification.idType}, ending {d.verification.idLast4}</dd></div>}
            {d.verification.authority && <div><dt className="text-muted">Appointed by</dt><dd>{d.verification.authority}, order {d.verification.orderNumber} of {d.verification.orderDate}</dd></div>}
            <div><dt className="text-muted">Submitted</dt><dd>{when(d.submittedAt)}</dd></div>
            <div><dt className="text-muted">Verified</dt><dd>{when(d.verifiedAt)}</dd></div>
            <div className="md:col-span-2"><dt className="text-muted">Purposes</dt><dd>{d.purposes.map((p) => `${p.name}${d.granted.includes(p.key) ? " ✓" : ""}`).join(" · ")}</dd></div>
            {d.reviewNote && <div className="md:col-span-2"><dt className="text-muted">Review note</dt><dd>{d.reviewNote}</dd></div>}
          </dl>
          {d.documents.length > 0 && (
            <ul className="text-sm">{d.documents.map((x) => <li key={x.id}>{x.removedAt ? `${x.fileName} (removed after one year)` : <Button variant="quiet" onClick={() => download(x.id, x.fileName)}>Download {x.fileName}</Button>}</li>)}</ul>
          )}
          {d.status === "SUBMITTED" && (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-muted">Check that the person is an identifiable adult{d.kind === "DISABILITY" ? " and that the order appoints them as guardian of this person" : " and plausibly the parent"}. If you are unsure, reject and say why; they can ask for a new link.</p>
              <TextArea label="Note (required when rejecting)" value={note} onChange={setNote} rows={2} />
              <div className="flex gap-2">
                <Button onClick={() => review.mutate(true)} disabled={review.isPending}>Approve</Button>
                <Button variant="danger" onClick={() => review.mutate(false)} disabled={review.isPending}>Reject</Button>
              </div>
            </div>
          )}
        </Panel>
      )}

      {form && (
        <Panel title="New request" description="The guardian gets a private link to read what you will process and why, prove they are an adult (or the appointed guardian), and choose.">
          <div className="grid gap-4 md:grid-cols-2">
            <SelectField label="For" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as "CHILD" | "DISABILITY" })}>
              <option value="CHILD">A child (under 18): parent's consent</option><option value="DISABILITY">A person with a disability: lawful guardian's consent</option>
            </SelectField>
            <TextField label="Your id for this person" value={form.childId} maxLength={200} onChange={(e) => setForm({ ...form, childId: e.target.value })} hint="Returned in webhooks; stored encrypted" />
            <TextField label="How to name them to the guardian" value={form.childLabel} maxLength={200} onChange={(e) => setForm({ ...form, childLabel: e.target.value })} hint="e.g. first name only" />
            <TextField label="Guardian's email (optional)" type="email" value={form.guardianEmail} maxLength={254} onChange={(e) => setForm({ ...form, guardianEmail: e.target.value })} hint="Without it, you get the link to share" />
          </div>
          {form.purposes.map((p, i) => (
            <div key={i} className="grid gap-3 rounded-lg border border-rule p-3 md:grid-cols-[0.6fr_1fr_1.6fr_auto]">
              <TextField label="Key" value={p.key} maxLength={64} onChange={(e) => setForm({ ...form, purposes: form.purposes.map((x, j) => (j === i ? { ...x, key: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "-") } : x)) })} />
              <TextField label="Purpose" value={p.name} maxLength={200} onChange={(e) => setForm({ ...form, purposes: form.purposes.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <TextField label="What it's for" value={p.description} maxLength={1000} onChange={(e) => setForm({ ...form, purposes: form.purposes.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)) })} />
              <Button variant="quiet" className="self-end" onClick={() => setForm({ ...form, purposes: form.purposes.filter((_, j) => j !== i) })}>Remove</Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setForm({ ...form, purposes: [...form.purposes, { key: "", name: "", description: "" }] })}>Add purpose</Button>
            <Button onClick={() => create.mutate()} disabled={create.isPending}>{create.isPending ? "Creating…" : "Create and send"}</Button>
            <Button variant="quiet" onClick={() => setForm(null)}>Cancel</Button>
          </div>
        </Panel>
      )}

      <Panel title="From your sign-up flow" description={<>Your app can ask for a parent's consent by itself when a child signs up. A developer sets this up once with an API key from the <Link className="underline" to={`/o/${orgId}/developer`}>Developer portal</Link>.</>}>
        <ForDevelopers title="Show the API calls">
          <pre className="overflow-x-auto rounded-lg bg-paper p-3 text-xs">{`# Updates arrive as the dpdp.guardian_consent webhook (subscribe under Integrations).
POST /api/v1/integrations/machine/dpdp/guardian-requests      (consent:write)
{ "kind": "CHILD", "childId": "your-user-id", "childLabel": "Aarav",
  "guardianEmail": "parent@example.com",            // or leave out and show the returned "link" yourself
  "purposes": [{ "key": "account", "name": "Learning account", "description": "Create and run your child's account" }],
  "returnUrl": "https://your-app.example/after-consent",
  "verifiedByRecords": { "note": "Parent is a KYC-verified account holder" }   // only when Rule 10(1)(a) applies
}
GET  /api/v1/integrations/machine/dpdp/guardian-status?childId=your-user-id   (consent:read)
→ { "status": "VERIFIED", "consentValid": true, "granted": ["account"] }

On your website, for a signed-in child:  Antimora.setChild(true)
→ analytics and advertising stay off for them (no tracking or targeted ads, section 9(3)).`}</pre>
        </ForDevelopers>
        <p className="text-sm text-muted">DigiLocker age tokens (Rule 10(1)(b)(ii)) need a DigiLocker partner registration; until then use your own records or the identity details the guardian gives, reviewed by your team.</p>
      </Panel>
    </div>
  );
}
