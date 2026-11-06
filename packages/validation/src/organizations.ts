import { z } from "zod";
import { SYSTEM_ORG_ROLES } from "@consentos/shared-types";
import { emailSchema, safeText } from "./common.js";

/** Slugs that would collide with routes, subdomains or be confusing/abusable. */
export const RESERVED_SLUGS = new Set([
  "admin",
  "api",
  "app",
  "auth",
  "billing",
  "cdn",
  "consentos",
  "dashboard",
  "docs",
  "help",
  "login",
  "logout",
  "mail",
  "new",
  "privacy",
  "register",
  "root",
  "security",
  "settings",
  "status",
  "support",
  "system",
  "terms",
  "www",
]);

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/, "Use 3-48 lowercase letters, digits or hyphens")
  .refine((s) => !s.includes("--"), "Avoid consecutive hyphens")
  .refine((s) => !RESERVED_SLUGS.has(s), "This name is reserved");

export const DATA_REGIONS = ["in", "eu", "us"] as const;
export type DataRegion = (typeof DATA_REGIONS)[number];

export const createOrganizationSchema = z
  .object({
    name: safeText(120).pipe(z.string().min(2, "Name is too short")),
    slug: slugSchema,
    dataRegion: z.enum(DATA_REGIONS),
  })
  .strict();
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

/** dataRegion deliberately absent: immutable after creation (ADR-0005). */
export const updateOrganizationSchema = z
  .object({ name: safeText(120).pipe(z.string().min(2)).optional() })
  .strict()
  .refine((d) => Object.keys(d).length > 0, "Nothing to update");

export const roleKeySchema = z.union([
  z.enum(SYSTEM_ORG_ROLES),
  z.string().regex(/^custom:[a-z0-9-]{2,40}$/, "Invalid role"),
]);

export const createInvitationSchema = z.object({ email: emailSchema, roleKey: roleKeySchema }).strict();
