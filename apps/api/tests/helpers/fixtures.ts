import { DEFAULT_ROLE_PERMISSIONS, SYSTEM_ORG_ROLES, type SystemOrgRole } from "@consentos/shared-types";
import { withTenant, type Db } from "../../src/database/index.js";
import { uuidv7 } from "../../src/utils/uuid.js";

/** Unique, obviously-fake identifiers so tests never collide and never look like real people. */
export const unique = (prefix: string) => `${prefix}-${uuidv7().slice(-12)}`;

export async function createUser(db: Db, name = "Test User") {
  return db.user.create({
    data: {
      email: `${unique("user")}@test.consentos.invalid`,
      passwordHash: "not-a-real-hash",
      displayName: name,
    },
  });
}

export interface OrgFixture {
  orgId: string;
  roles: Record<SystemOrgRole, string>;
}

/**
 * Creates an organization the way the organizations service will (Step 1.6): the org id is generated
 * up front so the tenant context can be set BEFORE the insert, which RLS requires for INSERT ... RETURNING.
 */
export async function createOrganization(db: Db, adminUserId: string, name = "Test Org"): Promise<OrgFixture> {
  const orgId = uuidv7();
  const roles = {} as Record<SystemOrgRole, string>;
  await withTenant(db, { organizationId: orgId, userId: adminUserId }, async (tx) => {
    await tx.organization.create({
      data: { id: orgId, name, slug: unique("org"), dataRegion: "in", createdBy: adminUserId },
    });
    for (const key of SYSTEM_ORG_ROLES) {
      const role = await tx.role.create({ data: { organizationId: orgId, key, name: key, isSystem: true } });
      roles[key] = role.id;
      await tx.rolePermission.createMany({
        data: DEFAULT_ROLE_PERMISSIONS[key].map((permissionKey) => ({
          organizationId: orgId,
          roleId: role.id,
          permissionKey,
        })),
      });
    }
    await tx.membership.create({ data: { organizationId: orgId, userId: adminUserId, roleId: roles.org_admin } });
  });
  return { orgId, roles };
}

export async function addMember(db: Db, org: OrgFixture, actingUserId: string, userId: string, role: SystemOrgRole) {
  return withTenant(db, { organizationId: org.orgId, userId: actingUserId }, (tx) =>
    tx.membership.create({ data: { organizationId: org.orgId, userId, roleId: org.roles[role] } }),
  );
}
