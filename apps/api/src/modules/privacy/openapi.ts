import type { ApiOperation } from "../../openapi/types.js";
import {
  commentBody, createRequestBody, createVerificationBody, listQuery, reviewVerificationBody, updateRequestBody,
} from "./privacy.schemas.js";

const tag = "Privacy requests";
const scoped = { 401: "Authentication required", 403: "Missing permission", 404: "Not found" };

export const privacyOperations: ApiOperation[] = [
  {
    method: "post",
    path: "/organizations/{orgId}/privacy/requests",
    tag, summary: "Create a privacy request",
    auth: "bearer", permission: "privacy_ops:manage",
    body: createRequestBody,
    responses: { 201: "Privacy request created", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/privacy/requests",
    tag, summary: "List privacy requests",
    auth: "bearer", permission: "privacy_ops:read",
    query: listQuery,
    responses: { 200: "Privacy requests", ...scoped },
  },
  {
    method: "get",
    path: "/organizations/{orgId}/privacy/requests/{requestId}",
    tag, summary: "Get a privacy request",
    auth: "bearer", permission: "privacy_ops:read",
    responses: { 200: "Privacy request", ...scoped },
  },
  {
    method: "patch",
    path: "/organizations/{orgId}/privacy/requests/{requestId}",
    tag, summary: "Update a privacy request",
    auth: "bearer", permission: "privacy_ops:manage",
    body: updateRequestBody,
    responses: { 200: "Privacy request updated", ...scoped },
  },
  {
    method: "post",
    path: "/organizations/{orgId}/privacy/requests/{requestId}/comments",
    tag, summary: "Add a privacy request comment",
    auth: "bearer", permission: "privacy_ops:manage",
    body: commentBody,
    responses: { 201: "Comment created", ...scoped },
  },

  {
    method: "get",
    path: "/organizations/{orgId}/privacy/requests/{requestId}/verification",
    tag, summary: "List identity verification attempts",
    auth: "bearer", permission: "privacy_ops:read",
    responses: { 200: "Verification attempts and decisions", ...scoped },
  },
  {
    method: "post",
    path: "/organizations/{orgId}/privacy/requests/{requestId}/verification",
    tag, summary: "Create an identity verification attempt",
    auth: "bearer", permission: "privacy_ops:manage",
    body: createVerificationBody,
    responses: { 201: "Verification attempt created", ...scoped },
  },
  {
    method: "post",
    path: "/organizations/{orgId}/privacy/requests/{requestId}/verification/{verificationId}/review",
    tag, summary: "Review an identity verification attempt",
    auth: "bearer", permission: "privacy_ops:manage",
    body: reviewVerificationBody,
    responses: { 201: "Verification decision recorded", 409: "Attempt expired or already reviewed", ...scoped },
  },

];
