// Public API of the permissions module: organization context resolution and permission checks.
import type { RequestHandler } from "express";
import { PERMISSIONS, type Permission } from "@consentos/shared-types";
import { z } from "zod";
import { AppError, ForbiddenError, NotFoundError, UnauthorizedError } from "../../common/errors.js";
import { withTenant, type Db } from "../../database/index.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's official augmentation point
  namespace Express {
    interface Request {
      org?: OrgContext;
    }
  }
}

export interface OrgContext {
  orgId: string;
  membershipId: string;
  roleKey: string;
  permissions: ReadonlySet<Permission>;
}

const KNOWN = new Set<string>(PERMISSIONS);
const uuid = z.string().uuid();

export class OrganizationSuspendedError extends AppError {
  constructor() {
    super(403, "organization_suspended", "This organization is suspended.");
  }
}

/** Email domain lock: an empty list allows every address. */
export function emailDomainAllowed(email: string, domains: readonly string[]): boolean {
  if (domains.length === 0) return true;
  const at = email.lastIndexOf("@");
  return at > 0 && domains.includes(email.slice(at + 1).toLowerCase());
}

export class MfaRequiredForOrgError extends AppError {
  constructor() {
    super(
      403,
      "org_mfa_required",
      "This organization requires two-step sign-in. Turn it on under Settings > Security, then come back.",
    );
  }
}

export class EmailDomainNotAllowedError extends AppError {
  constructor(domains: readonly string[]) {
    super(
      403,
      "email_domain_not_allowed",
      `This organization only allows accounts with an email address at ${domains.join(" or ")}. Sign in with your work email.`,
    );
  }
}

/** True when every permission in `wanted` is held in `held`. Basis of the anti-escalation rule. */
export function isSubset(wanted: Iterable<string>, held: ReadonlySet<string>): boolean {
  for (const p of wanted) if (!held.has(p)) return false;
  return true;
}

/**
 * Resolves organization membership and permissions directly from PostgreSQL.
 * Avoids stale authorization decisions caused by cache invalidation failures.
 */
export class PermissionResolver {
  constructor(private readonly db: Db) {}

  /** Returns null when the user is not an active member (callers answer 404, not 403). */
  async resolve(orgId: string, userId: string): Promise<OrgContext | null> {
    const row = await withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const m = await tx.membership.findFirst({
        where: { organizationId: orgId, userId, status: "active" },
        select: {
          id: true,
          organization: { select: { status: true } },
          role: { select: { key: true, permissions: { select: { permissionKey: true } } } },
        },
      });
      if (!m) {
        // Not a member: a platform administrator may be inside on a support grant the company's own administrator approved.
        const [g] = await tx.$queryRaw<{ id: string; level: string; orgStatus: string }[]>`
          SELECT g.id, g.access_level AS level, o.status::text AS "orgStatus"
            FROM support_access_grants g
            JOIN users u ON u.id = g.requested_by
            JOIN organizations o ON o.id = g.organization_id
           WHERE g.organization_id = ${orgId}::uuid AND g.requested_by = ${userId}::uuid AND g.status = 'approved' AND g.expires_at > now()
             AND u.platform_role IS NOT NULL AND u.mfa_enabled_at IS NOT NULL AND u.status = 'active'`;
        if (!g) return null;
        await tx.$executeRaw`UPDATE support_access_grants SET last_used_at = now() WHERE id = ${g.id}::uuid AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`;
        const admin = g.level === "manage"
          ? await tx.role.findFirst({ where: { organizationId: orgId, key: "org_admin" }, select: { permissions: { select: { permissionKey: true } } } })
          : null;
        return { support: { id: g.id, level: g.level, orgStatus: g.orgStatus, perms: admin ? admin.permissions.map((p) => p.permissionKey) : null } };
      }
      // Email domain lock (migration 202612140001): read with the membership, in the same tenant transaction.
      const [lock] = await tx.$queryRaw<{ domains: string[]; email: string; requireMfa: boolean; mfaOn: boolean }[]>`
        SELECT o.allowed_email_domains AS domains, u.email::text AS email,
               o.require_mfa AS "requireMfa", (u.mfa_enabled_at IS NOT NULL) AS "mfaOn"
        FROM organizations o, users u WHERE o.id = ${orgId}::uuid AND u.id = ${userId}::uuid`;
      return { ...m, lock };
    });

    if (!row) return null;
    if ("support" in row && row.support) {
      if (row.support.orgStatus !== "active") throw new OrganizationSuspendedError();
      // Read access is every "read" permission; manage access is what the company's own administrator role has. It never exceeds that.
      const perms = row.support.perms ?? PERMISSIONS.filter((p) => p.endsWith(":read"));
      return {
        orgId,
        membershipId: row.support.id,
        roleKey: row.support.level === "manage" ? "support_manage" : "support_read",
        permissions: new Set(perms.filter((p) => KNOWN.has(p)) as Permission[]),
      };
    }
    if (row.organization.status !== "active") throw new OrganizationSuspendedError();
    if (row.lock && !emailDomainAllowed(row.lock.email, row.lock.domains)) throw new EmailDomainNotAllowedError(row.lock.domains);

    if (row.lock?.requireMfa && !row.lock.mfaOn) throw new MfaRequiredForOrgError();

    const perms = row.role.permissions.map((p) => p.permissionKey);
    return {
      orgId,
      membershipId: row.id,
      roleKey: row.role.key,
      permissions: new Set(perms.filter((p) => KNOWN.has(p)) as Permission[]),
    };
  }
}

/**
 * Resolves :orgId from the route against the caller's membership in the database.
 * The browser-supplied id is only a selector: non-members get 404 so existence is not disclosed.
 */
export function orgContext(resolver: PermissionResolver): RequestHandler {
  return async (req, _res, next) => {
    if (!req.auth) return next(new UnauthorizedError());
    const orgId = req.params.orgId;
    if (!uuid.safeParse(orgId).success) return next(new NotFoundError());
    try {
      const ctx = await resolver.resolve(orgId as string, req.auth.userId);
      if (!ctx) return next(new NotFoundError());
      req.org = ctx;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Must run after orgContext. Members lacking the permission get 403 (they already know the org exists). */
export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.org) return next(new NotFoundError());
    if (!req.org.permissions.has(permission)) return next(new ForbiddenError());
    next();
  };
}
