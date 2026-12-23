import { randomBytes } from "node:crypto";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import { hashToken } from "../auth/index.js";
import { emailDomainAllowed } from "../permissions/index.js";
import { ScimError, SCIM_LIST, parseFilter, pageOf, readPatch, readUser, userResource, type ScimUserRow, type UserInput } from "./scim.js";

export interface ScimCaller { tokenId: string; orgId: string; roleKey: string }

const COLS = `u.id, u.email::text AS email, u.display_name, (m.status = 'active') AS active, l.external_id, u.created_at, GREATEST(u.updated_at, m.updated_at) AS updated_at`;
const FROM = `FROM scim_links l JOIN users u ON u.id = l.user_id JOIN memberships m ON m.user_id = u.id AND m.organization_id = l.organization_id`;

/**
 * User sync for one organization. It can only see and change the people it created itself: it never touches members who joined by
 * invitation, never creates an administrator, and never takes over an account that already exists.
 */
export class ScimService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly base: string) {}

  /** The organization a bearer token belongs to, or null. */
  async authenticate(token: string): Promise<ScimCaller | null> {
    if (!/^scim_[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
    const rows = await this.db.$queryRaw<{ token_id: string; organization_id: string; default_role_key: string }[]>`SELECT * FROM scim_token_for(${hashToken(token)})`;
    const r = rows[0];
    return r ? { tokenId: r.token_id, orgId: r.organization_id, roleKey: r.default_role_key } : null;
  }

  private async tx<T>(c: ScimCaller, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    try { return await withTenant(this.db, { organizationId: c.orgId, userId: null }, fn); }
    catch (e) {
      // The database refuses to leave an organization without an administrator; it says so when the change is committed.
      if (e instanceof Error && e.message.includes("at least one active org_admin")) throw new ScimError(409, "This person is the last administrator, so they cannot be switched off.", "mutability");
      throw e;
    }
  }
  private res(r: ScimUserRow) { return userResource(r, this.base); }
  private log(tx: TenantTx, c: ScimCaller, action: string, userId: string, metadata: Record<string, unknown> = {}) {
    return this.audit.record(tx, { organizationId: c.orgId, actorUserId: null, actorType: "system", requestId: null, sourceIp: null, action, resourceType: "scim_user", resourceId: userId, metadata: { tokenId: c.tokenId, ...metadata } });
  }
  private async one(tx: TenantTx, c: ScimCaller, id: string): Promise<ScimUserRow | null> {
    const rows = await tx.$queryRawUnsafe<ScimUserRow[]>(`SELECT ${COLS} ${FROM} WHERE l.organization_id = $1::uuid AND u.id = $2::uuid`, c.orgId, id);
    return rows[0] ?? null;
  }
  private need<T>(v: T | null): T { if (!v) throw new ScimError(404, "User not found."); return v; }

  async list(c: ScimCaller, q: { filter?: unknown; startIndex?: unknown; count?: unknown }) {
    const f = parseFilter(q.filter);
    const p = pageOf(q.startIndex, q.count);
    return this.tx(c, async (tx) => {
      const where = f ? (f.attr === "username" ? "AND u.email = $2::citext" : "AND l.external_id = $2") : "AND $2::text IS NULL";
      const arg = f ? f.value : null;
      const [total] = await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n ${FROM} WHERE l.organization_id = $1::uuid ${where}`, c.orgId, arg);
      const rows = p.count === 0 ? [] : await tx.$queryRawUnsafe<ScimUserRow[]>(`SELECT ${COLS} ${FROM} WHERE l.organization_id = $1::uuid ${where} ORDER BY u.created_at, u.id OFFSET $3 LIMIT $4`, c.orgId, arg, p.start - 1, p.count);
      return { schemas: [SCIM_LIST], totalResults: total?.n ?? 0, startIndex: p.start, itemsPerPage: rows.length, Resources: rows.map((r) => this.res(r)) };
    });
  }

  async get(c: ScimCaller, id: string) {
    return this.tx(c, async (tx) => this.res(this.need(await this.one(tx, c, id))));
  }

  async create(c: ScimCaller, body: unknown) {
    const u: UserInput = readUser(body);
    return this.tx(c, async (tx) => {
      const [org] = await tx.$queryRaw<{ domains: string[] }[]>`SELECT allowed_email_domains AS domains FROM organizations WHERE id = ${c.orgId}::uuid`;
      if (!emailDomainAllowed(u.email, org?.domains ?? [])) throw new ScimError(400, "That email address is not on this organization's allowed domains.", "invalidValue");
      // An account that already exists is never taken over or changed by a sync: that person is invited the usual way.
      const [taken] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE email = ${u.email}::citext`;
      if (taken) throw new ScimError(409, "A person with this email address already has an account. Invite them from ANTIMORA instead.", "uniqueness");
      const [role] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM roles WHERE organization_id = ${c.orgId}::uuid AND key = ${c.roleKey}`;
      if (!role) throw new ScimError(400, "The role chosen for this token no longer exists.", "invalidValue");
      const id = uuidv7();
      // No password and no verified email: the account can be reached only through the company sign-in, or after the person
      // proves they own the mailbox by resetting a password.
      await tx.$executeRaw`INSERT INTO users (id, email, password_hash, display_name, updated_at) VALUES (${id}::uuid, ${u.email}::citext, ${"!scim:" + randomBytes(24).toString("hex")}, ${u.displayName}, now())`;
      await tx.$executeRaw`INSERT INTO memberships (id, organization_id, user_id, role_id, status, updated_at) VALUES (${uuidv7()}::uuid, ${c.orgId}::uuid, ${id}::uuid, ${role.id}::uuid, ${u.active === false ? "suspended" : "active"}::membership_status, now())`;
      await tx.$executeRaw`INSERT INTO scim_links (organization_id, user_id, external_id) VALUES (${c.orgId}::uuid, ${id}::uuid, ${u.externalId})`;
      await this.log(tx, c, "scim.user_created", id, { role: c.roleKey });
      return this.res(this.need(await this.one(tx, c, id)));
    });
  }

  async replace(c: ScimCaller, id: string, body: unknown) {
    const u = readUser(body);
    return this.tx(c, async (tx) => {
      const cur = this.need(await this.one(tx, c, id));
      if (u.email !== cur.email) throw new ScimError(400, "userName cannot be changed.", "mutability");
      await this.change(tx, c, cur, { displayName: u.displayName, externalId: u.externalId, ...(u.active === undefined ? {} : { active: u.active }) });
      return this.res(this.need(await this.one(tx, c, id)));
    });
  }

  async patch(c: ScimCaller, id: string, body: unknown) {
    const ch = readPatch(body);
    return this.tx(c, async (tx) => {
      const cur = this.need(await this.one(tx, c, id));
      await this.change(tx, c, cur, ch);
      return this.res(this.need(await this.one(tx, c, id)));
    });
  }

  /** Delete means switch off: the person loses access to this organization. Their history and the account itself are kept. */
  async remove(c: ScimCaller, id: string): Promise<void> {
    await this.tx(c, async (tx) => {
      const cur = this.need(await this.one(tx, c, id));
      await this.change(tx, c, cur, { active: false });
    });
  }

  private async change(tx: TenantTx, c: ScimCaller, cur: ScimUserRow, ch: { active?: boolean; displayName?: string; externalId?: string | null }) {
    if (ch.displayName !== undefined && ch.displayName !== cur.display_name) await tx.$executeRaw`UPDATE users SET display_name = ${ch.displayName}, updated_at = now() WHERE id = ${cur.id}::uuid`;
    if (ch.externalId !== undefined) await tx.$executeRaw`UPDATE scim_links SET external_id = ${ch.externalId} WHERE organization_id = ${c.orgId}::uuid AND user_id = ${cur.id}::uuid`;
    if (ch.active !== undefined && ch.active !== cur.active) {
      await tx.$executeRaw`UPDATE memberships SET status = ${ch.active ? "active" : "suspended"}::membership_status, updated_at = now() WHERE organization_id = ${c.orgId}::uuid AND user_id = ${cur.id}::uuid`;
      if (!ch.active) await tx.$queryRaw`SELECT scim_end_sessions(${c.orgId}::uuid, ${cur.id}::uuid)`;
      await this.log(tx, c, ch.active ? "scim.user_reactivated" : "scim.user_deactivated", cur.id);
    }
  }
}
