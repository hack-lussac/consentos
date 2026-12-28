import { withTenant, type Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";

/**
 * Tells a company's administrators that product staff asked to open their workspace.
 * Administrators are the people who can approve it (permission organization:update).
 * A failed email never blocks the request: the request still shows on the Access page.
 */
export async function notifySupportRequest(
  db: Db, o: { email?: EmailSender | undefined; publicWebUrl?: string | undefined },
  req: { orgId: string; staffUserId: string; reason: string; level: "read" | "manage" },
): Promise<{ sent: number }> {
  if (!o.email) return { sent: 0 };
  try {
    const ctx = await withTenant(db, { organizationId: req.orgId, userId: req.staffUserId }, async (tx) => {
      const admins = await tx.$queryRaw<{ email: string; name: string | null }[]>`
        SELECT DISTINCT u.email::text AS email, u.display_name AS name
          FROM memberships m JOIN users u ON u.id = m.user_id
          JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
         WHERE m.organization_id = ${req.orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'organization:update'
           AND u.id <> ${req.staffUserId}::uuid LIMIT 10`;
      const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${req.orgId}::uuid`;
      const [ex] = await tx.$queryRaw<{ e: string[] }[]>`SELECT alert_emails AS e FROM automation_settings WHERE organization_id = ${req.orgId}::uuid`;
      const have = new Set(admins.map((x) => x.email.toLowerCase()));
      for (const e of ex?.e ?? []) if (!have.has(e)) admins.push({ email: e, name: null });
      return { admins, org: org?.name ?? "your organization" };
    });
    const base = o.publicWebUrl?.replace(/\/+$/, "");
    const link = base ? `${base}/o/${req.orgId}/access` : "";
    const what = req.level === "manage" ? "view and change" : "view";
    const body = [
      `ANTIMORA support staff asked for temporary access to ${ctx.org}.`, "",
      `Access asked for: ${what} your workspace`,
      `Reason given: ${req.reason.replace(/[\r\n]+/g, " ").slice(0, 500)}`, "",
      "Nothing is opened until one of your administrators approves. You choose how long it lasts, and you can end it at any time.",
      link ? `\nApprove or deny it here: ${link}` : "\nApprove or deny it on the Access page.",
      "\nIf you did not expect this request, deny it.",
    ].join("\n");
    let sent = 0;
    for (const a of ctx.admins) {
      try { await o.email.send({ template: "dpdp_notice", to: a.email, data: { name: a.name ?? "", orgName: ctx.org, subject: `Support access requested – ${ctx.org}`, body } }); sent++; } catch { /* the request is still on the Access page */ }
    }
    return { sent };
  } catch { return { sent: 0 }; }
}
