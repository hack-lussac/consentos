import { z } from "zod";
import { PERMISSIONS } from "@consentos/shared-types";
import { roleKeySchema, safeText } from "@consentos/validation";

/** Request schemas for the organizations module: used by the routes AND the OpenAPI document. */
export const memberParams = z.object({ orgId: z.string().uuid(), userId: z.string().uuid() });
export const invitationParams = z.object({ orgId: z.string().uuid(), invitationId: z.string().uuid() });
export const roleParams = z.object({ orgId: z.string().uuid(), roleKey: roleKeySchema });
export const permissionList = z.array(z.enum(PERMISSIONS)).min(1).max(PERMISSIONS.length);
export const invitationAcceptBody = z.strictObject({
  token: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/, "Invalid invitation"),
});
export const memberUpdateBody = z
  .strictObject({ roleKey: roleKeySchema.optional(), status: z.enum(["active", "suspended"]).optional() })
  .refine((b) => b.roleKey || b.status, "Nothing to update");
export const roleCreateBody = z.strictObject({
  key: z.string().regex(/^custom:[a-z0-9-]{2,40}$/, "Use custom:<lowercase-name>"),
  name: safeText(80).pipe(z.string().min(2)),
  description: safeText(300).optional(),
  permissions: permissionList,
});
export const roleUpdateBody = z
  .strictObject({
    name: safeText(80).pipe(z.string().min(2)).optional(),
    description: safeText(300).optional(),
    permissions: permissionList.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");
