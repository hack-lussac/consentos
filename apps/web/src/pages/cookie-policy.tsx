import { PolicyWording } from "../components/PolicyWording";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { fmtDateTime } from "../lib/format";

type Website = { id: string; name: string };
type Cookie = { name: string; domain: string; path: string; category: string; provider: string | null; purpose: string; previousCategory?: string };
type Policy = {
  suggestedNote?: string;
  current: { version: number; publishedAt: string | null; count: number };
  pending: { added: Cookie[]; removed: Cookie[]; changed: Cookie[]; newCategories: string[]; suggestReconsent: string[]; unclassified: number; hasChanges: boolean };
  versions: { version: number; publishedAt: string; publishedBy: string | null; note: string; count: number; changes: { added: number; removed: number; changed: number }; reconsent: string[] }[];
};
type Request = { id: string; status: string; change: Record<string, string | null>; previous: Record<string, string | null>; requestedAt: string; decidedAt: string | null;
  note: string; cookieName: string; domain: string; websiteName: string; requestedBy: string | null; decidedBy: string | null; mine: boolean };

const CAT: Record<string, string> = { NECESSARY: "Necessary", FUNCTIONAL: "Functional", ANALYTICS: "Analytics", ADVERTISING: "Advertising", UNCLASSIFIED: "Unclassified" };
const OPTIONAL = ["FUNCTIONAL", "ANALYTICS", "ADVERTISING"];
const tone = (c: string) => (c === "ADVERTISING" ? "danger" : c === "ANALYTICS" ? "caution" : c === "UNCLASSIFIED" ? "caution" : "neutral") as "neutral" | "caution" | "danger";
const fmt = (iso: string | null) => (iso ? fmtDateTime(iso) : "–");
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");

