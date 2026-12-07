import type { Logger } from "pino";
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  SYSTEM_ORG_ROLES,
  type Permission,
  type SystemOrgRole,
} from "@consentos/shared-types";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, RateLimitedError } from "../../common/errors.js";
import { Prisma, withTenant, withUser, type Db, type TenantTx } from "../../database/index.js";
import { generateOpaqueToken, hashToken } from "../auth/index.js";
import type { EmailSender } from "../notifications/index.js";
import { EmailDomainNotAllowedError, emailDomainAllowed, isSubset, type OrgContext } from "../permissions/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditEntry, AuditService } from "../audit/index.js";

const INVITATION_TTL_MS = 7 * 86_400_000;
/** Invitations send email to arbitrary addresses: cap them per organization to protect sender reputation. */
const INVITATIONS_PER_HOUR = 20;
const ROLE_NAMES: Record<SystemOrgRole, string> = {
  org_admin: "Organization Admin",
  privacy_officer: "Privacy Officer",
  dpo: "Data Protection Officer",
  compliance_manager: "Compliance Manager",
  auditor: "Auditor",
  developer: "Developer",
  viewer: "Viewer",
};

export interface Actor {
  userId: string;
  requestId?: string;
  ip?: string | null;
}

function isUnique(err: unknown, field?: string): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") return false;
  return field ? JSON.stringify(err.meta ?? {}).includes(field) : true;
}

/** The deferred DB trigger (migration 0002) is the final guard; translate it into a clear 409. */
function mapAdminGuard(err: unknown): never {
  if (err instanceof Error && err.message.includes("at least one active org_admin")) {
    throw new ConflictError("An organization must keep at least one active Organization Admin.");
  }
  throw err;
}

