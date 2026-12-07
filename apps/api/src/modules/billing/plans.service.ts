import { withTenant, type Db } from "../../database/index.js";

/** What each plan allows (from plan_limits, migration 202612180001), and how much of it an organization uses. */
export const RESOURCES = [
  "websites", "members", "people_per_month", "site_scans_per_month", "data_connections", "consent_managers",
  "custom_roles", "api_keys", "webhooks", "custom_domains",
] as const;
export type Resource = (typeof RESOURCES)[number];
type Limits = Record<Resource, number | null>;
type PlanRow = { plan_key: string; name: string; position: number; monthly_inr: number | null; yearly_inr: number | null; limits: Limits };

const view = (p: PlanRow) => ({ key: p.plan_key, name: p.name, monthlyInr: p.monthly_inr, yearlyInr: p.yearly_inr, limits: p.limits });

export class PlanService {
  constructor(private readonly db: Db, private readonly contactEmail: string | null = null) {}

  /** The plans on sale, cheapest first. No sign-in needed (the public pricing page reads this). */
  async catalog() {
    const rows = await this.db.$queryRaw<PlanRow[]>`SELECT plan_key, name, position, monthly_inr, yearly_inr, limits FROM plan_limits WHERE listed ORDER BY position`;
    return { currency: "INR", gstNote: "Prices exclude 18% GST.", contactEmail: this.contactEmail, plans: rows.map(view) };
  }

  /** The organization's plan in force, its subscription dates and how much of each limit it uses. */
  async forOrganization(orgId: string, userId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const [sub] = await tx.$queryRaw<{ key: string; status: string; current_period_end: Date | null; effective: string }[]>`
        SELECT p.key, s.status::text AS status, s.current_period_end, app.effective_plan(${orgId}::uuid) AS effective
          FROM subscriptions s JOIN plans p ON p.id = s.plan_id
         WHERE s.organization_id = ${orgId}::uuid ORDER BY s.created_at DESC LIMIT 1`;
      const effective = sub?.effective ?? "free";
      const [plan] = await tx.$queryRaw<PlanRow[]>`SELECT plan_key, name, position, monthly_inr, yearly_inr, limits FROM plan_limits WHERE plan_key = ${effective}`;
      const usage = {} as Record<Resource, number>;
      for (const r of RESOURCES) {
        const [u] = await tx.$queryRaw<{ n: bigint }[]>`SELECT app.plan_usage(${orgId}::uuid, ${r}) AS n`;
        usage[r] = Number(u?.n ?? 0);
      }
      const limits = plan?.limits ?? ({} as Limits);
      return {
        plan: plan ? view(plan) : null,
        subscription: sub ? {
          planKey: sub.key, status: sub.status, endsAt: sub.current_period_end,
          trial: sub.status === "trialing", expired: sub.effective !== sub.key && sub.key !== "professional",
        } : null,
        usage,
        over: RESOURCES.filter((r) => limits[r] !== null && limits[r] !== undefined && usage[r] > (limits[r] as number)),
        contactEmail: this.contactEmail,
      };
    });
  }
}
