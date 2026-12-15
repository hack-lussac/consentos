import { z } from "zod";

export const cookieCategory = z.enum(["NECESSARY", "FUNCTIONAL", "ANALYTICS", "ADVERTISING", "UNCLASSIFIED"]);
export const scanParams = z.object({ orgId: z.string().uuid(), websiteId: z.string().uuid() });
export const scanIdParams = z.object({ orgId: z.string().uuid(), scanId: z.string().uuid() });
export const cookieIdParams = z.object({ orgId: z.string().uuid(), cookieId: z.string().uuid() });
export const scanMode = z.enum(["auto", "browser", "http"]);
export const createScanBody = z.strictObject({ origin: z.string().url().max(500), mode: scanMode.optional() });
export const orgOnlyParams = z.object({ orgId: z.string().uuid() });
export const scanChangesParams = z.object({ orgId: z.string().uuid(), websiteId: z.string().uuid(), scanId: z.string().uuid() });
export const alertIdParams = z.object({ orgId: z.string().uuid(), alertId: z.string().uuid() });
export const scheduleBody = z.strictObject({
  origin: z.string().url().max(500),
  frequency: z.enum(["DAILY", "WEEKLY"]),
  enabled: z.boolean(),
  notifyEmails: z.boolean().default(true),
});
export const alertListQuery = z.object({
  websiteId: z.string().uuid().optional(),
  includeAcknowledged: z.enum(["true", "false"]).optional(),
});
export const updateCookieBody = z.strictObject({
  category: cookieCategory.optional(),
  purpose: z.string().trim().max(1000).optional(),
  provider: z.string().trim().max(200).nullable().optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");

export const acceptSuggestionsBody = z.strictObject({ ids: z.array(z.string().uuid()).min(1).max(500).optional() });
