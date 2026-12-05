import { z } from "zod";

/** Must match apps/sdk/src/banner.ts. */
export const LANGUAGES = ["en", "hi", "bn", "ta", "te", "mr", "gu", "kn", "ml", "fr", "de", "es", "it", "nl", "pt", "pl"] as const;
export const REGIONS = ["IN", "EU", "UK", "US-CA", "US", "OTHER"] as const;
export const TEXT_KEYS = ["title", "body", "reconsent", "accept", "reject", "customize", "save", "preferences", "privacy",
  "optOutBody", "doNotSell", "noticeBody", "ok", "language"] as const;
/** Regions whose law requires consent before optional cookies: only opt-in is allowed there. */
export const CONSENT_FIRST: readonly string[] = ["IN", "EU", "UK"];

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #1a2b3c");
const lang = z.enum(LANGUAGES);
const texts = z.strictObject(Object.fromEntries(TEXT_KEYS.map((k) => [k, z.string().max(k === "body" || k.endsWith("Body") || k === "reconsent" ? 1200 : 200).optional()])) as Record<(typeof TEXT_KEYS)[number], z.ZodOptional<z.ZodString>>);
const rule = z.strictObject({
  mode: z.enum(["OPT_IN", "OPT_OUT", "NOTICE"]).optional(),
  showReject: z.boolean().optional(),
  honorGpc: z.boolean().optional(),
  language: lang.optional(),
});

const design = z.strictObject({
  layout: z.enum(["bar", "box", "modal"]).optional(),
  background: color.optional(), text: color.optional(), accent: color.optional(), accentText: color.optional(), border: color.optional(),
  radius: z.number().int().min(0).max(32).optional(),
  font: z.enum(["system", "inherit"]).optional(),
});

export const bannerSettings = z.strictObject({
  design: design.optional(),
  /** A/B test of look and wording; rules by region are never tested. */
  ab: z.strictObject({
    enabled: z.boolean(),
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    split: z.number().int().min(1).max(99),
    b: z.strictObject({ design: design.optional(), texts: z.partialRecord(lang, texts).optional() }).optional(),
  }).optional(),
  languages: z.array(lang).min(1).max(LANGUAGES.length).refine((a) => new Set(a).size === a.length, "Each language once").optional(),
  texts: z.partialRecord(lang, texts).optional(),
  rules: z.partialRecord(z.enum(REGIONS), rule).optional(),
}).superRefine((s, ctx) => {
  for (const r of CONSENT_FIRST) {
    const m = s.rules?.[r as (typeof REGIONS)[number]]?.mode;
    if (m && m !== "OPT_IN")
      ctx.addIssue({ code: "custom", path: ["rules", r, "mode"], message: `${r === "IN" ? "India (DPDP Act)" : r === "EU" ? "The EU (GDPR)" : "The UK (UK GDPR)"} requires consent before optional cookies, so only opt-in is allowed.` });
  }
});
export type BannerSettings = z.infer<typeof bannerSettings>;
