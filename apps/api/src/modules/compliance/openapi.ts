import type { ApiOperation } from "../../openapi/types.js";
import {
  activityBody, assessmentBody, approvalBody, controlMapBody, dpiaBody,
  evidenceBody, evidenceQuery, findingBody, frameworkQuery, listQuery,
  riskBody,
} from "./compliance.schemas.js";

const tag = "Compliance";
const scoped = { 401: "Authentication required", 403: "Missing permission", 404: "Not found" };
const base = "/organizations/{orgId}/compliance";

export const complianceOperations: ApiOperation[] = [
  ...([
    ["activities", "Processing activities", activityBody],
    ["dpias", "DPIA assessments", dpiaBody],
    ["risks", "Privacy risks", riskBody],
    ["assessments", "Compliance assessments", assessmentBody],
  ] as const).flatMap(([resource, label, body]) => [
    {
      method: "get" as const,
      path: `${base}/${resource}`,
      tag, summary: `List ${label.toLowerCase()}`,
      auth: "bearer" as const, permission: "compliance:read",
      query: listQuery,
      responses: { 200: label, ...scoped },
    },
    {
      method: "post" as const,
      path: `${base}/${resource}`,
      tag, summary: `Create ${label.toLowerCase().replace(/s$/, "")}`,
      auth: "bearer" as const, permission: "compliance:manage",
      body,
      responses: { 201: `${label} created`, ...scoped },
    },
  ]),
  {
    method: "post",
    path: `${base}/assessments/{itemId}/findings`,
    tag, summary: "Add an assessment finding",
    auth: "bearer", permission: "compliance:manage",
    body: findingBody,
    responses: { 201: "Finding created", ...scoped },
  },
  {
    method: "patch",
    path: `${base}/findings/{itemId}`,
    tag, summary: "Update a compliance finding",
    auth: "bearer", permission: "compliance:manage",
    body: findingBody.partial(),
    responses: { 200: "Finding updated", ...scoped },
  },
  {
    method: "get",
    path: `${base}/framework-controls`,
    tag, summary: "List framework controls",
    auth: "bearer", permission: "compliance:read",
    query: frameworkQuery,
    responses: { 200: "Framework controls", ...scoped },
  },
  {
    method: "get",
    path: `${base}/assessments/{itemId}/controls`,
    tag, summary: "List assessment control mappings",
    auth: "bearer", permission: "compliance:read",
    responses: { 200: "Assessment controls", ...scoped },
  },
  {
    method: "put",
    path: `${base}/assessments/{itemId}/controls`,
    tag, summary: "Map a framework control to an assessment",
    auth: "bearer", permission: "compliance:manage",
    body: controlMapBody,
    responses: { 200: "Control mapping saved", ...scoped },
  },
  {
    method: "get",
    path: `${base}/evidence`,
    tag, summary: "List compliance evidence",
    auth: "bearer", permission: "compliance:read",
    query: evidenceQuery,
    responses: { 200: "Evidence records", ...scoped },
  },
  {
    method: "post",
    path: `${base}/evidence`,
    tag, summary: "Add compliance evidence",
    auth: "bearer", permission: "compliance:manage",
    body: evidenceBody,
    responses: { 201: "Evidence created", ...scoped },
  },
  {
    method: "post",
    path: `${base}/assessments/{itemId}/decision`,
    tag, summary: "Record an assessment decision",
    auth: "bearer", permission: "compliance:manage",
    body: approvalBody,
    responses: { 200: "Assessment decision recorded", ...scoped },
  },
  {
    method: "get",
    path: `${base}/due-items`,
    tag, summary: "List compliance items due for action",
    auth: "bearer", permission: "compliance:read",
    responses: { 200: "Due items", ...scoped },
  },
  {
    method: "get",
    path: `${base}/export`,
    tag, summary: "Export compliance summary",
    auth: "bearer", permission: "compliance:read",
    responses: { 200: "Compliance summary JSON", ...scoped },
  },
  {
    method: "get",
    path: `${base}/posture`,
    tag, summary: "Automated compliance posture checks evaluated from live ConsentOS data",
    auth: "bearer", permission: "compliance:read",
    responses: { 200: "Posture score and checks", ...scoped },
  },
  {
    method: "post",
    path: `${base}/assessments/{itemId}/auto-evaluate`,
    tag, summary: "Apply the automated checks to an assessment's controls and attach evidence",
    auth: "bearer", permission: "compliance:manage",
    responses: { 200: "Controls updated", 400: "Assessment completed", ...scoped },
  },
];