export class OrganizationsService {
  constructor(
    private readonly db: Db,
    private readonly email: EmailSender,
    private readonly logger: Logger,
    private readonly publicWebUrl: string,
    private readonly audit: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Audit record in the SAME transaction as the change (both commit or neither does). */
  private log(
    tx: TenantTx,
    orgId: string,
    actor: Actor,
    e: Omit<AuditEntry, "organizationId" | "actorUserId" | "requestId" | "sourceIp">,
  ) {
    return this.audit.record(tx, {
      ...e,
      organizationId: orgId,
      actorUserId: actor.userId,
      requestId: actor.requestId ?? null,
      sourceIp: actor.ip ?? null,
    });
  }

  private tx<T>(ctx: OrgContext, actor: Actor, fn: (tx: TenantTx) => Promise<T>) {
    return withTenant(this.db, { organizationId: ctx.orgId, userId: actor.userId }, fn);
  }

  // ------------------------------------------------------------------ organizations

  async create(actor: Actor, input: { name: string; slug: string; dataRegion: "in" | "eu" | "us" }) {
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { emailVerifiedAt: true },
    });
    if (!user.emailVerifiedAt) throw new ForbiddenError("Verify your email address before creating an organization.");
    // New organizations start on a 14-day Growth trial and count as Free when it ends (plan limits: migration 202612180001).
    const plan =
      (await this.db.plan.findFirst({ where: { key: "growth", isActive: true }, orderBy: { version: "desc" } })) ??
      (await this.db.plan.findFirstOrThrow({ where: { key: "free", isActive: true }, orderBy: { version: "desc" } }));
    const trial = plan.key === "growth";
    // Id generated up front so the tenant context can be set before INSERT ... RETURNING (ADR-0002).
    const orgId = uuidv7();
    try {
      return await withTenant(this.db, { organizationId: orgId, userId: actor.userId }, async (tx) => {
        const org = await tx.organization.create({
          data: {
            id: orgId,
            name: input.name,
            slug: input.slug,
            dataRegion: input.dataRegion,
            createdBy: actor.userId,
          },
        });
        let adminRoleId = "";
        for (const key of SYSTEM_ORG_ROLES) {
          const role = await tx.role.create({
            data: { id: uuidv7(), organizationId: orgId, key, name: ROLE_NAMES[key], isSystem: true },
          });
          if (key === "org_admin") adminRoleId = role.id;
          await tx.rolePermission.createMany({
            data: DEFAULT_ROLE_PERMISSIONS[key].map((permissionKey) => ({
              organizationId: orgId,
              roleId: role.id,
              permissionKey,
            })),
          });
        }
        await tx.membership.create({
          data: { id: uuidv7(), organizationId: orgId, userId: actor.userId, roleId: adminRoleId },
        });
        await tx.subscription.create({
          data: {
            id: uuidv7(), organizationId: orgId, planId: plan.id, status: trial ? "trialing" : "active",
            currentPeriodEnd: trial ? new Date(Date.now() + 14 * 86_400_000) : null,
          },
        });
        await this.log(tx, orgId, actor, {
          action: "organization.created",
          resourceType: "organization",
          resourceId: orgId,
          metadata: { name: org.name, slug: org.slug, dataRegion: org.dataRegion },
        });
        return { id: org.id, name: org.name, slug: org.slug, dataRegion: org.dataRegion, role: "org_admin" };
      });
    } catch (err) {
      if (isUnique(err, "slug")) throw new ConflictError("This organization URL is already taken.");
      throw err;
    }
  }

  /** Organization switcher: only the caller's own active memberships (user-scoped transaction). */
  async listMine(actor: Actor) {
    const rows = await withUser(this.db, actor.userId, (tx) =>
      tx.membership.findMany({
        where: { userId: actor.userId, status: "active", organization: { status: "active" } },
        select: {
          organization: { select: { id: true, name: true, slug: true, dataRegion: true } },
          role: { select: { key: true, name: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
    );
    return rows.map((r) => ({ ...r.organization, role: r.role.key, roleName: r.role.name }));
  }

  async get(ctx: OrgContext, actor: Actor) {
    const org = await this.tx(ctx, actor, (tx) =>
      tx.organization.findUniqueOrThrow({
        where: { id: ctx.orgId },
        select: { id: true, name: true, slug: true, dataRegion: true, status: true, createdAt: true },
      }),
    );
    return { ...org, role: ctx.roleKey, permissions: [...ctx.permissions].sort() };
  }

  async update(ctx: OrgContext, actor: Actor, input: { name?: string }) {
    return this.tx(ctx, actor, async (tx) => {
      const before = await tx.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { name: true } });
      const org = await tx.organization.update({
        where: { id: ctx.orgId },
        data: { ...(input.name ? { name: input.name } : {}) },
        select: { id: true, name: true, slug: true, dataRegion: true },
      });
      await this.log(tx, ctx.orgId, actor, {
        action: "organization.updated",
        resourceType: "organization",
        resourceId: ctx.orgId,
        metadata: { changes: { name: { from: before.name, to: org.name } } },
      });
      return org;
    });
  }

  // ------------------------------------------------------------------ members

  async listMembers(ctx: OrgContext, actor: Actor) {
    const rows = await this.tx(ctx, actor, (tx) =>
      tx.membership.findMany({
        where: { organizationId: ctx.orgId },
        select: {
          status: true,
          createdAt: true,
          user: { select: { id: true, email: true, displayName: true } },
          role: { select: { key: true, name: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
    );
    return rows.map((r) => ({
      userId: r.user.id,
      email: r.user.email,
      displayName: r.user.displayName,
      role: r.role.key,
      roleName: r.role.name,
      status: r.status,
      joinedAt: r.createdAt,
    }));
  }

  /**
   * Anti-escalation: the actor must hold every permission of (a) the member's current role and
   * (b) the role being granted. Non-admins can therefore never promote anyone (incl. themselves)
   * above their own level, nor demote someone more privileged than they are.
   */
  async updateMember(
    ctx: OrgContext,
    actor: Actor,
    targetUserId: string,
    input: { roleKey?: string; status?: "active" | "suspended" },
  ) {
    try {
      await this.tx(ctx, actor, async (tx) => {
        const m = await tx.membership.findFirst({
          where: { organizationId: ctx.orgId, userId: targetUserId },
          include: { role: { include: { permissions: true } } },
        });
        if (!m) throw new NotFoundError();
        if (
          !isSubset(
            m.role.permissions.map((p) => p.permissionKey),
            ctx.permissions,
          )
        )
          throw new ForbiddenError("You cannot change a member with more permissions than you.");
        const data: Prisma.MembershipUncheckedUpdateInput = {};
        if (input.roleKey) {
          const role = await this.findGrantableRole(tx, ctx, input.roleKey);
          data.roleId = role.id;
        }
        if (input.status) data.status = input.status;
        const newRoleKey = input.roleKey ?? m.role.key;
        await tx.membership.update({ where: { id: m.id }, data });
        await this.log(tx, ctx.orgId, actor, {
          action: input.roleKey && input.roleKey !== m.role.key ? "member.role_changed" : "member.updated",
          resourceType: "member",
          resourceId: targetUserId,
          metadata: {
            role: { from: m.role.key, to: newRoleKey },
            ...(input.status ? { status: { from: m.status, to: input.status } } : {}),
          },
        });
      });
    } catch (err) {
      mapAdminGuard(err);
    }
  }

  async removeMember(ctx: OrgContext, actor: Actor, targetUserId: string) {
    try {
      await this.tx(ctx, actor, async (tx) => {
        const m = await tx.membership.findFirst({
          where: { organizationId: ctx.orgId, userId: targetUserId },
          include: { role: { include: { permissions: true } } },
        });
        if (!m) throw new NotFoundError();
        // Leaving voluntarily is always allowed (subject to the last-admin guard).
        if (
          targetUserId !== actor.userId &&
          !isSubset(
            m.role.permissions.map((p) => p.permissionKey),
            ctx.permissions,
          )
        ) {
          throw new ForbiddenError("You cannot remove a member with more permissions than you.");
        }
        await tx.membership.delete({ where: { id: m.id } });
        await this.log(tx, ctx.orgId, actor, {
          action: targetUserId === actor.userId ? "member.left" : "member.removed",
          resourceType: "member",
          resourceId: targetUserId,
          metadata: { role: m.role.key },
        });
      });
    } catch (err) {
      mapAdminGuard(err);
    }
  }

  // ------------------------------------------------------------------ invitations

  async invite(ctx: OrgContext, actor: Actor, input: { email: string; roleKey: string }) {
    const inviter = await this.db.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { displayName: true },
    });
    const token = `${ctx.orgId}.${generateOpaqueToken()}`;
    const { orgName, roleName, id } = await this.tx(ctx, actor, async (tx) => {
      const role = await this.findGrantableRole(tx, ctx, input.roleKey);
      const domains = await this.allowedDomains(tx, ctx.orgId);
      if (!emailDomainAllowed(input.email, domains)) {
        throw new BadRequestError(`This organization only accepts email addresses at ${domains.join(" or ")}.`);
      }
      const hourAgo = new Date(this.now().getTime() - 3_600_000);
      const recent = await tx.invitation.count({ where: { organizationId: ctx.orgId, createdAt: { gt: hourAgo } } });
      if (recent >= INVITATIONS_PER_HOUR) throw new RateLimitedError(3600);
      const existingMember = await tx.membership.findFirst({
        where: { organizationId: ctx.orgId, user: { email: input.email } },
        select: { id: true },
      });
      if (existingMember) throw new ConflictError("This person is already a member.");
      // Expired pending invitations are revoked so the partial unique index allows a fresh one.
      await tx.invitation.updateMany({
        where: {
          organizationId: ctx.orgId,
          email: input.email,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { lte: this.now() },
        },
        data: { revokedAt: this.now() },
      });
      const org = await tx.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { name: true } });
      try {
        const inv = await tx.invitation.create({
          data: {
            id: uuidv7(),
            organizationId: ctx.orgId,
            email: input.email,
            roleId: role.id,
            tokenHash: hashToken(token),
            invitedBy: actor.userId,
            expiresAt: new Date(this.now().getTime() + INVITATION_TTL_MS),
          },
        });
        // The invitee's email is personal data and is not copied into the audit log; the invitation id suffices.
        await this.log(tx, ctx.orgId, actor, {
          action: "invitation.created",
          resourceType: "invitation",
          resourceId: inv.id,
          metadata: { role: role.key },
        });
        return { orgName: org.name, roleName: role.name, id: inv.id };
      } catch (err) {
        if (isUnique(err)) throw new ConflictError("An invitation is already pending for this email.");
        throw err;
      }
    });
    this.email
      .send({
        template: "organization_invitation",
        to: input.email,
        data: {
          orgName,
          inviterName: inviter.displayName,
          roleName,
          link: `${this.publicWebUrl}/accept-invitation#token=${token}`,
        },
      })
      .catch((err: unknown) => this.logger.error({ err }, "invitation email failed"));
    return { id, email: input.email, role: input.roleKey };
  }

  async listInvitations(ctx: OrgContext, actor: Actor) {
    const rows = await this.tx(ctx, actor, (tx) =>
      tx.invitation.findMany({
        where: { organizationId: ctx.orgId, acceptedAt: null, revokedAt: null, expiresAt: { gt: this.now() } },
        select: { id: true, email: true, expiresAt: true, createdAt: true, role: { select: { key: true } } },
        orderBy: { createdAt: "desc" },
      }),
    );
    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role.key,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    }));
  }

  async revokeInvitation(ctx: OrgContext, actor: Actor, invitationId: string) {
    await this.tx(ctx, actor, async (tx) => {
      const r = await tx.invitation.updateMany({
        where: { id: invitationId, organizationId: ctx.orgId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: this.now() },
      });
      if (r.count !== 1) throw new NotFoundError();
      await this.log(tx, ctx.orgId, actor, {
        action: "invitation.revoked",
        resourceType: "invitation",
        resourceId: invitationId,
      });
    });
  }

  /**
   * The token is "<orgId>.<secret>": the org id (not secret) selects the tenant so the lookup runs
   * under RLS like everything else; the 256-bit secret proves possession. No RLS bypass exists.
   */
  async acceptInvitation(actor: Actor, token: string) {
    const orgId = token.slice(0, 36);
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { email: true, emailVerifiedAt: true },
    });
    if (!user.emailVerifiedAt) throw new ForbiddenError("Verify your email address before accepting invitations.");
    const INVALID = "This invitation is invalid, expired or addressed to another account.";
    const result = await withTenant(this.db, { organizationId: orgId, userId: actor.userId }, async (tx) => {
      const inv = await tx.invitation.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { organization: { select: { id: true, name: true, status: true } }, role: { select: { key: true } } },
      });
      if (
        !inv ||
        inv.organizationId !== orgId ||
        inv.acceptedAt ||
        inv.revokedAt ||
        inv.expiresAt <= this.now() ||
        inv.organization.status !== "active"
      ) {
        throw new BadRequestError(INVALID);
      }
      // Bound to the invited address: a forwarded link cannot be redeemed by another account.
      if (inv.email.toLowerCase() !== user.email.toLowerCase()) throw new BadRequestError(INVALID);
      const domains = await this.allowedDomains(tx, orgId);
      if (!emailDomainAllowed(user.email, domains)) throw new EmailDomainNotAllowedError(domains);
      const claimed = await tx.invitation.updateMany({
        where: { id: inv.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: this.now() },
      });
      if (claimed.count !== 1) throw new BadRequestError(INVALID);
      try {
        await tx.membership.create({
          data: { id: uuidv7(), organizationId: orgId, userId: actor.userId, roleId: inv.roleId },
        });
      } catch (err) {
        if (isUnique(err)) throw new ConflictError("You are already a member of this organization.");
        throw err;
      }
      await this.log(tx, orgId, actor, {
        action: "invitation.accepted",
        resourceType: "invitation",
        resourceId: inv.id,
        metadata: { role: inv.role.key },
      });
      return { id: inv.organization.id, name: inv.organization.name, role: inv.role.key };
    });
    return result;
  }

  // ------------------------------------------------------------------ roles

  async listRoles(ctx: OrgContext, actor: Actor) {
    const rows = await this.tx(ctx, actor, (tx) =>
      tx.role.findMany({
        where: { organizationId: ctx.orgId },
        select: {
          id: true,
          key: true,
          name: true,
          description: true,
          isSystem: true,
          permissions: { select: { permissionKey: true } },
          _count: { select: { memberships: true } },
        },
        orderBy: [{ isSystem: "desc" }, { createdAt: "asc" }],
      }),
    );
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      permissions: r.permissions.map((p) => p.permissionKey).sort(),
      memberCount: r._count.memberships,
    }));
  }

  async createRole(
    ctx: OrgContext,
    actor: Actor,
    input: { key: string; name: string; description?: string; permissions: Permission[] },
  ) {
    if (!isSubset(input.permissions, ctx.permissions))
      throw new ForbiddenError("A role cannot have permissions you do not hold.");
    try {
      return await this.tx(ctx, actor, async (tx) => {
        const role = await tx.role.create({
          data: {
            id: uuidv7(),
            organizationId: ctx.orgId,
            key: input.key,
            name: input.name,
            description: input.description ?? null,
            isSystem: false,
          },
        });
        await tx.rolePermission.createMany({
          data: [...new Set(input.permissions)].map((permissionKey) => ({
            organizationId: ctx.orgId,
            roleId: role.id,
            permissionKey,
          })),
        });
        await this.log(tx, ctx.orgId, actor, {
          action: "role.created",
          resourceType: "role",
          resourceId: role.key,
          metadata: { permissions: [...new Set(input.permissions)].sort() },
        });
        return { id: role.id, key: role.key, name: role.name, permissions: [...new Set(input.permissions)].sort() };
      });
    } catch (err) {
      if (isUnique(err)) throw new ConflictError("A role with this key already exists.");
      throw err;
    }
  }

  async updateRole(
    ctx: OrgContext,
    actor: Actor,
    roleKey: string,
    input: { name?: string; description?: string; permissions?: Permission[] },
  ) {
    await this.tx(ctx, actor, async (tx) => {
      const role = await tx.role.findFirst({
        where: { organizationId: ctx.orgId, key: roleKey },
        include: { permissions: true },
      });
      if (!role) throw new NotFoundError();
      if (role.isSystem && input.permissions)
        throw new ConflictError("Permissions of built-in roles cannot be changed. Create a custom role instead.");
      // Editing a role is granting/revoking for everyone who holds it: same subset rule, both before and after.
      if (
        !isSubset(
          role.permissions.map((p) => p.permissionKey),
          ctx.permissions,
        )
      )
        throw new ForbiddenError("You cannot edit a role with more permissions than you.");
      if (input.permissions && !isSubset(input.permissions, ctx.permissions))
        throw new ForbiddenError("A role cannot have permissions you do not hold.");
      await tx.role.update({
        where: { id: role.id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        },
      });
      const beforePerms = role.permissions.map((p) => p.permissionKey);
      const afterPerms = input.permissions ? [...new Set(input.permissions)] : beforePerms;
      await this.log(tx, ctx.orgId, actor, {
        action: "role.updated",
        resourceType: "role",
        resourceId: role.key,
        metadata: {
          ...(input.name ? { name: input.name } : {}),
          permissionsAdded: afterPerms.filter((p) => !beforePerms.includes(p)).sort(),
          permissionsRemoved: beforePerms.filter((p) => !afterPerms.includes(p)).sort(),
        },
      });
      if (input.permissions) {
        await tx.rolePermission.deleteMany({ where: { organizationId: ctx.orgId, roleId: role.id } });
        await tx.rolePermission.createMany({
          data: [...new Set(input.permissions)].map((permissionKey) => ({
            organizationId: ctx.orgId,
            roleId: role.id,
            permissionKey,
          })),
        });
      }
    });
  }

  async deleteRole(ctx: OrgContext, actor: Actor, roleKey: string) {
    await this.tx(ctx, actor, async (tx) => {
      const role = await tx.role.findFirst({
        where: { organizationId: ctx.orgId, key: roleKey },
        include: { _count: { select: { memberships: true, invitations: true } } },
      });
      if (!role) throw new NotFoundError();
      if (role.isSystem) throw new ConflictError("Built-in roles cannot be deleted.");
      if (role._count.memberships > 0 || role._count.invitations > 0)
        throw new ConflictError("Reassign members and invitations before deleting this role.");
      await tx.role.delete({ where: { id: role.id } });
      await this.log(tx, ctx.orgId, actor, { action: "role.deleted", resourceType: "role", resourceId: role.key });
    });
  }

  /** Roles are addressed by key within the current org, so ids from other tenants are meaningless here. */
  /** Email domain lock (empty = any address). */
  private async allowedDomains(tx: TenantTx, orgId: string): Promise<string[]> {
    const [row] = await tx.$queryRaw<{ domains: string[] }[]>`
      SELECT allowed_email_domains AS domains FROM organizations WHERE id = ${orgId}::uuid`;
    return row?.domains ?? [];
  }

  private async findGrantableRole(tx: TenantTx, ctx: OrgContext, roleKey: string) {
    const role = await tx.role.findFirst({
      where: { organizationId: ctx.orgId, key: roleKey },
      include: { permissions: true },
    });
    if (!role) throw new BadRequestError("Unknown role.");
    if (
      !isSubset(
        role.permissions.map((p) => p.permissionKey),
        ctx.permissions,
      )
    )
      throw new ForbiddenError("You cannot grant a role with more permissions than you hold.");
    return role;
  }
}

export const ALL_PERMISSIONS = PERMISSIONS;
