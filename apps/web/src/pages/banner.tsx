import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { BannerPlus } from "../components/BannerPlus";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, SelectField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
// The banner's own design, wording and region logic, shared with the SDK so the preview matches the live banner.
import {
  BUILTIN_TEXTS, DEFAULT_DESIGN, DEFAULT_RULES, LANGUAGE_NAMES, REGIONS, buttonStyle, containerStyle, designFor, enabledLanguages, ruleFor, textsFor, withVariant,
  type AbTest, type BannerDesign, type BannerSettings, type Mode, type Region, type TextKey,
} from "../../../sdk/src/banner";
import { fmtDate } from "../lib/format";
import { Loading } from "../components/Loading";

type Website = { id: string; name: string };
type Loaded = { websiteName: string; publicKey: string | null; draft: BannerSettings; published: BannerSettings | null; version: number; publishedAt: string | null; publishedBy: string | null; unpublishedChanges: boolean };

const REGION_LABEL: Record<Region, string> = { IN: "India", EU: "European Union / EEA", UK: "United Kingdom", "US-CA": "US Pacific (California)", US: "Rest of the US", OTHER: "Everywhere else" };
const REGION_LAW: Record<Region, string> = { IN: "DPDP Act: consent first", EU: "GDPR + ePrivacy: consent first", UK: "UK GDPR + PECR: consent first", "US-CA": "CCPA/CPRA: opt-out allowed, honour GPC", US: "State laws: opt-out mostly allowed", OTHER: "Safest default: consent first" };
const CONSENT_FIRST: Region[] = ["IN", "EU", "UK"];
const MODE_LABEL: Record<Mode, string> = { OPT_IN: "Ask first (opt-in)", OPT_OUT: "Run, let people opt out", NOTICE: "Notice only" };
const TEXT_FIELDS: { key: TextKey; label: string; long?: boolean; when?: string }[] = [
  { key: "title", label: "Title" }, { key: "body", label: "Message", long: true, when: "Ask first" },
  { key: "accept", label: "Accept button" }, { key: "reject", label: "Reject button" }, { key: "customize", label: "Customize button" },
  { key: "optOutBody", label: "Message", long: true, when: "Opt-out regions" }, { key: "doNotSell", label: "Opt-out link", when: "Opt-out regions" },
  { key: "noticeBody", label: "Message", long: true, when: "Notice only" }, { key: "ok", label: "OK button", when: "Opt-out and notice" },
  { key: "preferences", label: "Preferences title" }, { key: "save", label: "Save button" }, { key: "reconsent", label: "Re-consent message", long: true },
  { key: "privacy", label: "Privacy link" }, { key: "language", label: "Language menu label" },
];
const COLORS: { key: keyof BannerDesign; label: string }[] = [
  { key: "background", label: "Background" }, { key: "text", label: "Text" }, { key: "accent", label: "Buttons" }, { key: "accentText", label: "Button text" }, { key: "border", label: "Borders" },
];
const errorText = (e: unknown) => (e instanceof ApiError ? (e.fieldErrors ? `${e.message} ${JSON.stringify(e.fieldErrors)}` : e.message) : "Something went wrong. Try again.");

