import { consentCheckBody } from "./consent-check.routes.js";
import type { ApiOperation } from "../../openapi/types.js";
import {
  keyBody, webhookBody,
  machinePrivacyQuery, webhookActiveBody, deliveryListQuery,
} from "./integrations.schemas.js";
import {
  adminRecordBody, adminWithdrawBody, subjectBody,
} from "../consent/index.js";

const tag = "Integrations";
const scoped = { 401: "Authentication required", 403: "Missing permission", 404: "Not found" };
const base = "/organizations/{orgId}/integrations";

export const integrationsOperations: ApiOperation[] = [
  {
    method: "get",
    path: "/integrations/machine/whoami",
    tag, summary: "Identify the API key principal",
    auth: "api-key-bearer",
    responses: { 200: "API key principal", 401: "Invalid API key" },
  },
  {
    method: "post",
    path: "/integrations/machine/consents/lookup",
    tag, summary: "Look up consent by subject",
    auth: "api-key-bearer",
    body: subjectBody,
    responses: { 200: "Consent lookup result", 401: "Invalid API key", 403: "Missing API key scope" },
  },
  {
    method: "post",
    path: "/integrations/machine/consents/check",
    tag, summary: "Check whether up to 50 people have granted every listed purpose",
    auth: "api-key-bearer",
    body: consentCheckBody,
    responses: { 200: "Per person: allowed, and the state of each purpose", 401: "Invalid API key", 403: "Missing API key scope" },
  },
  {
    method: "post",
    path: "/integrations/machine/consents/receipt",
    tag, summary: "Retrieve a consent receipt",
    auth: "api-key-bearer",
    body: subjectBody,
    responses: { 200: "Consent receipt", 401: "Invalid API key", 403: "Missing API key scope" },
  },
  {
    method: "post",
    path: "/integrations/machine/consents",
    tag, summary: "Record consent using an API key",
    auth: "api-key-bearer",
    body: adminRecordBody,
    responses: { 201: "Consent recorded", 401: "Invalid API key", 403: "Missing API key scope" },
  },
  {
    method: "post",
    path: "/integrations/machine/consents/withdraw",
    tag, summary: "Withdraw consent using an API key",
    auth: "api-key-bearer",
    body: adminWithdrawBody,
    responses: { 201: "Consent withdrawn", 401: "Invalid API key", 403: "Missing API key scope" },
  },
  {
    method: "get",
    path: "/integrations/machine/privacy/requests",
    tag, summary: "List privacy requests using an API key",
    auth: "api-key-bearer",
    query: machinePrivacyQuery,
    responses: { 200: "Privacy requests", 401: "Invalid API key", 403: "Missing API key scope" },
  },
  {
    method: "get",
    path: `${base}/api-keys`,
    tag, summary: "List organization API keys",
    auth: "bearer", permission: "webhook:read",
    responses: { 200: "API keys", ...scoped },
  },
  {
    method: "post",
    path: `${base}/api-keys`,
    tag, summary: "Create an organization API key",
    auth: "bearer", permission: "webhook:manage",
    body: keyBody,
    responses: { 201: "API key created", ...scoped },
  },
  {
    method: "post",
    path: `${base}/api-keys/{id}/rotate`,
    tag, summary: "Rotate an organization API key",
    auth: "bearer", permission: "webhook:manage",
    responses: { 200: "API key rotated", ...scoped },
  },
  {
    method: "delete",
    path: `${base}/api-keys/{id}`,
    tag, summary: "Revoke an organization API key",
    auth: "bearer", permission: "webhook:manage",
    responses: { 204: "API key revoked", ...scoped },
  },
  {
    method: "get",
    path: `${base}/webhooks`,
    tag, summary: "List webhook endpoints",
    auth: "bearer", permission: "webhook:read",
    responses: { 200: "Webhook endpoints", ...scoped },
  },
  {
    method: "post",
    path: `${base}/webhooks`,
    tag, summary: "Create a webhook endpoint",
    auth: "bearer", permission: "webhook:manage",
    body: webhookBody,
    responses: { 201: "Webhook endpoint created", ...scoped },
  },
  {
    method: "post",
    path: `${base}/webhooks/{id}/rotate-secret`,
    tag, summary: "Rotate a webhook signing secret",
    auth: "bearer", permission: "webhook:manage",
    responses: { 200: "Webhook secret rotated", ...scoped },
  },
  {
    method: "patch",
    path: `${base}/webhooks/{id}`,
    tag, summary: "Enable or disable a webhook endpoint",
    auth: "bearer", permission: "webhook:manage",
    body: webhookActiveBody,
    responses: { 204: "Webhook endpoint updated", ...scoped },
  },
  {
    method: "post",
    path: `${base}/webhooks/{id}/test`,
    tag, summary: "Send a test webhook",
    auth: "bearer", permission: "webhook:manage",
    responses: { 202: "Test delivery queued", ...scoped },
  },
  {
    method: "post",
    path: `${base}/deliveries/{id}/retry`,
    tag, summary: "Retry a failed webhook delivery",
    auth: "bearer", permission: "webhook:manage",
    responses: { 202: "Delivery retry queued", 409: "Delivery is not retryable", ...scoped },
  },
  {
    method: "get",
    path: `${base}/deliveries`,
    tag, summary: "List webhook deliveries",
    auth: "bearer", permission: "webhook:read",
    query: deliveryListQuery,
    responses: { 200: "Webhook deliveries", ...scoped },
  },
];
