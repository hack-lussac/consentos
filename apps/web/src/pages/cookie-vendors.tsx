import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Empty, Notice, PageHeader, SelectField } from "../components/ui";
import { api, ApiError } from "../lib/api";

type Cat = "NECESSARY" | "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING";
type Vendor = { name: string; controller: string; privacyUrl: string; cookies: number; categories: Record<Cat, number>; examples: string[];
  seenOn: { cookies: string[]; websites: string[] } | null };
type Hit = { name: string; wildcard: boolean; domain: string; category: Cat; provider: string; purpose: string; retention: string };
type Result = { snapshot: string; knownCookies: number; total: number; vendors: Vendor[]; cookies: Hit[] };
const CAT: Record<Cat, string> = { NECESSARY: "Necessary", FUNCTIONAL: "Functional", ANALYTICS: "Analytics", ADVERTISING: "Advertising" };
const tone = (c: Cat) => (c === "ADVERTISING" ? "danger" : c === "ANALYTICS" ? "caution" : "neutral") as "neutral" | "caution" | "danger";
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : "");

export function CookieVendorsPage() {
  const { orgId = "" } = useParams();
  const [input, setInput] = useState("");
  const [term, setTerm] = useState("");
  const [category, setCategory] = useState("");
  const [seen, setSeen] = useState(false);
  useEffect(() => { const t = setTimeout(() => setTerm(input.trim()), 300); return () => clearTimeout(t); }, [input]);
  const params = new URLSearchParams({ ...(term ? { q: term } : {}), ...(category ? { category } : {}), ...(seen ? { seen: "1" } : {}) });
  const q = useQuery({ queryKey: ["cookie-vendors", orgId, term, category, seen], queryFn: () => api.get<Result>(`/organizations/${orgId}/cookie-vendors?${params.toString()}`) });
  const d = q.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Vendor directory">
        Companies that set cookies, what their cookies are for and how to reach their privacy team. ConsentOS uses this list to classify cookies the
        scanner finds; companies already on your websites are listed first.
      </PageHeader>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-sm">
          <span className="font-semibold">Search companies or cookie names</span>
          <input type="search" className="h-10 rounded-lg border border-rule bg-surface px-3" placeholder="Google, _fbp, hotjar…" value={input} onChange={(e) => setInput(e.target.value)} />
        </label>
        <SelectField label="Sets cookies for" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Any purpose</option>{(Object.keys(CAT) as Cat[]).map((c) => <option key={c} value={c}>{CAT[c]}</option>)}
        </SelectField>
        <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} />Only companies on my websites</label>
      </div>
      {q.isError && <Notice tone="error">{q.error instanceof ApiError ? q.error.message : "Could not load the directory."}</Notice>}
      {d && (
        <>
          {d.cookies.length > 0 && (
            <section className="rounded-xl border border-rule bg-surface p-5">
              <h2 className="text-base font-semibold">Cookies matching "{term}"</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Matching cookies</caption>
                  <thead className="border-b border-rule text-muted"><tr>{["Cookie", "Company", "Purpose", "Kept for", "Type"].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-rule">
                    {d.cookies.map((c, i) => (
                      <tr key={`${c.name}-${c.provider}-${i}`} className="align-top">
                        <td className="px-3 py-2 font-mono text-xs">{c.name}{c.wildcard ? "…" : ""}{c.domain && <span className="block font-sans text-muted">{c.domain}</span>}</td>
                        <td className="px-3 py-2">{c.provider}</td>
                        <td className="max-w-md px-3 py-2 text-xs text-muted">{c.purpose}</td>
                        <td className="px-3 py-2 text-xs">{c.retention || "–"}</td>
                        <td className="px-3 py-2"><Badge tone={tone(c.category)}>{CAT[c.category]}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <p className="text-sm text-muted">{d.total.toLocaleString()} companies{d.total > d.vendors.length ? ` (showing ${d.vendors.length})` : ""}.</p>
          {!d.vendors.length ? <Empty title="No companies match">Try another name, or clear the filters.</Empty> : (
            <div className="grid gap-3 lg:grid-cols-2">
              {d.vendors.map((v) => (
                <article key={v.name} className={`rounded-xl border p-4 ${v.seenOn ? "border-notary/40 bg-notary/[0.04]" : "border-rule bg-surface"}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">{v.name}</h3>
                      {v.controller && v.controller !== v.name && <p className="text-xs text-muted">Run by {v.controller}</p>}
                    </div>
                    {v.seenOn && <Badge tone="notary">On {v.seenOn.websites.join(", ")}</Badge>}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(Object.keys(CAT) as Cat[]).filter((c) => v.categories[c]).map((c) => <Badge key={c} tone={tone(c)}>{CAT[c]} {v.categories[c]}</Badge>)}
                  </div>
                  <p className="mt-2 text-xs text-muted">
                    {v.seenOn ? <>Found on your sites: <span className="font-mono">{v.seenOn.cookies.join(", ")}</span></> : <>Cookies include <span className="font-mono">{v.examples.join(", ")}</span></>}
                  </p>
                  {safeUrl(v.privacyUrl) && <a href={safeUrl(v.privacyUrl)} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs font-semibold text-notary underline">Privacy and data rights</a>}
                </article>
              ))}
            </div>
          )}
          <p className="text-xs text-muted">
            Data: Open Cookie Database ({d.knownCookies.toLocaleString()} cookies, snapshot {d.snapshot}), licensed under the Apache License 2.0. ConsentOS's own rules take priority.
          </p>
        </>
      )}
    </div>
  );
}
