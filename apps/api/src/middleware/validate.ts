import type { RequestHandler } from "express";
import type { ZodType } from "zod";
import { ValidationError, type FieldError } from "../common/errors.js";
import type { ZodError } from "zod";

/** Field errors expose paths and rule messages only - never the submitted values. */
export function zodToFieldErrors(err: ZodError): FieldError[] {
  return err.issues.map((i) => ({ path: i.path.map(String).join(".") || "(root)", message: i.message }));
}

type Schemas = { body?: ZodType; query?: ZodType; params?: ZodType };

/**
 * Validates and REPLACES req.body / params with parsed output, so handlers only see
 * normalised, allow-listed fields. Parsed query is stored on res.locals.query
 * (Express 5 makes req.query a read-only getter).
 */
export function validate(schemas: Schemas): RequestHandler {
  return (req, res, next) => {
    const issues: FieldError[] = [];
    for (const part of ["params", "query", "body"] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const r = schema.safeParse(part === "body" ? (req.body ?? {}) : req[part]);
      if (!r.success) {
        issues.push(...zodToFieldErrors(r.error).map((f) => ({ ...f, path: `${part}.${f.path}` })));
        continue;
      }
      if (part === "body") req.body = r.data;
      else if (part === "params") req.params = r.data as typeof req.params;
      else res.locals.query = r.data;
    }
    if (issues.length) {
      next(new ValidationError(issues));
      return;
    }
    next();
  };
}
