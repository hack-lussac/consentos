import { CONSENT_FIRST, LANGUAGES, TEXT_KEYS, type BannerSettings } from "./banner.schemas.js";

/** The built-in look, used when a colour is not set. Must match apps/sdk/src/banner.ts. */
export const DEFAULT_DESIGN = { background: "#101827", text: "#ffffff", accent: "#2563eb", accentText: "#ffffff", border: "#334155" };

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
/** WCAG contrast ratio between two #rrggbb colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return Math.round(((x! + 0.05) / (y! + 0.05)) * 100) / 100;
}

export interface Finding { level: "problem" | "warning" | "ok"; text: string }
const LANG_NAME: Record<string, string> = { en: "English", hi: "Hindi", bn: "Bengali", ta: "Tamil", te: "Telugu", mr: "Marathi", gu: "Gujarati", kn: "Kannada", ml: "Malayalam", fr: "French", de: "German", es: "Spanish", it: "Italian", nl: "Dutch", pt: "Portuguese", pl: "Polish" };

/**
 * A plain check of a banner before it goes live. Problems should be fixed; warnings are worth a look.
 * It reads the settings only: it cannot see your site or judge whether the wording is accurate.
 */
export function checkBanner(s: BannerSettings, opts: { hasPrivacyUrl?: boolean } = {}): Finding[] {
  const out: Finding[] = [];
  const d = { ...DEFAULT_DESIGN, ...(s.design ?? {}) } as typeof DEFAULT_DESIGN;
  const test = (variant: string, dd: typeof DEFAULT_DESIGN) => {
    const t = contrast(dd.background, dd.text);
    if (t < 4.5) out.push({ level: "problem", text: `${variant}: the text is hard to read on the background (contrast ${t}:1; at least 4.5:1 is needed).` });
    const b = contrast(dd.accent, dd.accentText);
    if (b < 4.5) out.push({ level: "problem", text: `${variant}: the main button's text is hard to read (contrast ${b}:1; at least 4.5:1 is needed).` });
    const e = contrast(dd.background, dd.accent);
    if (e < 3) out.push({ level: "warning", text: `${variant}: the main button barely stands out from the background (${e}:1). People may not see it.` });
  };
  test("Banner", d);
  if (s.ab?.enabled && s.ab.b?.design) test("Version B", { ...d, ...s.ab.b.design } as typeof DEFAULT_DESIGN);

  const langs = s.languages ?? ["en"];
  const needed = ["title", "body", "accept", "reject", "customize"] as const;
  for (const l of langs) {
    if (l === "en") continue;
    const t = s.texts?.[l] ?? {};
    const missing = needed.filter((k) => !t[k]);
    if (missing.length === needed.length) out.push({ level: "warning", text: `${LANG_NAME[l] ?? l} is switched on but has no wording of its own, so visitors will see the built-in translation. Read it to be sure it says what you mean.` });
    else if (missing.length) out.push({ level: "warning", text: `${LANG_NAME[l] ?? l} is missing: ${missing.join(", ")}. Those parts fall back to the built-in wording.` });
  }
  if (!langs.includes("en")) out.push({ level: "warning", text: "English is not switched on. Visitors whose language you have not added will see the first language in your list." });

  const rules = s.rules ?? {};
  for (const r of CONSENT_FIRST) {
    const rule = rules[r as keyof typeof rules];
    if (rule?.showReject === false) out.push({ level: "problem", text: `${r === "IN" ? "India" : r === "EU" ? "The EU" : "The UK"}: the "Reject" button is hidden. Refusing must be as easy as accepting.` });
  }
  const us = rules["US-CA"] ?? rules.US;
  if (us?.honorGpc === false) out.push({ level: "warning", text: "Do-not-track signals (Global Privacy Control) are ignored for the US. California treats that signal as an opt-out request." });
  if (!rules.IN) out.push({ level: "ok", text: "India uses opt-in: nothing optional loads until the visitor agrees." });

  const all = Object.values(s.texts ?? {}).flatMap((t) => Object.values(t ?? {}));
  if (all.some((v) => typeof v === "string" && /\b(by (continuing|using|browsing)|continue to use)\b/i.test(v))) out.push({ level: "problem", text: "The wording says that continuing to use the site counts as agreeing. Consent has to be a clear choice, not a side effect of browsing." });
  if (all.some((v) => typeof v === "string" && /\b(we value your privacy|your privacy matters)\b/i.test(v)) && !all.some((v) => typeof v === "string" && /(cookie|data|track)/i.test(v))) out.push({ level: "warning", text: "The wording talks about privacy but never says what is collected. Say plainly what the cookies or data are for." });
  if (opts.hasPrivacyUrl === false) out.push({ level: "warning", text: "This website has no privacy notice address set. The banner should link to it." });
  if (s.ab?.enabled && !s.ab.b) out.push({ level: "warning", text: "The A/B test is on but version B has no changes, so both versions look the same." });
  void LANGUAGES; void TEXT_KEYS;
  if (!out.some((f) => f.level !== "ok")) out.unshift({ level: "ok", text: "No problems found in the settings." });
  return out;
}
