// Give or take away a platform role. This is the ONLY way to create a platform administrator: there is no screen or API for it.
//   node --env-file=../../.env --import tsx scripts/platform-role.ts <email> <super_admin|platform_support|none>
import { createDb } from "../src/database/client.js";

const [email, role] = process.argv.slice(2);
if (!email || !role || !["super_admin", "platform_support", "none"].includes(role)) {
  console.error("Usage: platform-role.ts <email> <super_admin|platform_support|none>");
  process.exit(2);
}
const url = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_MIGRATION_URL (or DATABASE_URL) is missing."); process.exit(2); }

const db = createDb(url, { maxConnections: 1 });
try {
  const rows = await db.$queryRaw<{ id: string; mfa: Date | null; role: string | null }[]>`
    SELECT id, mfa_enabled_at AS mfa, platform_role::text AS role FROM users WHERE lower(email::text) = lower(${email}) AND status = 'active'`;
  const u = rows[0];
  if (!u) { console.error("No active user with that email."); process.exit(1); }
  if (role === "none") await db.$executeRaw`UPDATE users SET platform_role = NULL WHERE id = ${u.id}::uuid`;
  else await db.$executeRaw`UPDATE users SET platform_role = ${role}::platform_role WHERE id = ${u.id}::uuid`;
  console.log(`${email}: ${u.role ?? "no platform role"} -> ${role === "none" ? "no platform role" : role}`);
  if (role !== "none" && !u.mfa) console.log("Note: this person has not turned on two-step sign-in yet. The platform console stays locked until they do (Security settings).");
} finally { await db.$disconnect(); }
