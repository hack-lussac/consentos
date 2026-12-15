import { z } from "zod";

export const orgParams = z.object({
  orgId: z.string().uuid(),
});

export const keyBody = z.object({
  name: z.string().trim().min(2).max(100),
  scopes: z.array(
    z.enum(["consent:read", "consent:write", "privacy:read"]),
  ).min(1).max(10),
  expiresAt: z.string().datetime().optional(),
});

export const webhookBody = z.object({
  name: z.string().trim().min(2).max(100),
  url: z.string().url().max(2048),
  events: z.array(
    z.enum([
      "consent.created",
      "consent.updated",
      "consent.withdrawn",
      "privacy_request.created",
      "privacy_request.updated",
      "banner.published",
      "breach.created",
      "breach.updated",
      "breach.notified",
      "dpdp.erasure_notice",
      "dpdp.erasure_due",
      "dpdp.guardian_consent",
    ]),
  ).min(1).max(20),
  format: z.enum(["signed", "slack", "teams", "jira"]).default("signed"),
  config: z.object({ projectKey: z.string().trim().max(10).optional(), issueType: z.string().trim().max(40).optional() }).default({}),
  /** Jira only: the Atlassian account email and an API token, "email:token". Stored encrypted, never returned. */
  credentials: z.string().max(400).optional(),
});

export const idParams = z.object({
  orgId: z.string().uuid(),
  id: z.string().uuid(),
});

export const machinePrivacyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  status: z.string().max(40).optional(),
});

export const webhookActiveBody = z.object({
  isActive: z.boolean(),
});

export const deliveryListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
