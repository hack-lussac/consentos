import type { ApiOperation } from "../../openapi/types.js";
import { createScanBody, updateCookieBody } from "./cookie.schemas.js";

const tag = "Cookie management";
const scoped = { 401: "Authentication required", 403: "Missing permission", 404: "Not found" };

export const cookieOperations: ApiOperation[] = [
  {
    method: "post",
    path: "/organizations/{orgId}/websites/{websiteId}/cookie-scans",
    tag, summary: "Start a website cookie scan",
    auth: "bearer", permission: "website:manage",
    body: createScanBody,
    responses: { 201: "Cookie scan created", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/websites/{websiteId}/cookie-scans",
    tag, summary: "List website cookie scans",
    auth: "bearer", permission: "website:read",
    responses: { 200: "Cookie scans", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/websites/{websiteId}/cookies",
    tag, summary: "List discovered cookies",
    auth: "bearer", permission: "website:read",
    responses: { 200: "Discovered cookies", ...scoped },
  },
  {
    method: "post",
    path: "/organizations/{orgId}/websites/{websiteId}/cookies/auto-classify",
    tag, summary: "Classify unclassified cookies using the built-in known-cookie rules",
    auth: "bearer", permission: "website:manage",
    responses: { 200: "Classification result", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/cookie-scanner",
    tag, summary: "Cookie scanner capabilities on this server",
    auth: "bearer", permission: "website:read",
    responses: { 200: "Scanner capabilities", ...scoped },
  },
  {
    method: "patch",
    path: "/organizations/{orgId}/cookies/{cookieId}",
    tag, summary: "Update cookie classification",
    auth: "bearer", permission: "website:manage",
    body: updateCookieBody,
    responses: { 204: "Cookie updated", ...scoped },
  },
];
