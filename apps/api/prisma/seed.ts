// Seeds reference data. Runs as the OWNER role (DATABASE_MIGRATION_URL). Idempotent.
import { PERMISSIONS } from "@consentos/shared-types";
import { createDb } from "../src/database/client.js";

const PLANS = [
  { key: "free", name: "Free" },
  { key: "starter", name: "Starter" },
  { key: "professional", name: "Professional" },
  { key: "enterprise", name: "Enterprise" },
] as const;

export async function seed(connectionString: string): Promise<{ permissions: number; plans: number }> {
  const db = createDb(connectionString, { maxConnections: 2 });
  try {
    await db.$transaction(async (tx) => {
      for (const key of PERMISSIONS) {
        const [resource, action] = key.split(":");
        await tx.permission.upsert({
          where: { key },
          create: { key, description: `${action} ${resource?.replace(/_/g, " ")}` },
          update: {},
        });
      }
      for (const p of PLANS) {
        await tx.plan.upsert({
          where: { key_version: { key: p.key, version: 1 } },
          create: { ...p, version: 1 },
          update: { name: p.name },
        });
      }
    });
    return { permissions: await db.permission.count(), plans: await db.plan.count() };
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
  const r = await seed(url);
  console.warn(`seeded: ${r.permissions} permissions, ${r.plans} plans`);
}