export function CookiePolicyPage() {
  const { orgId = "" } = useParams();
  const [tab, setTab] = useState<"policy" | "reviews">("policy");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Cookie policy page">
        Publish your cookie list as numbered, dated versions. When a new version adds cookies to a category, visitors who chose before can be asked
        again. With reviews on, changes to how cookies are classified wait for a second person.
      </PageHeader>
      <div role="tablist" aria-label="Cookie policy" className="flex gap-1 border-b border-rule">
        {([["policy", "Versions"], ["reviews", "Reviews"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === k ? "border-notary text-notary" : "border-transparent text-muted hover:text-ink"}`}>{l}</button>
        ))}
      </div>
      {tab === "policy" ? <Versions orgId={orgId} /> : <Reviews orgId={orgId} />}
    </div>
  );
}

function Versions({ orgId }: { orgId: string }) {
  const manage = useCan(orgId)("website:manage");
  const qc = useQueryClient();
  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: Website[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const [siteId, setSiteId] = useState("");
  useEffect(() => { if (!siteId && sites.data?.[0]) setSiteId(sites.data[0].id); }, [sites.data, siteId]);
  const base = `/organizations/${orgId}/websites/${siteId}/cookie-policy`;
  const q = useQuery({ queryKey: ["cookie-policy", orgId, siteId], enabled: !!siteId, queryFn: () => api.get<Policy>(base) });
  const [reconsent, setReconsent] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  useEffect(() => { if (q.data) setReconsent(q.data.pending.suggestReconsent); }, [q.data]);
  const publish = useMutation({
    mutationFn: () => api.post<{ version: number; reconsent: { category: string }[]; reconsentFailed: { category: string; reason: string }[] }>(`${base}/publish`, { note, reconsent }),
    onSuccess: async (r) => {
      setNote(""); await qc.invalidateQueries({ queryKey: ["cookie-policy", orgId, siteId] });
      setFlash({ tone: r.reconsentFailed.length ? "error" : "success",
        text: `Published version ${r.version}.${r.reconsent.length ? ` Visitors who chose before will be asked again about ${r.reconsent.map((x) => CAT[x.category]?.toLowerCase()).join(" and ")}.` : ""}${r.reconsentFailed.length ? ` Could not ask again for ${r.reconsentFailed.map((x) => `${CAT[x.category]} (${x.reason})`).join(", ")}.` : ""}` });
    },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const download = async (v: number) => {
    try {
      const blob = await api.getBlob(`${base}/versions/${v}/export.csv`);
      const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `cookie-policy-v${v}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setFlash({ tone: "error", text: errorText(e) }); }
  };

  if (sites.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (!sites.data?.length) return <Empty title="No websites yet">Add a website on the Websites page first.</Empty>;
  const p = q.data;
  return (
    <div className="flex flex-col gap-6">
      <SelectField label="Website" value={siteId} onChange={(e) => { setSiteId(e.target.value); setFlash(null); }}>
        {sites.data.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </SelectField>
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {q.isError && <Notice tone="error">{errorText(q.error)}</Notice>}
      {p && (
        <>
          <section className="rounded-xl border border-rule bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">{p.current.version ? `Version ${p.current.version} is live` : "No version published yet"}</h2>
                <p className="mt-0.5 text-sm text-muted">{p.current.version ? `Published ${fmt(p.current.publishedAt)}, ${p.current.count} cookies.` : "Publish the first version to start a dated history of your cookie list."}</p>
              </div>
              <Badge tone={p.pending.hasChanges ? "caution" : "notary"}>{p.pending.hasChanges ? "Changes to publish" : "Up to date"}</Badge>
            </div>
            {p.pending.hasChanges && (
              <div className="mt-5 flex flex-col gap-4">
                {p.pending.newCategories.length > 0 && (
                  <Notice tone="warning">New type of cookie: {p.pending.newCategories.map((c) => CAT[c]).join(", ")}. Visitors only agreed to what was there before, so ask them again.</Notice>
                )}
                {p.pending.unclassified > 0 && (
                  <Notice tone="error">{p.pending.unclassified} cookie(s) are unclassified. Classify them in <Link className="underline" to={`/o/${orgId}/cookies`}>Cookie Management</Link> before publishing.</Notice>
                )}
                <ChangeList title="Added" rows={p.pending.added} />
                <ChangeList title="Classification changed" rows={p.pending.changed} />
                <ChangeList title="No longer found" rows={p.pending.removed} />
                {manage && (
                  <div className="flex flex-col gap-3 border-t border-rule pt-4">
                    <fieldset>
                      <legend className="text-sm font-semibold">Ask visitors again about</legend>
                      <p className="text-xs text-muted">Visitors who already chose see the banner again for these categories. Pre-selected where cookies were added. This applies to every website that uses the same purposes.</p>
                      <div className="mt-2 flex flex-wrap gap-4">
                        {OPTIONAL.map((c) => (
                          <label key={c} className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={reconsent.includes(c)} onChange={(e) => setReconsent(e.target.checked ? [...reconsent, c] : reconsent.filter((x) => x !== c))} />{CAT[c]}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <label className="flex flex-col gap-1 text-sm">
                      <span className="font-semibold">What changed (optional, kept with the version)</span>
                      <input className="h-10 rounded-lg border border-rule bg-surface px-3" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Added the Meta pixel for ad measurement" />
                      {!note && q.data?.suggestedNote && <button type="button" onClick={() => setNote(q.data!.suggestedNote!)} className="self-start text-xs font-semibold text-notary underline">Use a note written from the changes</button>}
                    </label>
                    <div><Button disabled={publish.isPending || p.pending.unclassified > 0} onClick={() => publish.mutate()}>{publish.isPending ? "Publishing…" : `Publish version ${p.current.version + 1}`}</Button></div>
                  </div>
                )}
              </div>
            )}
          </section>
          <section className="rounded-xl border border-rule bg-surface p-5">
            <h2 className="text-base font-semibold">History</h2>
            {!p.versions.length ? <p className="mt-2 text-sm text-muted">No versions yet.</p> : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Cookie policy versions</caption>
                  <thead className="border-b border-rule text-muted"><tr>{["Version", "Published", "Cookies", "Changes", "Asked again", ""].map((h, i) => <th key={i} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-rule">
                    {p.versions.map((v) => (
                      <tr key={v.version} className="align-top">
                        <td className="px-3 py-2 font-semibold">v{v.version}</td>
                        <td className="px-3 py-2">{fmt(v.publishedAt)}<span className="block text-xs text-muted">{v.publishedBy ?? ""}{v.note ? ` · ${v.note}` : ""}</span></td>
                        <td className="px-3 py-2 tabular-nums">{v.count}</td>
                        <td className="px-3 py-2 text-xs">+{v.changes.added} added, {v.changes.changed} changed, −{v.changes.removed} removed</td>
                        <td className="px-3 py-2 text-xs">{v.reconsent.length ? v.reconsent.map((c) => CAT[c]).join(", ") : "–"}</td>
                        <td className="px-3 py-2"><Button variant="quiet" onClick={() => download(v.version)}>CSV</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {siteId && <PolicyWording orgId={orgId} websiteId={siteId} />}
        </>
      )}
    </div>
  );
}

function ChangeList({ title, rows }: { title: string; rows: Cookie[] }) {
  if (!rows.length) return null;
  return (
    <div>
      <h3 className="text-sm font-semibold">{title} ({rows.length})</h3>
      <ul className="mt-1 flex flex-col gap-1 text-sm">
        {rows.slice(0, 50).map((c) => (
          <li key={`${c.name}|${c.domain}|${c.path}`} className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs">{c.name}</span><span className="text-xs text-muted">{c.domain}</span>
            {c.previousCategory && c.previousCategory !== c.category && <><Badge tone={tone(c.previousCategory)}>{CAT[c.previousCategory]}</Badge><span aria-hidden="true">→</span></>}
            <Badge tone={tone(c.category)}>{CAT[c.category] ?? c.category}</Badge>
            {c.provider && <span className="text-xs text-muted">{c.provider}</span>}
          </li>
        ))}
        {rows.length > 50 && <li className="text-xs text-muted">and {rows.length - 50} more</li>}
      </ul>
    </div>
  );
}

function Reviews({ orgId }: { orgId: string }) {
  const manage = useCan(orgId)("website:manage");
  const qc = useQueryClient();
  const [status, setStatus] = useState("PENDING");
  const setting = useQuery({ queryKey: ["cookie-review-setting", orgId], queryFn: () => api.get<{ requireReview: boolean }>(`/organizations/${orgId}/cookie-review-settings`) });
  const list = useQuery({ queryKey: ["cookie-reviews", orgId, status], queryFn: () => api.get<{ data: Request[] }>(`/organizations/${orgId}/cookie-reviews?status=${status}`).then((r) => r.data) });
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["cookie-reviews", orgId] }), qc.invalidateQueries({ queryKey: ["cookie-review-setting", orgId] })]);
  const toggle = useMutation({
    mutationFn: (v: boolean) => api.request("PUT", `/organizations/${orgId}/cookie-review-settings`, { requireReview: v }),
    onSuccess: async () => { await refresh(); setFlash(null); }, onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => api.post(`/organizations/${orgId}/cookie-reviews/${v.id}/${v.approve ? "approve" : "reject"}`, { note: "" }),
    onSuccess: async (_r, v) => { await refresh(); setFlash({ tone: "success", text: v.approve ? "Approved and applied." : "Rejected." }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const describe = (r: Request) => Object.entries(r.change).map(([k, v]) => `${k === "category" ? "Category" : k === "purpose" ? "Purpose" : "Provider"}: ${k === "category" ? CAT[String(r.previous[k])] ?? r.previous[k] : r.previous[k] || "–"} → ${k === "category" ? CAT[String(v)] ?? v : v || "–"}`);

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-rule bg-surface p-5">
        <div>
          <h2 className="text-base font-semibold">Review before changes</h2>
          <p className="mt-0.5 max-w-prose text-sm text-muted">When on, a change to a cookie's category, purpose or provider is saved as a request and only takes effect after someone else who manages websites approves it.</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!manage || toggle.isPending || setting.isLoading} checked={!!setting.data?.requireReview} onChange={(e) => toggle.mutate(e.target.checked)} />
          {setting.data?.requireReview ? "On" : "Off"}
        </label>
      </section>
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      <div className="flex items-end justify-between gap-3">
        <h2 className="text-base font-semibold">Change requests</h2>
        <SelectField label="Show" hideLabel value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="PENDING">Waiting for review</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="ALL">All</option>
        </SelectField>
      </div>
      {list.isLoading ? <p className="text-sm text-muted">Loading…</p> : !list.data?.length ? (
        <Empty title={status === "PENDING" ? "Nothing waiting for review" : "No requests"}>{setting.data?.requireReview ? "Classification changes made in Cookie Management appear here." : "Turn reviews on to require a second person for classification changes."}</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-rule bg-surface">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Change requests</caption>
            <thead className="border-b border-rule text-muted"><tr>{["Cookie", "Change", "Asked by", "Status", ""].map((h, i) => <th key={i} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-rule">
              {list.data.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="px-3 py-2"><span className="font-mono text-xs font-semibold">{r.cookieName}</span><span className="block text-xs text-muted">{r.domain} · {r.websiteName}</span></td>
                  <td className="px-3 py-2 text-xs">{describe(r).map((d) => <span key={d} className="block">{d}</span>)}</td>
                  <td className="px-3 py-2 text-xs">{r.requestedBy ?? "–"}<span className="block text-muted">{fmt(r.requestedAt)}</span></td>
                  <td className="px-3 py-2"><Badge tone={r.status === "APPROVED" ? "notary" : r.status === "REJECTED" ? "danger" : "caution"}>{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</Badge>
                    {r.decidedBy && <span className="block text-xs text-muted">{r.decidedBy}</span>}</td>
                  <td className="px-3 py-2">
                    {manage && r.status === "PENDING" && (r.mine
                      ? <span className="text-xs text-muted">Waiting for someone else</span>
                      : <div className="flex gap-2">
                          <Button disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true })}>Approve</Button>
                          <Button variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: false })}>Reject</Button>
                        </div>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