/** WCAG contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

export function BannerPage() {
  const { orgId = "" } = useParams();
  const manage = useCan(orgId)("website:manage");
  const qc = useQueryClient();
  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: Website[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const [siteId, setSiteId] = useState("");
  useEffect(() => { if (!siteId && sites.data?.[0]) setSiteId(sites.data[0].id); }, [sites.data, siteId]);
  const loaded = useQuery({ queryKey: ["banner", orgId, siteId], enabled: !!siteId, queryFn: () => api.get<Loaded>(`/organizations/${orgId}/websites/${siteId}/banner`) });
  const [s, setS] = useState<BannerSettings>({});
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (loaded.data) { setS(loaded.data.draft ?? {}); setDirty(false); } }, [loaded.data]);
  const [tab, setTab] = useState<"look" | "text" | "regions" | "ab">("look");
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const update = (next: BannerSettings) => { setS(next); setDirty(true); setFlash(null); };

  const save = useMutation({
    mutationFn: () => api.request("PUT", `/organizations/${orgId}/websites/${siteId}/banner`, s),
    onSuccess: async () => { setDirty(false); await qc.invalidateQueries({ queryKey: ["banner", orgId, siteId] }); setFlash({ tone: "success", text: "Draft saved. Visitors still see the published version." }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });
  const publish = useMutation({
    mutationFn: async () => {
      if (dirty) await api.request("PUT", `/organizations/${orgId}/websites/${siteId}/banner`, s);
      return api.post<{ version: number; note: string }>(`/organizations/${orgId}/websites/${siteId}/banner/publish`);
    },
    onSuccess: async (r) => { setDirty(false); await qc.invalidateQueries({ queryKey: ["banner", orgId, siteId] }); setFlash({ tone: "success", text: `Published version ${r.version}. ${r.note}` }); },
    onError: (e) => setFlash({ tone: "error", text: errorText(e) }),
  });

  const design = designFor(s);
  const langs = enabledLanguages(s);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Banner design and rules">
        Choose how the consent banner looks, what it says in each language, and how it behaves in each region. Changes go live when you publish.
      </PageHeader>

      {sites.isLoading ? <Loading /> : !sites.data?.length ? <Empty title="No websites yet">Add a website on the Websites page first.</Empty> : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <SelectField label="Website" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              {sites.data.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </SelectField>
            {loaded.data && (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-muted">
                  {loaded.data.version ? `Live: version ${loaded.data.version}${loaded.data.publishedBy ? ` by ${loaded.data.publishedBy}` : ""}` : "Live: built-in defaults"}
                </span>
                {(dirty || loaded.data.unpublishedChanges) && <Badge tone="caution">Unpublished changes</Badge>}
                {manage && <Button variant="secondary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save draft"}</Button>}
                {manage && <Button disabled={publish.isPending || (!dirty && !loaded.data.unpublishedChanges && loaded.data.version > 0)} onClick={() => publish.mutate()}>{publish.isPending ? "Publishing…" : "Publish"}</Button>}
              </div>
            )}
          </div>
          {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
          {siteId && loaded.data && <BannerPlus orgId={orgId} siteId={siteId} dirty={dirty} abEnabled={!!loaded.data.draft?.ab?.enabled} manage={manage} />}
          {loaded.isError && <Notice tone="error">{errorText(loaded.error)}</Notice>}

          {loaded.data && (
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
              <section className="rounded-xl border border-rule bg-surface p-5">
                <div role="tablist" aria-label="Banner settings" className="mb-5 flex gap-1 border-b border-rule">
                  {([["look", "Look"], ["text", "Wording & languages"], ["regions", "Regions"], ["ab", "A/B test"]] as const).map(([k, l]) => (
                    <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                      className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === k ? "border-notary text-notary" : "border-transparent text-muted hover:text-ink"}`}>{l}</button>
                  ))}
                </div>
                <fieldset disabled={!manage} className="min-w-0">
                  {tab === "look" && <LookTab s={s} design={design} update={update} />}
                  {tab === "text" && <TextTab s={s} langs={langs} update={update} />}
                  {tab === "regions" && <RegionsTab s={s} langs={langs} update={update} />}
                  {tab === "ab" && <AbTab s={s} langs={langs} update={update} orgId={orgId} />}
                </fieldset>
              </section>
              <Preview s={s} siteName={loaded.data.websiteName} langs={langs} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function LookTab({ s, design, update }: { s: BannerSettings; design: BannerDesign; update: (n: BannerSettings) => void }) {
  const set = (patch: Partial<BannerDesign>) => update({ ...s, design: { ...(s.design ?? {}), ...patch } });
  const textRatio = contrast(design.background, design.text), buttonRatio = contrast(design.accent, design.accentText);
  return (
    <div className="flex flex-col gap-5">
      <fieldset>
        <legend className="text-sm font-semibold">Layout</legend>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {([["box", "Box at the bottom"], ["bar", "Full-width bar"], ["modal", "Centre of the screen"]] as const).map(([k, l]) => (
            <label key={k} className={`cursor-pointer rounded-lg border p-3 text-sm ${design.layout === k ? "border-notary bg-notary/10 font-semibold" : "border-rule"}`}>
              <input type="radio" name="layout" className="sr-only" checked={design.layout === k} onChange={() => set({ layout: k })} />{l}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-semibold">Colours</legend>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {COLORS.map(({ key, label }) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input type="color" value={String(design[key])} onChange={(e) => set({ [key]: e.target.value })} className="h-9 w-11 cursor-pointer rounded border border-rule bg-surface" />
              <span>{label}<span className="block text-xs text-muted">{String(design[key])}</span></span>
            </label>
          ))}
        </div>
        {(textRatio < 4.5 || buttonRatio < 4.5) && (
          <div className="mt-3"><Notice tone="warning">
            Low contrast ({textRatio < 4.5 ? `text ${textRatio.toFixed(1)}:1` : ""}{textRatio < 4.5 && buttonRatio < 4.5 ? ", " : ""}{buttonRatio < 4.5 ? `buttons ${buttonRatio.toFixed(1)}:1` : ""}).
            Aim for at least 4.5:1 so everyone can read the banner.
          </Notice></div>
        )}
      </fieldset>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-semibold">Corner rounding: {design.radius}px</span>
        <input type="range" min={0} max={32} value={design.radius} onChange={(e) => set({ radius: Number(e.target.value) })} />
      </label>
      <SelectField label="Font" value={design.font} onChange={(e) => set({ font: e.target.value as BannerDesign["font"] })}>
        <option value="system">System font (fastest)</option><option value="inherit">Same as my website</option>
      </SelectField>
      <div><Button type="button" variant="quiet" onClick={() => update({ ...s, design: { ...DEFAULT_DESIGN } })}>Reset to the default look</Button></div>
    </div>
  );
}

function TextTab({ s, langs, update }: { s: BannerSettings; langs: string[]; update: (n: BannerSettings) => void }) {
  const [edit, setEdit] = useState(langs[0] ?? "en");
  useEffect(() => { if (!langs.includes(edit)) setEdit(langs[0] ?? "en"); }, [langs, edit]);
  const toggle = (l: string) => {
    const next = langs.includes(l) ? langs.filter((x) => x !== l) : [...langs, l];
    if (next.length) update({ ...s, languages: next });
  };
  const own = s.texts?.[edit] ?? {};
  const setText = (k: TextKey, v: string) => update({ ...s, texts: { ...(s.texts ?? {}), [edit]: { ...own, [k]: v } } });
  return (
    <div className="flex flex-col gap-5">
      <fieldset>
        <legend className="text-sm font-semibold">Languages on the banner</legend>
        <p className="mt-0.5 text-sm text-muted">The banner opens in the visitor's browser language when it's switched on here, otherwise in the first language. Visitors can switch languages on the banner.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {Object.keys(BUILTIN_TEXTS).map((l) => (
            <label key={l} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${langs.includes(l) ? "border-notary bg-notary/10 text-notary" : "border-rule"}`}>
              <input type="checkbox" className="sr-only" checked={langs.includes(l)} onChange={() => toggle(l)} />{LANGUAGE_NAMES[l]}
            </label>
          ))}
        </div>
        {langs.some((l) => l !== "en") && <p className="mt-2 text-xs text-muted">Built-in translations are provided for convenience. Have a native speaker review them before going live.</p>}
      </fieldset>
      <div className="flex flex-wrap items-end justify-between gap-3 border-t border-rule pt-4">
        <SelectField label="Edit wording for" value={edit} onChange={(e) => setEdit(e.target.value)}>
          {langs.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}
        </SelectField>
        <p className="max-w-xs text-xs text-muted">Leave a field empty to use the built-in wording shown in grey. {"{site}"} becomes your website's name.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {TEXT_FIELDS.map(({ key, label, long, when }) => (
          <label key={key} className={`flex flex-col gap-1 text-sm ${long ? "sm:col-span-2" : ""}`}>
            <span className="font-semibold">{label}{when && <span className="font-normal text-muted"> ({when})</span>}</span>
            {long ? (
              <textarea rows={2} lang={edit} className="rounded-lg border border-rule bg-surface p-2.5" placeholder={BUILTIN_TEXTS[edit]?.[key]} value={own[key] ?? ""} onChange={(e) => setText(key, e.target.value)} maxLength={1200} />
            ) : (
              <input lang={edit} className="h-10 rounded-lg border border-rule bg-surface px-3" placeholder={BUILTIN_TEXTS[edit]?.[key]} value={own[key] ?? ""} onChange={(e) => setText(key, e.target.value)} maxLength={200} />
            )}
          </label>
        ))}
      </div>
    </div>
  );
}

function RegionsTab({ s, langs, update }: { s: BannerSettings; langs: string[]; update: (n: BannerSettings) => void }) {
  const set = (r: Region, patch: Record<string, unknown>) => update({ ...s, rules: { ...(s.rules ?? {}), [r]: { ...(s.rules?.[r] ?? {}), ...patch } } });
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        The region comes from the visitor's time zone, which is approximate. For exact countries, your site can set <code>window.AntimoraRegion = "IN"</code> (or
        a two-letter country code from your CDN) before the ANTIMORA snippet.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Rules by region</caption>
          <thead className="border-b border-rule text-muted">
            <tr>{["Region", "Banner", "Reject button", "Honour GPC", "Default language"].map((h) => <th key={h} scope="col" className="px-2 py-2 font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {REGIONS.map((r) => {
              const rule = ruleFor(s, r);
              const locked = CONSENT_FIRST.includes(r);
              return (
                <tr key={r} className="align-top">
                  <td className="px-2 py-2.5"><span className="font-semibold">{REGION_LABEL[r]}</span><span className="block text-xs text-muted">{REGION_LAW[r]}</span></td>
                  <td className="px-2 py-2.5">
                    <select aria-label={`Banner in ${REGION_LABEL[r]}`} className="h-9 rounded-lg border border-rule bg-surface px-2" value={rule.mode} onChange={(e) => set(r, { mode: e.target.value })}>
                      {(Object.keys(MODE_LABEL) as Mode[]).map((m) => <option key={m} value={m} disabled={locked && m !== "OPT_IN"}>{MODE_LABEL[m]}</option>)}
                    </select>
                    {locked && <span className="mt-1 block text-xs text-muted">Only opt-in is lawful here.</span>}
                  </td>
                  <td className="px-2 py-2.5">
                    <input type="checkbox" aria-label={`Reject button in ${REGION_LABEL[r]}`} checked={rule.showReject} disabled={rule.mode !== "OPT_IN"} onChange={(e) => set(r, { showReject: e.target.checked })} />
                    {rule.mode === "OPT_IN" && !rule.showReject && <span className="mt-1 block text-xs text-danger">Refusing must be as easy as accepting.</span>}
                  </td>
                  <td className="px-2 py-2.5"><input type="checkbox" aria-label={`Honour GPC in ${REGION_LABEL[r]}`} checked={rule.honorGpc} onChange={(e) => set(r, { honorGpc: e.target.checked })} /></td>
                  <td className="px-2 py-2.5">
                    <select aria-label={`Default language in ${REGION_LABEL[r]}`} className="h-9 rounded-lg border border-rule bg-surface px-2" value={rule.language ?? ""} onChange={(e) => set(r, { language: e.target.value || undefined })}>
                      <option value="">Browser language</option>
                      {langs.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        Opt-out and notice regions run your tags before the visitor chooses. With "Honour GPC" on, a browser sending the Global Privacy Control signal is
        treated as having opted out of advertising (the sale or sharing of personal data).
      </p>
      <div><Button type="button" variant="quiet" onClick={() => update({ ...s, rules: { ...DEFAULT_RULES } })}>Reset to the defaults (ask first everywhere)</Button></div>
    </div>
  );
}

/** A faithful drawing of the banner: same colours, layout, wording and buttons as the SDK renders. */
function Preview({ s, siteName, langs }: { s: BannerSettings; siteName: string; langs: string[] }) {
  const [region, setRegion] = useState<Region>("IN");
  const [lang, setLang] = useState(langs[0] ?? "en");
  const [view, setView] = useState<"banner" | "prefs">("banner");
  const [version, setVersion] = useState<"A" | "B">("A");
  useEffect(() => { if (!langs.includes(lang)) setLang(langs[0] ?? "en"); }, [langs, lang]);
  const testing = !!s.ab?.enabled;
  const shown = withVariant(s, testing ? version : "A");
  const d = designFor(shown), t = textsFor(shown, lang, siteName || "Your website"), rule = ruleFor(s, region);
  const css = (text: string): CSSProperties => Object.fromEntries(text.split(";").filter(Boolean).map((decl) => {
    const i = decl.indexOf(":");
    return [decl.slice(0, i).trim().replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase()), decl.slice(i + 1).trim()];
  }));
  const box = useMemo(() => css(containerStyle(d)), [d]);
  const btn = (primary: boolean) => css(buttonStyle(d, primary));
  const buttons: [string, boolean][] = rule.mode === "OPT_IN"
    ? [[t.accept, true], ...(rule.showReject ? [[t.reject, true] as [string, boolean]] : []), [t.customize, false]]
    : [[t.ok, true], ...(rule.mode === "OPT_OUT" ? [[t.doNotSell, false] as [string, boolean]] : []), [t.customize, false]];

  return (
    <section className="flex flex-col gap-3 xl:sticky xl:top-4 xl:self-start">
      <div className="flex flex-wrap items-end gap-2">
        <SelectField label="Preview as a visitor in" value={region} onChange={(e) => setRegion(e.target.value as Region)}>
          {REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}
        </SelectField>
        <SelectField label="Language" value={lang} onChange={(e) => setLang(e.target.value)}>
          {langs.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}
        </SelectField>
        <SelectField label="Screen" value={view} onChange={(e) => setView(e.target.value as "banner" | "prefs")}>
          <option value="banner">First screen</option><option value="prefs">Preferences</option>
        </SelectField>
        {testing && (
          <SelectField label="Version" value={version} onChange={(e) => setVersion(e.target.value as "A" | "B")}>
            <option value="A">A (current)</option><option value="B">B (test)</option>
          </SelectField>
        )}
      </div>
      {/* transform makes the banner's position:fixed relative to this frame */}
      <div aria-label="Banner preview" className="relative h-[460px] overflow-hidden rounded-xl border border-rule bg-[#eef1f5]" style={{ transform: "translateZ(0)" }}>
        <div className="p-6 text-[#556]" aria-hidden="true">
          <div className="h-5 w-40 rounded bg-[#d5dae2]" /><div className="mt-4 h-3 w-4/5 rounded bg-[#dde2e9]" /><div className="mt-2 h-3 w-3/5 rounded bg-[#dde2e9]" />
          <div className="mt-6 grid grid-cols-3 gap-3">{[0, 1, 2].map((i) => <div key={i} className="h-24 rounded bg-[#dde2e9]" />)}</div>
        </div>
        {d.layout === "modal" && <div className="absolute inset-0 bg-black/30" />}
        <div style={box} lang={lang} role="presentation">
          {view === "banner" ? (
            <>
              <h2 style={{ fontSize: 18, fontWeight: 700, margin: "0 0 8px", color: "inherit" }}>{t.title}</h2>
              <p style={{ margin: "0 0 16px", opacity: 0.85 }}>{rule.mode === "OPT_OUT" ? t.optOutBody : rule.mode === "NOTICE" ? t.noticeBody : t.body}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{buttons.map(([label, primary]) => <button key={label} type="button" tabIndex={-1} style={btn(primary)}>{label}</button>)}</div>
            </>
          ) : (
            <>
              <h2 style={{ fontSize: 18, fontWeight: 700, margin: "0 0 12px", color: "inherit" }}>{t.preferences}</h2>
              {["Functional", "Analytics", "Advertising"].map((c) => (
                <label key={c} style={{ display: "flex", gap: 10, padding: "8px 0", borderTop: `1px solid ${d.border}` }}><input type="checkbox" readOnly tabIndex={-1} style={{ accentColor: d.accent }} /><strong>{c}</strong></label>
              ))}
              <button type="button" tabIndex={-1} style={{ marginTop: 12, ...btn(true) }}>{t.save}</button>
            </>
          )}
          <div style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between", marginTop: 12 }}>
            <span style={{ textDecoration: "underline" }}>{t.privacy}</span>
            {langs.length > 1 && <span style={{ border: `1px solid ${d.border}`, borderRadius: 6, padding: "3px 8px" }}>{LANGUAGE_NAMES[lang]} ▾</span>}
          </div>
        </div>
      </div>
      <p className="text-xs text-muted">
        {MODE_LABEL[rule.mode]} in {REGION_LABEL[region]}.{" "}
        {rule.mode === "OPT_IN" ? "Optional tags wait for the visitor's choice." : `Optional tags run until the visitor objects${rule.honorGpc ? "; advertising stays off for browsers sending GPC" : ""}.`}
      </p>
    </section>
  );
}

