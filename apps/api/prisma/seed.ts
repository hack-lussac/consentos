// Seeds reference data. Runs as the OWNER role (DATABASE_MIGRATION_URL). Idempotent.
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  SYSTEM_ORG_ROLES,
} from "@consentos/shared-types";
import { createDb } from "../src/database/client.js";
import { withTenant } from "../src/database/tenant.js";

const PLANS = [
  { key: "free", name: "Free" },
  { key: "starter", name: "Starter" },
  { key: "professional", name: "Professional" },
  { key: "growth", name: "Growth" },
  { key: "business", name: "Business" },
  { key: "enterprise", name: "Enterprise" },
] as const;

export async function seed(
  connectionString: string,
  organizationIds: string[] = [],
): Promise<{ permissions: number; plans: number; roleGrantsAdded: number }> {
  const db = createDb(connectionString, { maxConnections: 2 });

  try {
    await db.$transaction(async (tx) => {
      for (const key of PERMISSIONS) {
        const [resource, action] = key.split(":");

        await tx.permission.upsert({
          where: { key },
          create: {
            key,
            description: `${action} ${resource?.replace(/_/g, " ")}`,
          },
          update: {},
        });
      }

      for (const plan of PLANS) {
        await tx.plan.upsert({
          where: {
            key_version: { key: plan.key, version: 1 },
          },
          create: { ...plan, version: 1 },
          update: { name: plan.name },
        });
      }
    });

    let roleGrantsAdded = 0;

    for (const organizationId of [...new Set(organizationIds)]) {
      const added = await withTenant(
        db,
        { organizationId, userId: null },
        async (tx) => {
          const systemRoles = await tx.role.findMany({
            where: {
              organizationId,
              isSystem: true,
              key: { in: [...SYSTEM_ORG_ROLES] },
            },
            select: {
              id: true,
              key: true,
            },
          });

          let inserted = 0;

          for (const role of systemRoles) {
            const roleKey = role.key as (typeof SYSTEM_ORG_ROLES)[number];

            const result = await tx.rolePermission.createMany({
              data: DEFAULT_ROLE_PERMISSIONS[roleKey].map((permissionKey) => ({
                organizationId,
                roleId: role.id,
                permissionKey,
              })),
              skipDuplicates: true,
            });

            inserted += result.count;
          }

          return inserted;
        },
      );

      roleGrantsAdded += added;
      console.warn(`Synced organization ${organizationId}: ${added} grants added`);
    }

    return {
      permissions: await db.permission.count(),
      plans: await db.plan.count(),
      roleGrantsAdded,
    };
  } finally {
    await db.$disconnect();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_MIGRATION_URL;

  if (!url) {
    console.error("DATABASE_MIGRATION_URL is required (owner role).");
    process.exit(1);
  }

  const organizationIds = (process.env.SEED_ORGANIZATION_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  const result = await seed(url, organizationIds);

  console.warn(
    `Seed completed: ${result.permissions} permissions, ${result.plans} plans, ${result.roleGrantsAdded} role grants added.`,
  );
}
