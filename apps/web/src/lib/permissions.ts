/**
 * Permissions in plain words, grouped the way people think about the product, for the Roles page.
 * The keys stay as they are in the API; only what people read changes.
 */
export const PERMISSION_GROUPS: { area: string; keys: [string, string][] }[] = [
  { area: "Organization", keys: [["organization:read", "See the organization's details"], ["organization:update", "Change the organization's details"], ["organization:delete", "Delete the organization"], ["billing:read", "See the plan and bills"], ["billing:manage", "Change the plan"]] },
  { area: "Team", keys: [["member:read", "See members"], ["member:invite", "Invite people"], ["member:update", "Change members' roles"], ["member:remove", "Remove members"], ["role:read", "See roles"], ["role:manage", "Create and change roles"]] },
  { area: "Websites and cookies", keys: [["website:read", "See websites"], ["website:manage", "Add and change websites and the banner"], ["cookie:read", "See cookies"], ["cookie:scan", "Run cookie scans"], ["cookie:manage", "Sort cookies and publish the cookie policy"]] },
  { area: "Consent", keys: [["consent:read", "See consent records"], ["consent:write", "Record consent"], ["consent:export", "Download consent records"], ["consent_purpose:read", "See consent purposes"], ["consent_purpose:manage", "Change consent purposes"]] },
  { area: "Privacy requests", keys: [["privacy_ops:read", "See privacy requests"], ["privacy_ops:manage", "Handle privacy requests"], ["dsr:read", "See request workflows"], ["dsr:manage", "Run request workflows"], ["dsr:communicate", "Write to the person who asked"], ["dsr:resolve", "Close requests"], ["dsr:extension_request", "Ask for more time"], ["dsr:approve", "Approve workflow steps"], ["dsr:approve_erasure", "Approve deleting someone's data"], ["dsr:approve_export", "Approve sending someone their data"], ["dsr:erasure_confirm", "Confirm data was deleted"], ["dsr:sla_manage", "Set request deadlines"]] },
  { area: "Evidence files", keys: [["evidence:read", "See evidence files"], ["evidence:upload", "Upload evidence"], ["evidence:approve", "Approve evidence"], ["evidence:delete", "Delete evidence"]] },
  { area: "Compliance, records and breaches", keys: [["compliance:read", "See compliance, notices, records and breaches"], ["compliance:manage", "Change them and handle breaches"], ["risk:read", "See risks"], ["risk:manage", "Change risks"], ["policy:read", "See policies"], ["policy:manage", "Change policies"], ["policy:approve", "Approve policies"]] },
  { area: "Vendors", keys: [["vendor:assess", "Send and review vendor assessments and evidence"], ["vendor:portal", "Give vendors portal links"], ["vendor:approve_security", "Approve vendors: security step"], ["vendor:approve_privacy", "Approve vendors: privacy step"], ["vendor:approve_business", "Approve vendors: business owner step"], ["vendor:approve_compliance", "Approve vendors: compliance step"], ["vendor:approve_procurement", "Approve vendors: procurement step"]] },
  { area: "Activity log", keys: [["audit_log:read", "See the activity log"], ["audit_log:export", "Download the activity log"], ["audit:read", "See audit reviews"], ["audit:manage", "Run audit reviews"]] },
  { area: "Connections", keys: [["api_key:manage", "Create and revoke API keys"], ["webhook:read", "See webhooks"], ["webhook:manage", "Change webhooks"]] },
];

const LABEL = new Map(PERMISSION_GROUPS.flatMap((g) => g.keys));
const AREA = new Map(PERMISSION_GROUPS.flatMap((g) => g.keys.map(([k]) => [k, g.area] as const)));

export const permissionLabel = (key: string) => LABEL.get(key) ?? key.replace(/[_:]/g, " ");

/** "Websites and cookies (all), Consent (2 of 5)…" for a role's list of permissions. */
export function permissionSummary(keys: string[]): string {
  const have = new Set(keys);
  const parts: string[] = [];
  for (const g of PERMISSION_GROUPS) {
    const n = g.keys.filter(([k]) => have.has(k)).length;
    if (n) parts.push(n === g.keys.length ? `${g.area} (all)` : `${g.area} (${n} of ${g.keys.length})`);
  }
  const other = keys.filter((k) => !AREA.has(k)).length;
  if (other) parts.push(`${other} other`);
  return parts.join(", ") || "Nothing";
}
