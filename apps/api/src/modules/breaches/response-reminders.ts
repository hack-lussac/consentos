import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";

/**
 * Reminder emails for open breach response actions that are due within 2 days or overdue. The owner gets them (or the
 * people who manage compliance when there is no owner), at most once a day per action. Run by the breach worker.
 */
export class BreachActionReminders {
  constructor(private readonly db: Db, private readonly opts: { email?: EmailSender; publicWebUrl?: string } = {}) {}

  private tx<T>(orgId: string, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: null }, fn); }

  async remind(orgId: string, now = new Date()): Promise<{ actions: number; emails: number }> {
    if (!this.opts.email) return { actions: 0, emails: 0 };
    const ctx = await this.tx(orgId, async (tx) => {
      const due = await tx.$queryRaw<{ id: string; title: string; due_at: Date; reference: string; owner_user_id: string | null }[]>`
        SELECT a.id::text, a.title, a.due_at, i.reference, a.owner_user_id::text
        FROM breach_actions a JOIN breach_incidents i ON i.organization_id = a.organization_id AND i.id = a.incident_id
        WHERE a.organization_id = ${orgId}::uuid AND a.status = 'OPEN' AND a.due_at IS NOT NULL AND a.due_at <= ${new Date(now.getTime() + 2 * 86_400_000)}
          AND i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE') AND (a.reminded_at IS NULL OR a.reminded_at < ${new Date(now.getTime() - 86_400_000)})
        ORDER BY a.due_at LIMIT 200`;
      if (!due.length) return null;
      const people = await tx.$queryRaw<{ id: string; email: string; name: string }[]>`
        SELECT u.id::text, u.email::text AS email, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND u.id = ANY(${due.map((d) => d.owner_user_id).filter(Boolean)}::uuid[])`;
      const managers = await tx.$queryRaw<{ id: string; email: string; name: string }[]>`
        SELECT DISTINCT u.id::text, u.email::text AS email, u.display_name AS name
        FROM memberships m JOIN users u ON u.id = m.user_id
        JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
        WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage' LIMIT 25`;
      const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
      return { due, people: new Map(people.map((p) => [p.id, p])), managers, org: org?.name ?? "your organization" };
    });
    if (!ctx) return { actions: 0, emails: 0 };
    const per = new Map<string, { to: { email: string; name: string }; items: typeof ctx.due }>();
    for (const d of ctx.due) {
      const o = d.owner_user_id ? ctx.people.get(d.owner_user_id) : undefined;
      for (const to of o ? [o] : ctx.managers) { const e = per.get(to.email) ?? { to, items: [] }; e.items.push(d); per.set(to.email, e); }
    }
    const link = this.opts.publicWebUrl ? `${this.opts.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/breaches` : "";
    const sent = new Set<string>(); let emails = 0;
    for (const { to, items } of per.values()) {
      const lines = items.slice(0, 20).map((d) => `- ${d.title} (breach ${d.reference}): ${d.due_at < now ? "was due" : "due"} ${d.due_at.toISOString().slice(0, 10)}`);
      const text = [`These breach response actions at ${ctx.org} need attention:`, "", ...lines, items.length > 20 ? `And ${items.length - 20} more.` : "", "", link ? `Open the breach register: ${link}` : ""].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
      try {
        await this.opts.email.send({ template: "breach_notice", to: to.email, data: { name: to.name, orgName: ctx.org, subject: `Breach response: ${items.length} action${items.length === 1 ? "" : "s"} need${items.length === 1 ? "s" : ""} attention`, body: text } });
        emails++; items.forEach((d) => sent.add(d.id));
      } catch { /* try again next run */ }
    }
    if (sent.size) await this.tx(orgId, (tx) => tx.$executeRaw`UPDATE breach_actions SET reminded_at = ${now} WHERE organization_id = ${orgId}::uuid AND id = ANY(${[...sent]}::uuid[])`);
    return { actions: sent.size, emails };
  }
}
