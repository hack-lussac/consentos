import { z } from "zod";
import { emailSchema, safeText } from "./common.js";

/**
 * NIST SP 800-63B: length-based, no composition rules, allow all printable chars incl. spaces/unicode.
 * Max 128 chars bounds Argon2 work per request. Breached-password screening happens server-side.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters`)
  .refine((v) => v.trim().length > 0, "Password cannot be only spaces")
  .refine((v) => new Set(v).size >= 4, "Password is too repetitive");

export const registerSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    displayName: safeText(100).pipe(z.string().min(1, "Enter your name")),
  })
  .strict()
  .refine(
    (d) =>
      !d.password.toLowerCase().includes(d.email.split("@")[0]!.toLowerCase()) || d.email.split("@")[0]!.length < 4,
    {
      message: "Password must not contain your email name",
      path: ["password"],
    },
  );
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z
  .object({
    email: emailSchema,
    // Do not apply the full policy at login: legacy/imported passwords must still be checkable.
    password: z.string().min(1).max(PASSWORD_MAX),
  })
  .strict();
export type LoginInput = z.infer<typeof loginSchema>;

/** Opaque single-use tokens (email verification, reset, invitation): 32 random bytes base64url = 43 chars. */
export const opaqueTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Invalid or expired link");

export const forgotPasswordSchema = z.object({ email: emailSchema }).strict();
export const resetPasswordSchema = z.object({ token: opaqueTokenSchema, password: passwordSchema }).strict();
export const verifyEmailSchema = z.object({ token: opaqueTokenSchema }).strict();

export const totpCodeSchema = z.string().regex(/^\d{6}$/, "Enter the 6-digit code");
export const recoveryCodeSchema = z.string().regex(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/, "Invalid recovery code");
export const mfaVerifySchema = z
  .object({
    challengeToken: opaqueTokenSchema.optional(),
    code: totpCodeSchema.optional(),
    recoveryCode: recoveryCodeSchema.optional(),
  })
  .strict()
  .refine((d) => Boolean(d.code) !== Boolean(d.recoveryCode), { message: "Provide either a code or a recovery code" });
