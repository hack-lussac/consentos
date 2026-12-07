/**
 * Change an organization's plan (operator only: connects as the database owner).
 *
 *   pnpm --filter @consentos/api plan:list
 *   pnpm --filter @consentos/api plan:set -- <org slug or id> <free|starter|growth|business|enterprise> [--months 12 | --trial-days 14 | --until 2027-12-31]
 *
 * Without --months/--until the plan has no end date. --trial-days makes it a trial that drops to Free when it ends.
 * Locally it reads ../../.env; on Render, open the API service's Shell and run: node --import tsx scripts/set-plan.ts ...
 */
import { randomUUID } from "node:crypto";
import pg from "pg";

const url = process.env.DATABASE_MIGRATION_URL;
if (!url) { console.error("DATABASE_MIGRATION_URL is required (owner role)."); process.exit(1); }
const args = process.argv.slice(2).filter((a) => a !== "--");
const client = new pg.Client({ connectionString: url, ssl: /sslmode=require|render\.com/.test(url) ? { rejectUnauthorized: false } : undefined });
await client.connect();
try {
  if (!args.length || args[0] === "list") {
    const r = await client.query(`
      SELECT o.slug, o.name, app.effective_plan(o.id) AS plan, s.status, to_char(s.current_period_end, 'YYYY-MM-DD') AS ends
        FROM organizations o
        LEFT JOIN LATERAL (SELECT * FROM subscriptions s WHERE s.organization_id = o.id ORDER BY created_at DESC LIMIT 1) s ON true
       ORDER BY o.created_at`);
    console.warn(r.rows.map((o) => `${o.slug.padEnd(24)} ${String(o.name).padEnd(28)} ${String(o.plan).padEnd(11)} ${String(o.status ?? "").padEnd(9)} ${o.ends ?? ""}`).join("\n") || "No organizations.");
  } else {
    const [who, planKey, ...rest] = args;
    const opt = (k: string) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
    const months = opt("--months"), trialDays = opt("--trial-days"), until = opt("--until");
    const org = (await client.query(`SELECT id, name FROM organizations WHERE slug::text = $1 OR id::text = $1`, [who])).rows[0];
    if (!org) throw new Error(`No organization "${who}". Run plan:list to see them.`);
    const plan = (await client.query(`SELECT p.id, l.name FROM plans p JOIN plan_limits l ON l.plan_key = p.key WHERE p.key = $1 AND p.is_active ORDER BY p.version DESC LIMIT 1`, [planKey])).rows[0];
    if (!plan) throw new Error(`No plan "${planKey}". Use free, starter, growth, business or enterprise.`);
    const ends = until ? new Date(`${until}T23:59:59+05:30`) : months ? new Date(Date.now() + Number(months) * 30.44 * 86_400_000)
      : trialDays ? new Date(Date.now() + Number(trialDays) * 86_400_000) : null;
    if (ends && Number.isNaN(ends.getTime())) throw new Error("That end date isn't valid.");
    await client.query(`INSERT INTO subscriptions (id, organization_id, plan_id, status, provider, current_period_end, updated_at)
                        VALUES ($1, $2, $3, $4, 'manual', $5, now())`, [randomUUID(), org.id, plan.id, trialDays ? "trialing" : "active", ends]);
    console.warn(`${org.name} is now on ${plan.name}${ends ? ` until ${ends.toISOString().slice(0, 10)}` : ""}${trialDays ? " (trial)" : ""}.`);
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e); process.exitCode = 1;
} finally {
  await client.end();
}