/** A/B test of the banner's look and wording. Region rules always stay the same in both versions. */
function AbTab({ s, langs, update, orgId }: { s: BannerSettings; langs: string[]; update: (n: BannerSettings) => void; orgId: string }) {
  const ab: AbTest = s.ab ?? { enabled: false, id: "", split: 50 };
  const lang = langs[0] ?? "en";
  const bText = ab.b?.texts?.[lang] ?? {};
  const bDesign = ab.b?.design ?? {};
  const base = designFor(s);
  const setAb = (patch: Partial<AbTest>) => update({ ...s, ab: { ...ab, ...patch } });
  const setText = (k: TextKey, v: string) => setAb({ b: { ...(ab.b ?? {}), texts: { ...(ab.b?.texts ?? {}), [lang]: { ...bText, [k]: v } } } });
  const setDesign = (patch: Partial<BannerDesign>) => setAb({ b: { ...(ab.b ?? {}), design: { ...bDesign, ...patch } } });
  const started = ab.id.startsWith("t") ? new Date(parseInt(ab.id.slice(1), 36)) : null;
  const promote = () => {
    const merged = withVariant({ ...s, ab: { ...ab, enabled: true } }, "B") ?? s;
    update({ ...merged, ab: { ...ab, enabled: false } });
  };
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted">
        Show a second version of the banner to part of your visitors and compare how many choose, accept or reject. Only the look and wording change;
        the rules for each region and an equally visible Reject button stay the same in both versions.
      </p>
      {ab.enabled ? (
        <Notice tone="info">
          Test running{started && !Number.isNaN(started.getTime()) ? ` since ${fmtDate(started)}` : ""} once published. Results:{" "}
          <Link to={`/o/${orgId}/banner-analytics`} className="font-semibold underline">Banner analytics</Link>.
        </Notice>
      ) : ab.id ? <Notice tone="info">The last test is stopped. Start a new one to compare again.</Notice> : null}
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-semibold">Visitors who see version B: {ab.split}%</span>
        <input type="range" min={1} max={99} value={ab.split} onChange={(e) => setAb({ split: Number(e.target.value) })} />
      </label>
      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-semibold">Version B ({LANGUAGE_NAMES[lang]} wording; empty = same as A)</legend>
        {(["title", "body", "accept", "reject"] as const).map((k) => (
          <label key={k} className="flex flex-col gap-1 text-sm">
            <span>{k === "title" ? "Title" : k === "body" ? "Message" : k === "accept" ? "Accept button" : "Reject button"}</span>
            {k === "body"
              ? <textarea rows={2} className="rounded-lg border border-rule bg-surface p-2.5" value={bText[k] ?? ""} placeholder={textsFor(s, lang, "{site}")[k]} onChange={(e) => setText(k, e.target.value)} maxLength={1200} />
              : <input className="h-10 rounded-lg border border-rule bg-surface px-3" value={bText[k] ?? ""} placeholder={textsFor(s, lang, "{site}")[k]} onChange={(e) => setText(k, e.target.value)} maxLength={200} />}
          </label>
        ))}
        <div className="grid grid-cols-2 gap-3">
          <SelectField label="Layout" value={bDesign.layout ?? base.layout} onChange={(e) => setDesign({ layout: e.target.value as BannerDesign["layout"] })}>
            <option value="box">Box at the bottom</option><option value="bar">Full-width bar</option><option value="modal">Centre of the screen</option>
          </SelectField>
          <label className="flex items-end gap-2 text-sm">
            <input type="color" value={bDesign.accent ?? base.accent} onChange={(e) => setDesign({ accent: e.target.value })} className="h-10 w-11 rounded border border-rule" />
            <span className="pb-2">Button colour</span>
          </label>
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        {!ab.enabled
          ? <Button type="button" onClick={() => setAb({ enabled: true, id: `t${Date.now().toString(36)}` })}>Start test</Button>
          : <>
              <Button type="button" variant="secondary" onClick={() => setAb({ enabled: false })}>Stop test</Button>
              <Button type="button" variant="secondary" onClick={promote}>Make B the banner for everyone</Button>
            </>}
      </div>
      <p className="text-xs text-muted">Starting, stopping or changing a test takes effect when you publish. A new test assigns visitors afresh.</p>
    </div>
  );
}
