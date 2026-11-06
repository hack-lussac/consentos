import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "../../src/database/migrator.js";
import { seed } from "../../prisma/seed.js";

/** Migrate + seed once before the integration suite. Requires DATABASE_MIGRATION_URL (owner role). */
export default async function setup(): Promise<void> {
  // CONSENTOS_TEST_DATABASE_GUARD: never migrate or seed a non-test database.
  const url = process.env.DATABASE_MIGRATION_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!url || !appUrl) {
    throw new Error("Integration tests require DATABASE_MIGRATION_URL and DATABASE_URL.");
  }

  for (const [name, value] of [["DATABASE_MIGRATION_URL", url], ["DATABASE_URL", appUrl]] as const) {
    let databaseName: string;
    try {
      databaseName = decodeURIComponent(new URL(value).pathname.slice(1));
    } catch {
      throw new Error(`${name} is not a valid database URL.`);
    }

    if (databaseName !== "consentos_test") {
      throw new Error(`${name} must target consentos_test; refusing to run integration setup.`);
    }
  }

  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../prisma/migrations");
  await migrate(url, dir);
  await seed(url);
}
