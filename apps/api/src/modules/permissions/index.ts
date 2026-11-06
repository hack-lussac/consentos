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
    const row = await withTenant(this.db, { organizationId: orgId, userId }, (tx) =>
      tx.membership.findFirst({
        where: { organizationId: orgId, userId, status: "active" },
        select: {
          id: true,
          organization: { select: { status: true } },
          role: { select: { key: true, permissions: { select: { permissionKey: true } } } },
        },
      }),
    );

    if (!row) return null;
    if (row.organization.status !== "active") throw new OrganizationSuspendedError();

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
