import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";
import type { EmailSender } from "../notifications/index.js";
import { notifySupportRequest } from "./support-notice.js";

export interface PlatformActor { userId: string; requestId?: string | undefined; ip?: string | null | undefined }
interface Grant { id: string; requested_by: string; reason: string; access_level: string; status: string; requested_at: Date; decided_at: Date | null; expires_at: Date | null; ended_at: Date | null; last_used_at: Date | null; who_email?: string | null; who_name?: string | null; who_role?: string | null }

const forbidden = (e: unknown) => (e instanceof Error && /platform_forbidden/.test(e.message)) ? new ForbiddenError("Platform access needs a platform role and two-step sign-in.") : e;

/**
 * The platform console. Platform staff see company-level facts only (name, plan, status, counts).
 * They can open a company's workspace only after that company's own administrator approves it, for a limited time.
 */
export class PlatformService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly mail: { email?: EmailSender; publicWebUrl?: string } = {}) {}

  private log(tx: TenantTx, orgId: string, actor: PlatformActor, actorType: "user" | "support", action: string, resourceId: string, metadata: Record<string, unknown>) {
    return this.audit.record(tx, { organizationId: orgId, actorUserId: actor.userId, actorType, requestId: actor.requestId ?? null, sourceIp: actor.ip ?? null, action, resourceType: "support_access", resourceId, metadata });
  }

  async organizations(actor: PlatformActor, q: { search?: string | undefined; limit: number; offset: number }) {
    try {
      const rows = await this.db.$queryRaw<{ id: string; name: string; slug: string; status: string; data_region: string; created_at: Date; plan_key: string | null; plan_status: string | null; members: number; websites: number; total: bigint }[]>`
        SELECT * FROM platform_orgs(${actor.userId}::uuid, ${q.search ?? null}, NULL::uuid, ${q.limit}::int, ${q.offset}::int)`;
      return {
        total: Number(rows[0]?.total ?? 0),
        items: rows.map((r) => ({ id: r.id, name: r.name, slug: r.slug, status: r.status, dataRegion: r.data_region, createdAt: r.created_at, plan: r.plan_key, planStatus: r.plan_status, members: r.members, websites: r.websites })),
      };
    } catch (e) { throw forbidden(e); }
  }

  async whoami(actor: PlatformActor) {
    try {
      await this.db.$queryRaw`SELECT platform_check(${actor.userId}::uuid, false)::text AS ok`;
      const [u] = await this.db.$queryRaw<{ role: string }[]>`SELECT platform_role::text AS role FROM users WHERE id = ${actor.userId}::uuid`;
      return { role: u?.role ?? null, canSuspend: u?.role === "super_admin" };
    } catch (e) { throw forbidden(e); }
  }

  async setStatus(actor: PlatformActor, orgId: string, status: "active" | "suspended", reason: string) {
    let old: string | null;
    try {
      const [r] = await this.db.$queryRaw<{ platform_set_org_status: string | null }[]>`SELECT platform_set_org_status(${actor.userId}::uuid, ${orgId}::uuid, ${status})`;
      old = r?.platform_set_org_status ?? null;
    } catch (e) { throw forbidden(e); }
    if (old === null) throw new NotFoundError();
    await withTenant(this.db, { organizationId: orgId, userId: actor.userId }, (tx) =>
      this.log(tx, orgId, actor, "support", status === "suspended" ? "organization.suspended_by_platform" : "organization.restored_by_platform", orgId, { from: old, to: status, reason }));
    return { id: orgId, status };
  }

  /** The caller's own requests (platform side). */
  async myGrants(actor: PlatformActor) {
    try {
      const rows = await this.db.$queryRaw<{ id: string; organization_id: string; organization_name: string; reason: string; access_level: string; status: string; requested_at: Date; expires_at: Date | null }[]>`SELECT * FROM platform_my_grants(${actor.userId}::uuid)`;
      const now = Date.now();
      return rows.map((g) => ({ id: g.id, organizationId: g.organization_id, organizationName: g.organization_name, reason: g.reason, level: g.access_level,
        status: g.status === "approved" && g.expires_at && g.expires_at.getTime() <= now ? "expired" : g.status, requestedAt: g.requested_at, expiresAt: g.expires_at }));
    } catch (e) { throw forbidden(e); }
  }

  async requestAccess(actor: PlatformActor, orgId: string, reason: string, level: "read" | "manage") {
    let org: { id: string } | undefined;
    try { [org] = await this.db.$queryRaw<{ id: string }[]>`SELECT id FROM platform_orgs(${actor.userId}::uuid, NULL, ${orgId}::uuid, 1, 0)`; } catch (e) { throw forbidden(e); }
    if (!org) throw new NotFoundError();
    const made = await withTenant(this.db, { organizationId: orgId, userId: actor.userId }, async (tx) => {
      // An earlier approval that has run out no longer counts as open.
      await tx.$executeRaw`UPDATE support_access_grants SET status = 'ended', ended_at = now() WHERE organization_id = ${orgId}::uuid AND requested_by = ${actor.userId}::uuid AND status = 'approved' AND expires_at <= now()`;
      const [open] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM support_access_grants WHERE organization_id = ${orgId}::uuid AND requested_by = ${actor.userId}::uuid AND status IN ('requested','approved')`;
      if (open) throw new ConflictError("You already have an open request or approved access for this company.");
      const [g] = await tx.$queryRaw<{ id: string }[]>`INSERT INTO support_access_grants (organization_id, requested_by, reason, access_level) VALUES (${orgId}::uuid, ${actor.userId}::uuid, ${reason}, ${level}) RETURNING id`;
      await this.log(tx, orgId, actor, "support", "support_access.requested", g!.id, { reason, level });
      return { id: g!.id, status: "requested" };
    });
    await notifySupportRequest(this.db, this.mail, { orgId, staffUserId: actor.userId, reason, level });
    return made;
  }

  /** Platform staff end their own access, or withdraw a request. */
  async endMine(actor: PlatformActor, orgId: string, grantId: string) {
    return withTenant(this.db, { organizationId: orgId, userId: actor.userId }, async (tx) => {
      const n = await tx.$executeRaw`UPDATE support_access_grants SET status = 'ended', ended_at = now() WHERE id = ${grantId}::uuid AND organization_id = ${orgId}::uuid AND requested_by = ${actor.userId}::uuid AND status IN ('requested','approved')`;
      if (!n) throw new NotFoundError();
      await this.log(tx, orgId, actor, "support", "support_access.ended_by_requester", grantId, {});
      return { id: grantId, status: "ended" };
    });
  }

  // ---- Customer side: the company's own administrator decides. ----
  /** Support staff inside a company on a grant can never approve, extend or read the grants: only the company's own people decide. */
  private ownPeopleOnly(ctx: OrgContext) { if (ctx.roleKey.startsWith("support_")) throw new ForbiddenError("Only the company's own administrators can manage support access."); }

  async listForOrg(ctx: OrgContext, actor: PlatformActor) {
    this.ownPeopleOnly(ctx);
    return withTenant(this.db, { organizationId: ctx.orgId, userId: actor.userId }, async (tx) => {
      const rows = await tx.$queryRaw<Grant[]>`
        SELECT g.id, g.requested_by, g.reason, g.access_level, g.status, g.requested_at, g.decided_at, g.expires_at, g.ended_at, g.last_used_at,
               u.email AS who_email, u.display_name AS who_name, u.platform_role::text AS who_role
          FROM support_access_grants g JOIN users u ON u.id = g.requested_by
         WHERE g.organization_id = ${ctx.orgId}::uuid ORDER BY g.requested_at DESC LIMIT 50`;
      const now = Date.now();
      return rows.map((g) => ({ id: g.id, who: g.who_name || g.who_email, email: g.who_email, role: g.who_role, reason: g.reason, level: g.access_level,
        status: g.status === "approved" && g.expires_at && g.expires_at.getTime() <= now ? "expired" : g.status,
        requestedAt: g.requested_at, decidedAt: g.decided_at, expiresAt: g.expires_at, lastUsedAt: g.last_used_at }));
    });
  }

  async decide(ctx: OrgContext, actor: PlatformActor, id: string, d: { action: "approve" | "deny" | "revoke"; hours?: number | undefined; level?: "read" | "manage" | undefined }) {
    this.ownPeopleOnly(ctx);
    return withTenant(this.db, { organizationId: ctx.orgId, userId: actor.userId }, async (tx) => {
      const [g] = await tx.$queryRaw<{ status: string; access_level: string; requested_by: string }[]>`SELECT status, access_level, requested_by FROM support_access_grants WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid FOR UPDATE`;
      if (!g) throw new NotFoundError();
      if (g.requested_by === actor.userId && d.action !== "revoke") throw new ForbiddenError("You cannot decide your own request.");
      const done = async (status: string, action: string, extra: Record<string, unknown>) => {
        await this.log(tx, ctx.orgId, actor, "user", action, id, { requestedBy: g.requested_by, ...extra });
        return { id, status };
      };
      if (d.action === "approve") {
        if (g.status !== "requested") throw new ConflictError("Only a waiting request can be approved.");
        const hours = d.hours ?? 24; const level = d.level ?? g.access_level;
        if (!Number.isInteger(hours) || hours < 1 || hours > 72) throw new BadRequestError("Choose between 1 and 72 hours.");
        await tx.$executeRaw`UPDATE support_access_grants SET status = 'approved', access_level = ${level}, decided_by = ${actor.userId}::uuid, decided_at = now(), expires_at = now() + make_interval(hours => ${hours}::int) WHERE id = ${id}::uuid`;
        return done("approved", "support_access.approved", { hours, level });
      }
      if (d.action === "deny") {
        if (g.status !== "requested") throw new ConflictError("Only a waiting request can be declined.");
        await tx.$executeRaw`UPDATE support_access_grants SET status = 'denied', decided_by = ${actor.userId}::uuid, decided_at = now() WHERE id = ${id}::uuid`;
        return done("denied", "support_access.denied", {});
      }
      if (g.status !== "approved" && g.status !== "requested") throw new ConflictError("This access has already ended.");
      await tx.$executeRaw`UPDATE support_access_grants SET status = 'revoked', decided_by = ${actor.userId}::uuid, ended_at = now() WHERE id = ${id}::uuid`;
      return done("revoked", "support_access.revoked", {});
    });
  }
}
