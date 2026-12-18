import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { Term } from "../components/help";
import { Loading } from "../components/Loading";

type Website = { id: string; name: string };
type Settings = { tcfEnabled: boolean; gppEnabled: boolean; cmpId: number; cmpVersion: number; publisherCc: string; tcfRegions: string[]; vendorIds: number[]; gppStateSections: boolean };
type Loaded = { settings: Settings; vendorList: { version: number; tcfPolicyVersion: number; lastUpdated: string | null; source: "live" | "bundled"; vendors: number } };
type Vendor = { id: number; name: string; purposes: number[]; legIntPurposes: number[]; specialFeatures: number[]; privacyUrl: string | null; cookieDays: number | null };
type VendorList = { version: number; source: string; total: number; vendors: Vendor[]; purposes: Record<string, string> };

const REGIONS: [string, string][] = [["EU", "European Union / EEA"], ["UK", "United Kingdom"], ["IN", "India"], ["US-CA", "US Pacific"], ["US", "Rest of the US"], ["OTHER", "Everywhere else"]];
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");

export function IabPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("website:manage");
  const qc = useQueryClient();
  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: Website[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const [siteId, setSiteId] = useState("");
  useEffect(() => { if (!siteId && sites.data?.[0]) setSiteId(sites.data[0].id); }, [sites.data, siteId]);
  const loaded = useQuery({ queryKey: ["iab", orgId, siteId], enabled: !!siteId, queryFn: () => api.get<Loaded>(`/organizations/${orgId}/websites/${siteId}/iab`) });
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => { if (loaded.data) setS(loaded.data.settings); }, [loaded.data]);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(search), 300); return () => clearTimeout(t); }, [search]);
  const vendors = useQuery({ queryKey: ["iab-vendors", orgId, term], queryFn: () => api.get<VendorList>(`/organizations/${orgId}/iab/vendors?q=${encodeURIComponent(term)}`) });
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const save = useMutation({
    mutationFn: () => api.request<{ note: string }>("PUT", `/organizations/${orgId}/websites/${siteId}/iab`, s),
    onSuccess: async (r) => { await qc.invalidateQueries({ queryKey: ["iab", orgId, siteId] }); setFlash({ tone: "success", text: `Saved. ${r.note}` }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const set = (patch: Partial<Settings>) => { if (s) { setS({ ...s, ...patch }); setFlash(null); } };
  const chosen = new Set(s?.vendorIds ?? []);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Advanced: ad networks (IAB TCF and GPP)">
        Industry consent signals for websites that sell advertising through ad exchanges: TCF v2.2 for Europe and GPP for US state privacy laws.
        Most websites don't need these; Google Consent Mode and blocking already cover ordinary analytics and ad tags.
      </PageHeader>
      {sites.isLoading ? <Loading /> : !sites.data?.length ? <Empty title="No websites yet">Add a website on the Websites page first.</Empty> : (
        <SelectField label="Website" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          {sites.data.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </SelectField>
      )}
      {loaded.isError && <Notice tone="error">{errorText(loaded.error)}</Notice>}
      {s && loaded.data && (
        <fieldset disabled={!manage} className="flex flex-col gap-6">
          {s.cmpId < 2 && (
            <Notice tone="warning">
              TCF and GPP need a CMP ID: the number IAB Europe issues when it registers ANTIMORA as a consent management platform. Until then they stay off.
              To try them on a test website, you can enter any number from 2 upwards, but never on a live website: ad partners would read your strings as
              coming from the consent platform that owns that number.
            </Notice>
          )}
          <section className="grid gap-5 rounded-xl border border-rule bg-surface p-5 md:grid-cols-2">
            <div className="flex flex-col gap-3">
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={s.tcfEnabled} onChange={(e) => set({ tcfEnabled: e.target.checked })} />
                <span><strong><Term k="TCF">TCF v2.2</Term></strong> (Europe): visitors in the regions below see the TCF banner with purposes and partners; ad tags read the TC string through <code>__tcfapi</code>.</span></label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={s.gppEnabled} onChange={(e) => set({ gppEnabled: e.target.checked })} />
                <span><strong><Term k="GPP">GPP</Term></strong> (US): the GPP string (US national section) follows the visitor's "Do not sell or share" choice and the GPC signal; ad tags read it through <code>__gpp</code>.</span></label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={s.gppStateSections} disabled={!s.gppEnabled} onChange={(e) => set({ gppStateSections: e.target.checked })} />
                <span>Also send the California section for US Pacific visitors</span></label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <TextField label="CMP ID" type="number" min={0} max={4095} value={s.cmpId} onChange={(e) => set({ cmpId: Number(e.target.value) || 0 })} hint="The number IAB Europe gives a registered consent tool. Only needed for TCF." />
              <TextField label="CMP version" type="number" min={1} max={4095} value={s.cmpVersion} onChange={(e) => set({ cmpVersion: Number(e.target.value) || 1 })} />
              <TextField label="Publisher country" maxLength={2} value={s.publisherCc} onChange={(e) => set({ publisherCc: e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) })} hint="Two letters, e.g. IN" />
              <div className="text-xs text-muted">
                Vendor list v{loaded.data.vendorList.version} ({loaded.data.vendorList.vendors} vendors){" "}
                <Badge tone={loaded.data.vendorList.source === "live" ? "notary" : "caution"}>{loaded.data.vendorList.source === "live" ? "from IAB" : "bundled copy"}</Badge>
                {loaded.data.vendorList.source === "bundled" && <span className="mt-1 block">The server couldn't download IAB's list yet; it tries again every hour.</span>}
              </div>
            </div>
            <fieldset className="md:col-span-2">
              <legend className="text-sm font-semibold">TCF applies to visitors in</legend>
              <div className="mt-2 flex flex-wrap gap-4">
                {REGIONS.map(([k, l]) => (
                  <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.tcfRegions.includes(k)}
                    onChange={(e) => set({ tcfRegions: e.target.checked ? [...s.tcfRegions, k] : s.tcfRegions.filter((x) => x !== k) })} />{l}</label>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted">Everyone else keeps the ANTIMORA banner and your region rules.</p>
            </fieldset>
          </section>

          <section className="rounded-xl border border-rule bg-surface p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Partners ({chosen.size || "all"})</h2>
                <p className="mt-0.5 max-w-prose text-sm text-muted">Pick the ad companies this website actually works with. With none picked, every vendor in IAB's list is shown to visitors, which makes the banner very long.</p>
              </div>
              <label className="flex flex-col gap-1 text-sm"><span className="font-semibold">Search</span>
                <input type="search" className="h-10 w-64 rounded-lg border border-rule bg-surface px-3" placeholder="Name or ID" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
            </div>
            {chosen.size > 0 && <div className="mt-3"><Button type="button" variant="quiet" onClick={() => set({ vendorIds: [] })}>Clear selection</Button></div>}
            <div className="mt-3 max-h-[420px] overflow-auto rounded-lg border border-rule">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">IAB vendors</caption>
                <thead className="sticky top-0 border-b border-rule bg-surface text-muted"><tr>{["", "Vendor", "ID", "Consent purposes", "Legitimate interest", "Cookies"].map((h, i) => <th key={i} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-rule">
                  {(vendors.data?.vendors ?? []).slice().sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id))).map((v) => (
                    <tr key={v.id} className={chosen.has(v.id) ? "bg-notary/[0.05]" : ""}>
                      <td className="px-3 py-1.5"><input type="checkbox" aria-label={`Use ${v.name}`} checked={chosen.has(v.id)}
                        onChange={(e) => set({ vendorIds: e.target.checked ? [...(s.vendorIds), v.id] : s.vendorIds.filter((x) => x !== v.id) })} /></td>
                      <td className="px-3 py-1.5">{v.privacyUrl && /^https?:\/\//.test(v.privacyUrl) ? <a href={v.privacyUrl} target="_blank" rel="noopener noreferrer" className="underline">{v.name}</a> : v.name}</td>
                      <td className="px-3 py-1.5 tabular-nums text-muted">{v.id}</td>
                      <td className="px-3 py-1.5 text-xs">{v.purposes.join(", ") || "–"}</td>
                      <td className="px-3 py-1.5 text-xs">{v.legIntPurposes.join(", ") || "–"}</td>
                      <td className="px-3 py-1.5 text-xs">{v.cookieDays ? `${v.cookieDays} days` : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted">Showing {vendors.data?.vendors.length ?? 0} of {vendors.data?.total ?? 0}. Purpose numbers follow IAB's list (1 = store or access information on a device).</p>
          </section>
          {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
          <div><Button type="button" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save"}</Button></div>
        </fieldset>
      )}
    </div>
  );
}
