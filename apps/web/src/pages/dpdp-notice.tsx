import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField, TextField } from "../components/ui";
import { api } from "../lib/api";
import { useCan } from "../lib/hooks";
import { errorText, Panel, TextArea } from "./dpdp-readiness";
import { fmtDateTime } from "../lib/format";
import { Loading } from "../components/Loading";

type Item = { id: string; label: string; detail?: string };
type Purpose = { id: string; name: string; description: string; dataItemIds: string[]; basis: "CONSENT" | "LEGITIMATE_USE"; optional: boolean; retention: string };
type Translation = { title?: string; intro?: string; withdraw?: string; rights?: string; dataItems?: Record<string, { label?: string; detail?: string }>; purposes?: Record<string, { name?: string; description?: string; retention?: string }> };
type Draft = { title: string; intro: string; dataItems: Item[]; purposes: Purpose[]; withdraw: string; withdrawUrl: string; rights: string; rightsUrl: string; complaintUrl: string; translations: Record<string, Translation> };
type Problem = { level: "error" | "warning"; field: string; message: string };
type Loaded = {
  website: { id: string; name: string; publicKey: string }; draft: Draft; suggested: boolean; liveVersion: number | null; bannerLink: boolean; draftSavedAt: string | null;
  versions: { version: number; publishedAt: string; publishedBy: string | null; note: string; reconsent: boolean; sha256: string }[];
  problems: Problem[]; publicPath: string; languages: Record<string, string>;
};
type Templates = {
  languages: string[];
  texts: Record<string, { intro: string; withdraw: string; rights: string }>;
  items: { id: string; labels: Record<string, string> }[];
  purposes: { id: string; dataItemIds: string[]; basis: Purpose["basis"]; optional: boolean; text: Record<string, { name: string; description: string }> }[];
};
const RTL = new Set(["ur", "ks", "sd"]);
const nextId = (prefix: string, xs: { id: string }[]) => { let i = xs.length + 1; while (xs.some((x) => x.id === `${prefix}${i}`)) i++; return `${prefix}${i}`; };

