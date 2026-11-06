import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "../src/database/migrator.js";

const url = process.env.DATABASE_MIGRATION_URL;
if (!url) {
  console.error("DATABASE_MIGRATION_URL is required (owner role).");
  process.exit(1);
}
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../prisma/migrations");
const r = await migrate(url, dir);
console.warn(`migrations: ${r.applied.length} applied, ${r.alreadyApplied.length} already applied`);
for (const m of r.applied) console.warn(`  + ${m}`);
