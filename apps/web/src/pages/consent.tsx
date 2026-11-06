import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";

interface Purpose { id: string; key: string; name: string; description: string | null; required: boolean; active: boolean }
interface Consent { id: string; subjectKey: string; purposeKey: string; purposeName: string; status: "granted" | "denied" | "withdrawn"; policyVersion: string; collectionPoint: string; createdAt: string }
const message = (e: unknown) => e instanceof ApiError ? e.message : "Unable to complete this request.";

export function ConsentCenterPage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/consent`;
  const [purposeKey, setPurposeKey] = useState("");
  const [purposeName, setPurposeName] = useState("");
  const [subjectKey, setSubjectKey] = useState("");
  const [selectedPurpose, setSelectedPurpose] = useState("");
  const [status, setStatus] = useState<"granted" | "denied">("granted");
  const [notice, setNotice] = useState("");
  const purposes = useQuery({ queryKey: ["consent-purposes", orgId], queryFn: () => api.get<{data: Purpose[]}>(`${base}/purposes`).then(x => x.data), enabled: Boolean(orgId) });
  const records = useQuery({ queryKey: ["consent-records", orgId], queryFn: () => api.get<{data: Consent[]}>(`${base}/records?limit=50`).then(x => x.data), enabled: Boolean(orgId) });
  const addPurpose = useMutation({ mutationFn: () => api.post(`${base}/purposes`, { key: purposeKey, name: purposeName, required: false, active: true }), onSuccess: async () => { setPurposeKey(""); setPurposeName(""); setNotice("Purpose created."); await qc.invalidateQueries({ queryKey: ["consent-purposes", orgId] }); }, onError: e => setNotice(message(e)) });
  const saveConsent = useMutation({ mutationFn: () => api.post(`${base}/records`, { subjectKey, purposeKey: selectedPurpose, status, policyVersion: "1.0", collectionPoint: "ConsentOS dashboard" }), onSuccess: async () => { setSubjectKey(""); setNotice("Consent record saved."); await qc.invalidateQueries({ queryKey: ["consent-records", orgId] }); }, onError: e => setNotice(message(e)) });
  const withdraw = useMutation({ mutationFn: (id: string) => api.post(`${base}/records/${id}/withdraw`, {}), onSuccess: async () => { setNotice("Consent withdrawn."); await qc.invalidateQueries({ queryKey: ["consent-records", orgId] }); }, onError: e => setNotice(message(e)) });
  const field = "w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm";
  return <div className="space-y-8">
    <header><p className="text-sm font-semibold uppercase tracking-wide text-notary">Privacy operations</p><h1 className="mt-1 text-3xl font-bold">Consent Center</h1><p className="mt-2 text-sm text-muted">Manage purpose definitions, record consent decisions and maintain withdrawal history.</p></header>
    {notice && <div role="status" className="rounded-md border border-rule bg-surface p-3 text-sm">{notice}</div>}
    <section className="rounded-xl border border-rule bg-surface p-5"><h2 className="text-lg font-semibold">Consent purposes</h2><p className="mb-4 text-sm text-muted">Create the purposes for which your organization processes personal data.</p>
      <form className="grid gap-3 md:grid-cols-[1fr_2fr_auto]" onSubmit={e => { e.preventDefault(); addPurpose.mutate(); }}><input className={field} aria-label="Purpose key" placeholder="marketing.email" value={purposeKey} onChange={e => setPurposeKey(e.target.value)} required minLength={2}/><input className={field} aria-label="Purpose name" placeholder="Email marketing" value={purposeName} onChange={e => setPurposeName(e.target.value)} required/><button className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={addPurpose.isPending}>Add purpose</button></form>
      {purposes.isLoading ? <p className="mt-4 text-sm text-muted">Loading purposes…</p> : <ul className="mt-4 divide-y divide-rule">{purposes.data?.map(p => <li key={p.id} className="flex items-center justify-between py-3 text-sm"><span><strong>{p.name}</strong><span className="ml-2 text-muted">{p.key}</span></span><span className="text-muted">{p.active ? "Active" : "Inactive"}</span></li>)}</ul>}
    </section>
    <section className="rounded-xl border border-rule bg-surface p-5"><h2 className="text-lg font-semibold">Record a consent decision</h2><p className="mb-4 text-sm text-muted">Use a pseudonymous subject key. Do not submit raw email addresses or other direct identifiers.</p>
      <form className="grid gap-3 md:grid-cols-2" onSubmit={e => { e.preventDefault(); saveConsent.mutate(); }}><input className={field} placeholder="Pseudonymous subject key (min. 16 chars)" aria-label="Subject key" value={subjectKey} onChange={e => setSubjectKey(e.target.value)} required minLength={16} maxLength={256}/><select className={field} aria-label="Purpose" value={selectedPurpose} onChange={e => setSelectedPurpose(e.target.value)} required><option value="">Select purpose</option>{purposes.data?.filter(p => p.active).map(p => <option key={p.key} value={p.key}>{p.name}</option>)}</select><select className={field} aria-label="Consent decision" value={status} onChange={e => setStatus(e.target.value as "granted" | "denied")}><option value="granted">Granted</option><option value="denied">Denied</option></select><button className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={saveConsent.isPending || !selectedPurpose}>Save consent record</button></form>
    </section>
    <section className="rounded-xl border border-rule bg-surface p-5"><h2 className="text-lg font-semibold">Consent records</h2>{records.isLoading ? <p className="mt-4 text-sm text-muted">Loading records…</p> : records.isError ? <p className="mt-4 text-sm text-red-700">{message(records.error)}</p> : <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-rule text-muted"><th className="py-2 pr-3">Purpose</th><th className="py-2 pr-3">Subject key</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Recorded</th><th className="py-2">Action</th></tr></thead><tbody>{records.data?.map(r => <tr key={r.id} className="border-b border-rule"><td className="py-3 pr-3">{r.purposeName}</td><td className="py-3 pr-3 font-mono text-xs">{r.subjectKey.slice(0, 12)}…</td><td className="py-3 pr-3 capitalize">{r.status}</td><td className="py-3 pr-3">{new Date(r.createdAt).toLocaleString()}</td><td className="py-3">{r.status === "granted" && <button className="text-notary underline disabled:opacity-50" disabled={withdraw.isPending} onClick={() => withdraw.mutate(r.id)}>Withdraw</button>}</td></tr>)}</tbody></table>{!records.data?.length && <p className="py-5 text-sm text-muted">No consent records yet.</p>}</div>}</section>
  </div>;
}
