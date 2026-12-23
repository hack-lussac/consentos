import type { ApiOperation } from "../../openapi/types.js";
import { acceptSuggestionsBody, createScanBody, scheduleBody, updateCookieBody } from "./cookie.schemas.js";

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
    method: "get",
    path: "/organizations/{orgId}/websites/{websiteId}/cookie-scans/{scanId}/changes",
    tag, summary: "Cookies added, removed and newly set before consent since the previous scan",
    auth: "bearer", permission: "website:read",
    responses: { 200: "Scan changes", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/websites/{websiteId}/cookie-schedule",
    tag, summary: "Get the automatic scan schedule of a website",
    auth: "bearer", permission: "website:read",
    responses: { 200: "Scan schedule (null when none)", ...scoped },
  },
  {
    method: "put",
    path: "/organizations/{orgId}/websites/{websiteId}/cookie-schedule",
    tag, summary: "Create or update the automatic scan schedule of a website",
    auth: "bearer", permission: "website:manage",
    body: scheduleBody,
    responses: { 200: "Scan schedule saved", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/cookie-alerts",
    tag, summary: "List cookie scan alerts",
    auth: "bearer", permission: "website:read",
    responses: { 200: "Cookie scan alerts", ...scoped },
  },
  {
    method: "post",
    path: "/organizations/{orgId}/cookie-alerts/{alertId}/acknowledge",
    tag, summary: "Acknowledge a cookie scan alert",
    auth: "bearer", permission: "website:manage",
    responses: { 204: "Alert acknowledged", ...scoped },
  },
  {
    method: "patch",
    path: "/organizations/{orgId}/cookies/{cookieId}",
    tag, summary: "Update cookie classification",
    auth: "bearer", permission: "website:manage",
    body: updateCookieBody,
    responses: { 204: "Cookie updated", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/websites/{websiteId}/trackers",
    tag, summary: "Third-party trackers found on a website",
    auth: "bearer", permission: "website:read",
    responses: { 200: "Trackers", ...scoped },
  },
  {
    method: "post",
    path: "/organizations/{orgId}/websites/{websiteId}/cookies/accept-suggestions",
    tag, summary: "Accept suggested categories for found cookies",
    auth: "bearer", permission: "website:manage",
    body: acceptSuggestionsBody,
    responses: { 200: "Suggestions accepted", ...scoped },
  },
  {
    method: "post",
    path: "/organizations/{orgId}/websites/{websiteId}/cookies/archive-stale",
    tag, summary: "Archive cookies that scans no longer find",
    auth: "bearer", permission: "website:manage",
    responses: { 200: "Cookies archived", ...scoped },
  },
];
