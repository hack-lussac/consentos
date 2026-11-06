import { z, type ZodType } from "zod";
import type { ApiOperation } from "./types.js";

const problem = {
  type: "object",
  required: ["type", "title", "status", "detail", "instance", "code"],
  properties: {
    type: { type: "string", format: "uri" },
    title: { type: "string" },
    status: { type: "integer" },
    detail: { type: "string" },
    instance: { type: "string", description: "Request ID" },
    code: { type: "string" },
    errors: {
      type: "array",
      items: { type: "object", properties: { path: { type: "string" }, message: { type: "string" } } },
    },
  },
};

function schemaOf(t: ZodType): Record<string, unknown> {
  // "input": document what clients send (before transforms); unrepresentable refinements become {}.
  const s = z.toJSONSchema(t, { io: "input", unrepresentable: "any", target: "draft-2020-12" }) as Record<
    string,
    unknown
  >;
  delete s.$schema;
  return s;
}

function queryParameters(t: ZodType) {
  const s = schemaOf(t) as { properties?: Record<string, unknown>; required?: string[] };
  return Object.entries(s.properties ?? {}).map(([name, schema]) => ({
    name,
    in: "query",
    required: (s.required ?? []).includes(name),
    schema,
  }));
}

/** Builds an OpenAPI 3.1 document from the module operation registries. */
export function buildOpenApi(operations: readonly ApiOperation[], info: { version: string }) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of operations) {
    const params = [...op.path.matchAll(/\{([A-Za-z]+)\}/g)].map((m) => ({
      name: m[1],
      in: "path",
      required: true,
      schema: m[1] === "roleKey" ? { type: "string" } : { type: "string", format: "uuid" },
    }));
    const responses: Record<string, unknown> = {};
    for (const [status, description] of Object.entries(op.responses)) {
      const code = Number(status);
      responses[status] =
        code >= 400
          ? {
              description,
              content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } },
            }
          : code === 204 || code === 202
            ? { description }
            : { description, content: { "application/json": { schema: { type: "object" } } } };
    }
    const security =
      op.auth === "bearer" ? [{ bearerAuth: [] }] : op.auth === "refresh-cookie" ? [{ refreshCookie: [] }] : op.auth === "api-key-bearer" ? [{ apiKeyBearer: [] }] : [];
    (paths[op.path] ??= {})[op.method] = {
      tags: [op.tag],
      summary: op.summary,
      ...(op.description || op.permission
        ? {
            description: [op.description, op.permission ? `Requires permission \`${op.permission}\`.` : ""]
              .filter(Boolean)
              .join("\n\n"),
          }
        : {}),
      operationId: `${op.method}${op.path.replace(/\{([A-Za-z]+)\}/g, "By_$1").replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ""))}`,
      security,
      ...(op.permission ? { "x-permission": op.permission } : {}),
      parameters: [...params, ...(op.query ? queryParameters(op.query) : [])],
      ...(op.body
        ? { requestBody: { required: true, content: { "application/json": { schema: schemaOf(op.body) } } } }
        : {}),
      responses,
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "ConsentOS API",
      version: info.version,
      description:
        "ConsentOS supports privacy and compliance activities and evidence; it does not certify compliance. Errors use RFC 9457 problem documents.",
    },
    servers: [{ url: "/api/v1" }],
    tags: [...new Set(operations.map((o) => o.tag))].map((name) => ({ name })),
    paths,
    components: {
      schemas: { Problem: problem },
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT (EdDSA), 15 minutes" },
        apiKeyBearer: { type: "http", scheme: "bearer", bearerFormat: "ConsentOS API key (cos_live_...)", description: "Use the API key as a Bearer token. Required scopes are enforced per endpoint." },
        refreshCookie: {
          type: "apiKey",
          in: "cookie",
          name: "__Host-cos_rt",
          description: "Also requires headers Origin (allow-listed) and X-CSRF-Intent: 1",
        },
      },
    },
  };
}
