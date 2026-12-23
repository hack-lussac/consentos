/** SCIM 2.0 (user sync) rules, kept free of I/O so they can be tested on their own. */
export const SCIM_USER = "urn:ietf:params:scim:schemas:core:2.0:User";
export const SCIM_LIST = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
export const SCIM_ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
export const SCIM_PATCH = "urn:ietf:params:scim:api:messages:2.0:PatchOp";

export class ScimError extends Error {
  constructor(public status: number, message: string, public scimType?: string) { super(message); }
}
export const scimErrorBody = (status: number, detail: string, scimType?: string) => ({ schemas: [SCIM_ERROR], status: String(status), detail, ...(scimType ? { scimType } : {}) });

export interface ScimFilter { attr: "username" | "externalid"; value: string }

/** Only the one filter every identity provider uses to look a person up: `userName eq "x"` (or externalId). Anything else is refused. */
export function parseFilter(raw: unknown): ScimFilter | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string" || raw.length > 300) throw new ScimError(400, "Unsupported filter.", "invalidFilter");
  const m = /^\s*(userName|externalId)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(raw);
  if (!m) throw new ScimError(400, "Only filters of the form userName eq \"value\" are supported.", "invalidFilter");
  return { attr: m[1]!.toLowerCase() as ScimFilter["attr"], value: m[2]!.replace(/\\(.)/g, "$1") };
}

export function pageOf(startIndex: unknown, count: unknown): { start: number; count: number } {
  const n = (v: unknown, d: number) => { const x = Number.parseInt(String(v ?? ""), 10); return Number.isFinite(x) ? x : d; };
  return { start: Math.max(1, n(startIndex, 1)), count: Math.min(100, Math.max(0, n(count, 50))) };
}

export interface ScimUserRow { id: string; email: string; display_name: string; active: boolean; external_id: string | null; created_at: Date; updated_at: Date }

export function splitName(displayName: string): { givenName: string; familyName: string } {
  const parts = displayName.trim().split(/\s+/);
  return { givenName: parts[0] ?? "", familyName: parts.slice(1).join(" ") };
}

export function userResource(r: ScimUserRow, base: string) {
  const n = splitName(r.display_name);
  return {
    schemas: [SCIM_USER], id: r.id, ...(r.external_id ? { externalId: r.external_id } : {}),
    userName: r.email, name: { formatted: r.display_name, givenName: n.givenName, familyName: n.familyName }, displayName: r.display_name,
    emails: [{ value: r.email, type: "work", primary: true }], active: r.active,
    meta: { resourceType: "User", created: r.created_at.toISOString(), lastModified: r.updated_at.toISOString(), location: `${base}/Users/${r.id}` },
  };
}

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;
export interface UserInput { email: string; displayName: string; externalId: string | null; active: boolean | undefined }

/** Reads the fields we use from a SCIM user body. */
export function readUser(body: unknown): UserInput {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const userName = typeof b.userName === "string" ? b.userName.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(userName) || userName.length > 254) throw new ScimError(400, "userName must be the person's email address.", "invalidValue");
  const name = (b.name && typeof b.name === "object" ? b.name : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const display = str(b.displayName) || str(name.formatted) || `${str(name.givenName)} ${str(name.familyName)}`.trim() || userName.split("@")[0]!;
  const ext = typeof b.externalId === "string" && b.externalId.trim() ? b.externalId.trim().slice(0, 255) : null;
  const active = typeof b.active === "boolean" ? b.active : typeof b.active === "string" ? b.active.toLowerCase() === "true" : undefined;
  return { email: userName, displayName: display.slice(0, 200), externalId: ext, active };
}

export interface PatchResult { active?: boolean; displayName?: string; externalId?: string | null }

const asBool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : typeof v === "string" && /^(true|false)$/i.test(v) ? v.toLowerCase() === "true" : undefined);

/** The changes a PATCH asks for. Identity providers send `active` in several shapes; all are understood. userName cannot be changed. */
export function readPatch(body: unknown): PatchResult {
  const b = (body && typeof body === "object" ? body : {}) as { schemas?: unknown; Operations?: unknown };
  if (!Array.isArray(b.Operations) || b.Operations.length === 0 || b.Operations.length > 20) throw new ScimError(400, "Operations are required.", "invalidSyntax");
  const out: PatchResult = {};
  const apply = (key: string, value: unknown) => {
    const k = key.toLowerCase();
    if (k === "active") { const a = asBool(value); if (a === undefined) throw new ScimError(400, "active must be true or false.", "invalidValue"); out.active = a; }
    else if (k === "displayname") { if (typeof value === "string" && value.trim()) out.displayName = value.trim().slice(0, 200); }
    else if (k === "externalid") out.externalId = typeof value === "string" && value.trim() ? value.trim().slice(0, 255) : null;
    else if (k === "username") throw new ScimError(400, "userName cannot be changed.", "mutability");
    // Other attributes are accepted and ignored, as the standard allows.
  };
  for (const raw of b.Operations as unknown[]) {
    const op = (raw && typeof raw === "object" ? raw : {}) as { op?: unknown; path?: unknown; value?: unknown };
    const verb = typeof op.op === "string" ? op.op.toLowerCase() : "";
    if (verb !== "replace" && verb !== "add" && verb !== "remove") throw new ScimError(400, "Unsupported operation.", "invalidSyntax");
    if (verb === "remove") continue; // nothing we keep can be removed; switching a person off is `active: false`
    if (typeof op.path === "string" && op.path) apply(op.path, op.value);
    else if (op.value && typeof op.value === "object") for (const [k, v] of Object.entries(op.value as Record<string, unknown>)) apply(k, v);
  }
  return out;
}
