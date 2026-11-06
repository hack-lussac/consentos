import type { ZodType } from "zod";

/** One documented operation. Paths are relative to /api/v1 and use OpenAPI {param} syntax. */
export interface ApiOperation {
  method: "get" | "post" | "patch" | "put" | "delete";
  path: string;
  tag: string;
  summary: string;
  description?: string;
  auth: "none" | "bearer" | "refresh-cookie" | "api-key-bearer";
  /** Org-scoped permission required (documented; enforced by requirePermission). */
  permission?: string;
  body?: ZodType;
  query?: ZodType;
  /** Response status -> description. Error bodies are RFC 9457 problem documents. */
  responses: Record<number, string>;
}
