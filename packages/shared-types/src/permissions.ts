/**
 * Permission catalogue. Format: "<resource>:<action>".
 * The API seeds these into the `permissions` table and checks them on every protected route.
 * The web app uses the same list ONLY for UI affordances - never as an authorization control.
 */
export const PERMISSIONS = [
  "organization:read",
  "organization:update",
  "organization:delete",
  "member:read",
  "member:invite",
  "member:update",
  "member:remove",
  "role:read",
  "role:manage",
  "audit_log:read",
  "audit_log:export",
  "website:read",
  "website:manage",
  "consent:read",
  "consent:write",
  "consent:export",
  "consent_purpose:read",
  "consent_purpose:manage",
  "cookie:read",
  "cookie:manage",
  "cookie:scan",
  "dsr:read",
  "dsr:manage",
  "dsr:resolve",
  "dsr:sla_manage",
  "dsr:extension_request",
  "dsr:approve",
  "dsr:approve_erasure",
  "dsr:approve_export",
  "dsr:communicate",
  "dsr:erasure_confirm",
  "privacy_ops:read",
  "privacy_ops:manage",
  "compliance:read",
  "compliance:manage",
  "evidence:read",
  "evidence:upload",
  "evidence:delete",
  "evidence:approve",
  "policy:read",
  "policy:manage",
  "policy:approve",
  "audit:read",
  "audit:manage",
  "risk:read",
  "risk:manage",
  "billing:read",
  "billing:manage",
  "api_key:manage",
  "webhook:read",
  "webhook:manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const SYSTEM_ORG_ROLES = [
  "org_admin",
  "privacy_officer",
  "dpo",
  "compliance_manager",
  "auditor",
  "developer",
  "viewer",
] as const;
export type SystemOrgRole = (typeof SYSTEM_ORG_ROLES)[number];

const READ_ALL = PERMISSIONS.filter((p) => p.endsWith(":read"));

/** Default grants for built-in roles. Organizations may define custom roles in addition. */
export const DEFAULT_ROLE_PERMISSIONS: Record<SystemOrgRole, readonly Permission[]> = {
  org_admin: PERMISSIONS,
  privacy_officer: [
    ...READ_ALL,
    "website:manage",
    "consent:write",
    "consent:export",
    "consent_purpose:manage",
    "cookie:manage",
    "cookie:scan",
    "dsr:manage",
    "dsr:resolve",
    "privacy_ops:manage",
  ],
  dpo: [
    ...READ_ALL,
    "consent:export",
    "consent_purpose:manage",
    "dsr:manage",
    "dsr:resolve",
    "privacy_ops:manage",
    "audit_log:export",
    "policy:approve",
  ],
  compliance_manager: [
    ...READ_ALL,
    "compliance:manage",
    "evidence:upload",
    "evidence:approve",
    "policy:manage",
    "policy:approve",
    "audit:manage",
    "risk:manage",
    "audit_log:export",
  ],
  // Auditors are read-only by design; they record findings via audit:manage scoped to assigned audits (Phase 5).
  auditor: [...READ_ALL.filter((p) => p !== "billing:read"), "audit_log:export"],
  developer: [
    "organization:read",
    "website:read",
    "website:manage",
    "consent:read",
    "consent_purpose:read",
    "cookie:read",
    "cookie:scan",
    "api_key:manage",
    "webhook:manage",
  ],
  viewer: READ_ALL.filter((p) => p !== "audit_log:read" && p !== "billing:read"),
};

export const PLATFORM_ROLES = ["super_admin", "platform_support"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];
