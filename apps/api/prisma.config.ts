// Prisma 7 configuration. Migrations run as the OWNER role; the API runtime uses DATABASE_URL (app role).
import { defineConfig } from "prisma/config";
import process from "node:process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Load the workspace root environment file.
process.loadEnvFile(
  resolve(dirname(fileURLToPath(import.meta.url)), "../../.env"),
);

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  datasource: { url: process.env.DATABASE_MIGRATION_URL ?? "" },
});
