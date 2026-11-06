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
    method: "patch",
    path: "/organizations/{orgId}/cookies/{cookieId}",
    tag, summary: "Update cookie classification",
    auth: "bearer", permission: "website:manage",
    body: updateCookieBody,
    responses: { 204: "Cookie updated", ...scoped },
  },
];
