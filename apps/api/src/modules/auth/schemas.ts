import { z } from "zod";
import { opaqueTokenSchema, passwordSchema, recoveryCodeSchema, totpCodeSchema } from "@consentos/validation";

/** Request schemas for auth routes that are not in @consentos/validation; shared by routes and OpenAPI. */
export const mfaChallengeBody = z
  .strictObject({
    challengeToken: opaqueTokenSchema,
    code: totpCodeSchema.optional(),
    recoveryCode: recoveryCodeSchema.optional(),
  })
  .refine((d) => Boolean(d.code) !== Boolean(d.recoveryCode), { message: "Provide either a code or a recovery code" });
/** Re-authentication accepts any stored password (login rule), not the creation policy. */
export const reauthPassword = z.string().min(1).max(128);

export const changePasswordBody = z.strictObject({ currentPassword: reauthPassword, newPassword: passwordSchema });