export function DpdpNoticePage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("compliance:manage");
  const qc = useQueryClient();
  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: { id: string; name: string }[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const [siteId, setSiteId] = useState("");
  useEffect(() => { if (!siteId && sites.data?.[0]) setSiteId(sites.data[0].id); }, [sites.data, siteId]);
  const loaded = useQuery({ queryKey: ["dpdp-notice", orgId, siteId], enabled: !!siteId, queryFn: () => api.get<Loaded>(`/organizations/${orgId}/dpdp/notices/${siteId}`) });
  const tpl = useQuery({ queryKey: ["dpdp-notice-templates", orgId], queryFn: () => api.get<Templates>(`/organizations/${orgId}/dpdp/notice-templates`), staleTime: Infinity });
  const [picking, setPicking] = useState<"items" | "purposes" | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [bannerLink, setBannerLink] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [lang, setLang] = useState("");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [flash, setFlash] = useState<{ tone: "success" | "error" | "warning"; text: string } | null>(null);
  const [note, setNote] = useState("");
  const [reconsent, setReconsent] = useState(false);
  useEffect(() => {
    if (!loaded.data) return;
    setD(loaded.data.draft); setBannerLink(loaded.data.bannerLink); setProblems(loaded.data.problems); setDirty(false);
    setLang(Object.keys(loaded.data.draft.translations)[0] ?? "");
  }, [loaded.data]);
  const set = (p: Partial<Draft>) => { if (d) { setD({ ...d, ...p }); setDirty(true); setFlash(null); } };
  const save = useMutation({
    mutationFn: () => api.request<{ problems: Problem[] }>("PUT", `/organizations/${orgId}/dpdp/notices/${siteId}`, { draft: d, bannerLink }),
    onSuccess: (r) => { setProblems(r.problems); setDirty(false); setFlash({ tone: "success", text: "Draft saved. Visitors still see the published version until you publish." }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const publish = useMutation({
    mutationFn: async () => {
      if (dirty) await api.request("PUT", `/organizations/${orgId}/dpdp/notices/${siteId}`, { draft: d, bannerLink });
      return api.post<{ version: number; reconsent: { purpose: string }[]; reconsentFailed: { purpose: string; reason: string }[]; note: string }>(
        `/organizations/${orgId}/dpdp/notices/${siteId}/publish`, { note, reconsent });
    },
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["dpdp-notice", orgId, siteId] });
      setNote(""); setReconsent(false);
      setFlash({ tone: r.reconsentFailed.length ? "warning" : "success", text: `Version ${r.version} published. ${r.note}${r.reconsent.length ? ` Visitors will be asked again for: ${r.reconsent.map((x) => x.purpose).join(", ")}.` : ""}${r.reconsentFailed.length ? ` Could not ask again for: ${r.reconsentFailed.map((x) => `${x.purpose} (${x.reason})`).join(", ")}.` : ""}` });
    },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const errors = problems.filter((p) => p.level === "error");
  const publicUrl = loaded.data ? `${window.location.origin}${loaded.data.publicPath}` : "";
  const langs = loaded.data?.languages ?? {};
  const t: Translation = (lang && d?.translations[lang]) || {};
  const setT = (p: Translation) => d && lang && set({ translations: { ...d.translations, [lang]: { ...t, ...p } } });
  const T = tpl.data;
  const hasTpl = (l: string) => !!T?.texts[l];
  /** Fills only what is still empty, so nothing you wrote is overwritten. */
  const fillEnglish = () => {
    if (!d || !T) return;
    const x = T.texts.en!;
    set({ intro: d.intro.trim() ? d.intro : x.intro, withdraw: d.withdraw.trim() ? d.withdraw : x.withdraw, rights: d.rights.trim() ? d.rights : x.rights });
  };
  const addItems = (ids: string[]) => {
    if (!d || !T) return;
    const add = T.items.filter((x) => ids.includes(x.id) && !d.dataItems.some((y) => y.id === x.id)).map((x) => ({ id: x.id, label: x.labels.en! }));
    set({ dataItems: [...d.dataItems, ...add] });
  };
  const addPurposes = (ids: string[]) => {
    if (!d || !T) return;
    const chosen = T.purposes.filter((p) => ids.includes(p.id) && !d.purposes.some((y) => y.id === p.id));
    const needItems = [...new Set(chosen.flatMap((p) => p.dataItemIds))].filter((id) => !d.dataItems.some((y) => y.id === id));
    const items = [...d.dataItems, ...T.items.filter((x) => needItems.includes(x.id)).map((x) => ({ id: x.id, label: x.labels.en! }))];
    set({ dataItems: items, purposes: [...d.purposes, ...chosen.map((p) => ({ id: p.id, name: p.text.en!.name, description: p.text.en!.description, dataItemIds: [...p.dataItemIds], basis: p.basis, optional: p.optional, retention: "" }))] });
  };
  /**
   * Fills empty fields of one language, but only where your English is still the ready-made English: a
   * translation must say the same as your notice, so text you wrote yourself is left for you to translate.
   */
  const fillLanguage = (l: string) => {
    if (!d || !T?.texts[l]) return;
    const cur: Translation = d.translations[l] ?? {};
    const x = T.texts[l]!, en = T.texts.en!;
    const fill = (mine: string | undefined, english: string, tplEnglish: string, tplLang: string) => (mine?.trim() ? mine : english.trim() === tplEnglish ? tplLang : mine ?? "");
    const items = { ...cur.dataItems };
    for (const it of d.dataItems) {
      const lib = T.items.find((y) => y.id === it.id);
      if (lib?.labels[l] && !items[it.id]?.label?.trim() && it.label.trim() === lib.labels.en) items[it.id] = { ...items[it.id], label: lib.labels[l] };
    }
    const ps = { ...cur.purposes };
    for (const p of d.purposes) {
      const lib = T.purposes.find((y) => y.id === p.id);
      const tx = lib?.text[l];
      if (lib && tx) ps[p.id] = { ...ps[p.id], name: fill(ps[p.id]?.name, p.name, lib.text.en!.name, tx.name), description: fill(ps[p.id]?.description, p.description, lib.text.en!.description, tx.description) };
    }
    set({ translations: { ...d.translations, [l]: { ...cur, intro: fill(cur.intro, d.intro, en.intro, x.intro), withdraw: fill(cur.withdraw, d.withdraw, en.withdraw, x.withdraw),
      rights: fill(cur.rights, d.rights, en.rights, x.rights), dataItems: items, purposes: ps } } });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Privacy notice">
        The notice people read before they consent (section 5, Rule 3): each item of personal data, why it's used, and how to withdraw consent, use their
        rights and complain to the Data Protection Board. Each website gets its own public page, linked from the consent banner.
      </PageHeader>
      {sites.isLoading ? <Loading /> : !sites.data?.length ? <Empty title="No websites yet">Add a website first.</Empty> : (
        <SelectField label="Website" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          {sites.data.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </SelectField>
      )}
      {loaded.isError && <Notice tone="error">{errorText(loaded.error)}</Notice>}
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {loaded.data && d && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {loaded.data.liveVersion ? <Badge tone="good">Version {loaded.data.liveVersion} is live</Badge> : <Badge tone="caution">Not published yet</Badge>}
            {loaded.data.liveVersion && <a className="font-semibold text-notary underline" href={publicUrl} target="_blank" rel="noreferrer">Open the public page</a>}
            {loaded.data.suggested && <span className="text-muted">Started from your records of processing and consent purposes. Check every line.</span>}
          </div>
          {problems.length > 0 && (
            <Notice tone={errors.length ? "error" : "warning"}>
              <p className="font-semibold">{errors.length ? "Fix these before publishing" : "Worth checking"}</p>
              <ul className="list-disc pl-5">{problems.map((p, i) => <li key={i}>{p.message}</li>)}</ul>
            </Notice>
          )}
          <fieldset disabled={!manage} className="flex flex-col gap-6">
            <Panel title="Introduction" actions={T && (!d.intro.trim() || !d.withdraw.trim() || !d.rights.trim()) ? <Button variant="secondary" onClick={fillEnglish}>Use ready-made text</Button> : undefined}
              description={T && (!d.intro.trim() || !d.withdraw.trim() || !d.rights.trim()) ? "Ready-made text fills the introduction, withdrawal and rights sections where they are empty. Edit it to fit how you work." : undefined}>
              <TextField label="Title" value={d.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
              <TextArea label="Introduction" value={d.intro} maxLength={4000} rows={4} onChange={(v) => set({ intro: v })} hint="Who you are and what this notice covers, in plain language." />
            </Panel>

            <Panel title="Personal data (itemised)" description="One line per item, as people would recognise it: name, email address, delivery address, payment card (last 4 digits)…"
              actions={<div className="flex flex-wrap gap-2">
                {T && <Button variant="secondary" onClick={() => setPicking(picking === "items" ? null : "items")} aria-expanded={picking === "items"}>Add common items</Button>}
                <Button variant="secondary" onClick={() => set({ dataItems: [...d.dataItems, { id: nextId("d", d.dataItems), label: "" }] })}>Add item</Button></div>}>
              {picking === "items" && T && <Picker options={T.items.map((x) => ({ id: x.id, label: x.labels.en! }))} taken={d.dataItems.map((x) => x.id)}
                onAdd={(ids) => { addItems(ids); setPicking(null); }} onCancel={() => setPicking(null)} note="Common items come with translations in eight Indian languages." />}
              {d.dataItems.length === 0 && <p className="text-sm text-muted">No items yet.</p>}
              {d.dataItems.map((x, i) => (
                <div key={x.id} className="grid items-end gap-2 md:grid-cols-[1fr_1.4fr_auto]">
                  <TextField label={`Item ${i + 1}`} value={x.label} maxLength={200} onChange={(e) => set({ dataItems: d.dataItems.map((y) => (y.id === x.id ? { ...y, label: e.target.value } : y)) })} />
                  <TextField label="Detail (optional)" value={x.detail ?? ""} maxLength={500} onChange={(e) => set({ dataItems: d.dataItems.map((y) => (y.id === x.id ? { ...y, detail: e.target.value } : y)) })} />
                  <Button variant="quiet" aria-label={`Remove ${x.label || "item"}`} onClick={() => set({ dataItems: d.dataItems.filter((y) => y.id !== x.id), purposes: d.purposes.map((p) => ({ ...p, dataItemIds: p.dataItemIds.filter((z) => z !== x.id) })) })}>Remove</Button>
                </div>
              ))}
            </Panel>

            <Panel title="Purposes" description="What each use of the data is for, the goods or services it enables, and which items it needs."
              actions={<div className="flex flex-wrap gap-2">
                {T && <Button variant="secondary" onClick={() => setPicking(picking === "purposes" ? null : "purposes")} aria-expanded={picking === "purposes"}>Add common purposes</Button>}
                <Button variant="secondary" onClick={() => set({ purposes: [...d.purposes, { id: nextId("p", d.purposes), name: "", description: "", dataItemIds: [], basis: "CONSENT", optional: true, retention: "" }] })}>Add purpose</Button></div>}>
              {picking === "purposes" && T && <Picker options={T.purposes.map((p) => ({ id: p.id, label: p.text.en!.name, hint: p.optional ? "optional" : "needed for the service" }))} taken={d.purposes.map((x) => x.id)}
                onAdd={(ids) => { addPurposes(ids); setPicking(null); }} onCancel={() => setPicking(null)} note="The data each purpose uses is added too. Fill in how long you keep it." />}
              {d.purposes.map((p) => {
                const up = (q: Partial<Purpose>) => set({ purposes: d.purposes.map((y) => (y.id === p.id ? { ...y, ...q } : y)) });
                return (
                  <div key={p.id} className="flex flex-col gap-3 rounded-lg border border-rule p-4">
                    <div className="grid gap-3 md:grid-cols-[1.2fr_1fr_auto]">
                      <TextField label="Purpose" value={p.name} maxLength={200} onChange={(e) => up({ name: e.target.value })} />
                      <SelectField label="Basis" value={p.basis} onChange={(e) => up({ basis: e.target.value as Purpose["basis"] })}>
                        <option value="CONSENT">Consent</option><option value="LEGITIMATE_USE">Legitimate use (section 7)</option>
                      </SelectField>
                      <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={p.optional} onChange={(e) => up({ optional: e.target.checked })} />Optional</label>
                    </div>
                    <TextArea label="What it enables" value={p.description} maxLength={2000} onChange={(v) => up({ description: v })} hint="Specific goods, services or uses, e.g. “Deliver your order and send delivery updates by SMS.”" />
                    <fieldset>
                      <legend className="mb-1 text-sm font-semibold">Data it uses</legend>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {d.dataItems.map((x) => (
                          <label key={x.id} className="flex items-center gap-1.5 text-sm">
                            <input type="checkbox" checked={p.dataItemIds.includes(x.id)} onChange={(e) => up({ dataItemIds: e.target.checked ? [...p.dataItemIds, x.id] : p.dataItemIds.filter((z) => z !== x.id) })} />
                            {x.label || "(unnamed)"}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <div className="grid items-end gap-3 md:grid-cols-[1fr_auto]">
                      <TextField label="How long it's kept" value={p.retention} maxLength={500} onChange={(e) => up({ retention: e.target.value })} hint="Match your retention rules, e.g. “3 years after your last order”" />
                      <Button variant="quiet" onClick={() => set({ purposes: d.purposes.filter((y) => y.id !== p.id) })}>Remove purpose</Button>
                    </div>
                  </div>
                );
              })}
            </Panel>

            <Panel title="Withdrawal, rights and complaints" description="Rule 3(c): how people withdraw consent (as easily as they gave it), use their rights, and complain to the Board.">
              <TextArea label="How to withdraw consent" value={d.withdraw} maxLength={2000} onChange={(v) => set({ withdraw: v })} />
              <TextField label="Withdrawal link (optional)" value={d.withdrawUrl} maxLength={500} placeholder="https://" onChange={(e) => set({ withdrawUrl: e.target.value })} />
              <TextArea label="How to use your rights" value={d.rights} maxLength={2000} onChange={(v) => set({ rights: v })} />
              <TextField label="Rights and grievance link" value={d.rightsUrl} maxLength={500} placeholder="https://" onChange={(e) => set({ rightsUrl: e.target.value })} hint="Your privacy request portal" />
              <TextField label="Data Protection Board link" value={d.complaintUrl} maxLength={500} onChange={(e) => set({ complaintUrl: e.target.value })} />
              <p className="text-sm text-muted">The contact person and grievance period come from <Link className="underline" to={`/o/${orgId}/dpdp#profile`}>your DPDP profile</Link>.</p>
            </Panel>

            <Panel title="Languages" description="People can read the notice in English or any of the 22 languages of the Eighth Schedule (section 5(3)). Headings and ready-made text are built in for Hindi, Bengali, Marathi, Tamil, Telugu, Gujarati, Kannada and Malayalam; elsewhere, untranslated parts show in English.">
              <div className="flex flex-wrap items-end gap-3">
                <SelectField label="Language" value={lang} onChange={(e) => setLang(e.target.value)}>
                  <option value="">Choose…</option>
                  {Object.entries(langs).filter(([k]) => k !== "en").map(([k, v]) => <option key={k} value={k}>{v}{d.translations[k] ? " ✓" : ""}</option>)}
                </SelectField>
                {lang && !d.translations[lang] && <Button variant="secondary" onClick={() => (hasTpl(lang) ? fillLanguage(lang) : setT({}))}>Add {langs[lang]}{hasTpl(lang) ? " with ready-made text" : ""}</Button>}
                {lang && d.translations[lang] && hasTpl(lang) && <Button variant="secondary" onClick={() => fillLanguage(lang)}>Fill empty fields with ready-made text</Button>}
                {lang && d.translations[lang] && <Button variant="danger" onClick={() => { const { [lang]: _gone, ...rest } = d.translations; set({ translations: rest }); }}>Remove {langs[lang]}</Button>}
              </div>
              {lang && d.translations[lang] && hasTpl(lang) && (
                <p className="text-sm text-muted">Ready-made text is filled in only where your English is still the ready-made English (from “Use ready-made text”, “Add common items” and “Add common purposes”). Anything you wrote or changed yourself still needs translating, and a fluent speaker should check it all before you publish.</p>
              )}
              {lang && d.translations[lang] && (
                <div className="flex flex-col gap-3" lang={lang} dir={RTL.has(lang) ? "rtl" : undefined}>
                  <TextField label={`Title (${d.title || "Privacy notice"})`} value={t.title ?? ""} onChange={(e) => setT({ title: e.target.value })} />
                  <TextArea label="Introduction" hint={d.intro} value={t.intro ?? ""} onChange={(v) => setT({ intro: v })} />
                  {d.dataItems.map((x) => (
                    <TextField key={x.id} label={x.label || "Item"} value={t.dataItems?.[x.id]?.label ?? ""}
                      onChange={(e) => setT({ dataItems: { ...t.dataItems, [x.id]: { ...t.dataItems?.[x.id], label: e.target.value } } })} />
                  ))}
                  {d.purposes.map((p) => (
                    <div key={p.id} className="grid gap-2 rounded-lg border border-rule p-3">
                      <TextField label={p.name || "Purpose"} value={t.purposes?.[p.id]?.name ?? ""} onChange={(e) => setT({ purposes: { ...t.purposes, [p.id]: { ...t.purposes?.[p.id], name: e.target.value } } })} />
                      <TextArea label="What it enables" hint={p.description} value={t.purposes?.[p.id]?.description ?? ""} onChange={(v) => setT({ purposes: { ...t.purposes, [p.id]: { ...t.purposes?.[p.id], description: v } } })} />
                      <TextField label="How long it's kept" value={t.purposes?.[p.id]?.retention ?? ""} onChange={(e) => setT({ purposes: { ...t.purposes, [p.id]: { ...t.purposes?.[p.id], retention: e.target.value } } })} />
                    </div>
                  ))}
                  <TextArea label="How to withdraw consent" hint={d.withdraw} value={t.withdraw ?? ""} onChange={(v) => setT({ withdraw: v })} />
                  <TextArea label="How to use your rights" hint={d.rights} value={t.rights ?? ""} onChange={(v) => setT({ rights: v })} />
                </div>
              )}
            </Panel>

            <Panel title="Save and publish">
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={bannerLink} onChange={(e) => { setBannerLink(e.target.checked); setDirty(true); }} />
                <span>Link this notice from the consent banner on this website (shown next to the buttons, in the visitor's language when available).</span></label>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => save.mutate()} disabled={save.isPending || !dirty}>{save.isPending ? "Saving…" : dirty ? "Save draft" : "Draft saved"}</Button>
              </div>
              <TextField label="What changed (kept with the version)" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={reconsent} onChange={(e) => setReconsent(e.target.checked)} />
                <span>Ask visitors to choose again. Use this when purposes or data change: consent is only valid for what the notice described. Their consent records will point to this version.</span></label>
              <div><Button onClick={() => publish.mutate()} disabled={publish.isPending || errors.length > 0}>{publish.isPending ? "Publishing…" : "Publish"}</Button></div>
            </Panel>
          </fieldset>

          {loaded.data.versions.length > 0 && (
            <Panel title="Published versions" description="Each version is kept unchanged with its fingerprint, so you can show what a person saw when they consented.">
              <ul className="flex flex-col divide-y divide-rule text-sm">
                {loaded.data.versions.map((v) => (
                  <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><strong>Version {v.version}</strong> · {fmtDateTime(v.publishedAt)} · {v.publishedBy ?? "someone"}{v.reconsent ? " · visitors asked again" : ""}{v.note ? ` · ${v.note}` : ""}</span>
                    <span className="flex items-center gap-3">
                      <code className="text-xs text-muted" title="SHA-256">{v.sha256.slice(0, 12)}…</code>
                      <a className="text-notary underline" href={`${publicUrl}?v=${v.version}`} target="_blank" rel="noreferrer">View</a>
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

function Picker({ options, taken, onAdd, onCancel, note }: { options: { id: string; label: string; hint?: string }[]; taken: string[]; onAdd: (ids: string[]) => void; onCancel: () => void; note: string }) {
  const [sel, setSel] = useState<string[]>([]);
  const open = options.filter((o) => !taken.includes(o.id));
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-rule bg-paper p-4">
      {open.length === 0 ? <p className="text-sm text-muted">All of them are already in the notice.</p> : (
        <fieldset>
          <legend className="sr-only">Choose what to add</legend>
          <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
            {open.map((o) => (
              <label key={o.id} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={sel.includes(o.id)} onChange={(e) => setSel(e.target.checked ? [...sel, o.id] : sel.filter((x) => x !== o.id))} />
                <span>{o.label}{o.hint && <span className="text-muted"> · {o.hint}</span>}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <p className="text-xs text-muted">{note}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!sel.length} onClick={() => onAdd(sel)}>Add {sel.length || ""} selected</Button>
        <Button variant="quiet" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
