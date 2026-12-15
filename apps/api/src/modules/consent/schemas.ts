import { z } from "zod";
import { safeText } from "@consentos/validation";

/** Request schemas for the consent module: shared by routes and the OpenAPI document. */
export const originSchema = z
  .string()
  .max(200)
  .refine((o) => {
    // A mobile app is registered as app://<Android package name or iOS bundle id>.
    if (/^app:\/\/[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){1,8}$/.test(o)) return true;
    try {
      const u = new URL(o);
      return (u.protocol === "https:" || u.protocol === "http:") && u.origin === o;
    } catch {
      return false;
    }
  }, "Use an exact origin such as https://www.example.com (no path or trailing slash), or app://com.example.app for a mobile app");

export const purposeKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, "Use 2-40 lowercase letters, digits or underscores, starting with a letter");
export const subjectKind = z.enum(["user", "visitor"]);
export const jurisdiction = z
  .string()
  .regex(/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/, "Use an ISO 3166 code such as IN, DE or US-CA");
const decision = z.strictObject({ purpose: purposeKey, action: z.enum(["grant", "deny", "withdraw"]) });
const decisions = z.array(decision).min(1).max(30);

export const websiteCreateBody = z.strictObject({
  name: safeText(120).pipe(z.string().min(2)),
  origins: z.array(originSchema).min(1).max(20),
  collectIpHash: z.boolean().optional(),
});
export const websiteUpdateBody = z
  .strictObject({
    name: safeText(120).pipe(z.string().min(2)).optional(),
    status: z.enum(["active", "disabled"]).optional(),
    origins: z.array(originSchema).min(1).max(20).optional(),
    collectIpHash: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");

const consentText = safeText(10_000, { multiline: true }).pipe(
  z.string().min(10, "Write the text people will see (at least 10 characters)"),
);
const noticeUrl = z
  .string()
  .url()
  .max(500)
  .refine((u) => u.startsWith("https://"), "Use an https:// link")
  .nullable()
  .optional();
export const purposeCreateBody = z.strictObject({
  key: purposeKey,
  name: safeText(80).pipe(z.string().min(2)),
  description: safeText(1000, { multiline: true }).pipe(z.string().min(2)),
  legalBasis: z.enum([
    "consent",
    "contract",
    "legal_obligation",
    "vital_interests",
    "public_task",
    "legitimate_interests",
    "dpdp_legitimate_use",
  ]),
  isEssential: z.boolean().optional(),
  expiresAfterDays: z.number().int().min(1).max(3650).nullable().optional(),
  text: consentText,
  noticeUrl,
});
export const purposeUpdateBody = z
  .strictObject({
    name: safeText(80).pipe(z.string().min(2)).optional(),
    description: safeText(1000, { multiline: true }).pipe(z.string().min(2)).optional(),
    status: z.enum(["active", "archived"]).optional(),
    expiresAfterDays: z.number().int().min(1).max(3650).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");
export const versionBody = z.strictObject({ text: consentText, noticeUrl });

const subjectRef = safeText(200).pipe(z.string().min(1, "Enter the person’s ID"));
export const adminRecordBody = z.strictObject({
  websiteId: z.string().uuid(),
  subjectRef,
  subjectKind: subjectKind.default("user"),
  decisions,
  jurisdiction: jurisdiction.optional(),
});
export const subjectBody = z.strictObject({ subjectRef, subjectKind: subjectKind.default("user") });
export const adminWithdrawBody = z.strictObject({
  websiteId: z.string().uuid(),
  subjectRef,
  subjectKind: subjectKind.default("user"),
  purposes: z.array(purposeKey).max(30).optional(),
});

/** Browser-generated visitor IDs must look random: short or guessable IDs are refused. */
export const publicConsentBody = z.strictObject({
  subjectRef: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/, "Visitor IDs must be 16-128 random URL-safe characters"),
  decisions,
  method: z.enum(["banner", "preference_center"]).default("banner"),
  jurisdiction: jurisdiction.optional(),
  sdkVersion: z
    .string()
    .regex(/^[0-9A-Za-z.+-]{1,32}$/)
    .optional(),
});

export const analyticsQuery = z
  .object({ websiteId: z.string().uuid().optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() })
  .transform((q) => {
    const to = q.to ?? new Date();
    const from = q.from ?? new Date(to.getTime() - 30 * 86_400_000);
    return { ...q, from, to };
  })
  .refine(
    (q) => q.from < q.to && q.to.getTime() - q.from.getTime() <= 366 * 86_400_000,
    "Use a range of at most 366 days",
  );
