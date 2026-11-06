import { paginationQuerySchema } from "@consentos/validation";
import type { ApiOperation } from "../../openapi/types.js";
import { auditFilters } from "./audit.routes.js";

const A = "Audit log";
const scoped = { 403: "Missing permission", 404: "Not found, or not a member" };
export const auditOperations: ApiOperation[] = [
  {
    method: "get",
    path: "/organizations/{orgId}/audit-logs",
    tag: A,
    summary: "List audit events (newest first)",
    auth: "bearer",
    permission: "audit_log:read",
    query: paginationQuerySchema.merge(auditFilters),
    responses: { 200: "Events and nextCursor", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/audit-logs/verify",
    tag: A,
    summary: "Verify the hash chain",
    auth: "bearer",
    permission: "audit_log:read",
    responses: { 200: "Verdict (valid, or the first broken sequence number)", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/audit-logs/export",
    tag: A,
    summary: "Export as CSV",
    auth: "bearer",
    permission: "audit_log:export",
    query: auditFilters,
    responses: { 200: "text/csv download", ...scoped },
  },
];
