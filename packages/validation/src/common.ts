import { z } from "zod";

export const uuidSchema = z.string().uuid();

/** Normalised email: trimmed, lower-cased, RFC 5321 length limit. */
export const emailSchema = z
  .string()
  .trim()
  .max(254, "Email is too long")
  .email("Enter a valid email address")
  .transform((v) => v.toLowerCase());

export const PAGINATION_MAX_LIMIT = 100;
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(PAGINATION_MAX_LIMIT).default(25),
  cursor: z
    .string()
    .max(512)
    .regex(/^[A-Za-z0-9_-]+$/, "Invalid cursor")
    .optional(),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

// Intentional control-character regexes: they exist to REJECT control characters in user text.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_SINGLE_LINE = /[\u0000-\u001F\u007F]/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_MULTILINE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/; // allows \t \n \r

/** Rejects control characters (tab/newline allowed only when multiline) in free text. */
export const safeText = (max: number, opts: { multiline?: boolean } = {}) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !(opts.multiline ? CONTROL_CHARS_MULTILINE : CONTROL_CHARS_SINGLE_LINE).test(v), {
      message: "Contains invalid characters",
    });
