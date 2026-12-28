import type { Db } from "../../database/index.js";
import { withTenant } from "../../database/index.js";
import type { EmailSender } from "./index.js";

/**
 * Expiry reminders for library documents. Each document is reminded in steps, never twice for the same step:
 *   1 = inside its reminder window (default 30 days), 2 = within 7 days, 3 = expired (then once a week until replaced or archived).
 * A new expiry date (a new version or an edit) starts the steps again. Emails name the document, never its contents.
 */
export async function listDocumentReminderOrganizations(db: Db, now = new Date()): Promise<string[]> {
  const rows = await db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM document_expiry_organization_ids(${now})`;
  return rows.map((r) => r.organization_id);
}

type Doc = { id: string; title: string; expires_on: Date; days_left: number; reminder_stage: number; last_reminded_on: Date | null; owner_email: string | null; owner_name: string | null; org_name: string };

export async function sendDocumentExpiryReminders(db: Db, email: EmailSender, organizationId: string, now = new Date(), opts: { publicWebUrl?: string } = {}) {
  const today = now.toISOString().slice(0, 10);
  const link = opts.publicWebUrl ? `${opts.publicWebUrl.replace(/\/+$/, "")}/o/${organizationId}/documents` : "";
  const docs = await withTenant(db, { organizationId, userId: null }, (tx) => tx.$queryRaw<Doc[]>`
    SELECT d.id, d.title, d.expires_on, (d.expires_on - ${today}::date)::int AS days_left, d.reminder_stage, d.last_reminded_on,
           u.email::text AS owner_email, u.display_name AS owner_name, o.name AS org_name
      FROM library_documents d JOIN organizations o ON o.id = d.organization_id
      LEFT JOIN memberships m ON m.organization_id = d.organization_id AND m.user_id = d.created_by AND m.status = 'active'
      LEFT JOIN users u ON u.id = m.user_id
     WHERE d.organization_id = ${organizationId}::uuid AND d.archived_at IS NULL AND d.expires_on IS NOT NULL
       AND d.expires_on <= ${today}::date + d.remind_days
     ORDER BY d.expires_on LIMIT 500`);
  if (!docs.length) return { examined: 0, reminded: 0, emails: 0 };
  const managers = await withTenant(db, { organizationId, userId: null }, (tx) => tx.$queryRaw<{ email: string; name: string }[]>`
    SELECT DISTINCT u.email::text AS email, u.display_name AS name
      FROM memberships m JOIN users u ON u.id = m.user_id
      JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
     WHERE m.organization_id = ${organizationId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage' LIMIT 25`);
  let reminded = 0, emails = 0;
  for (const d of docs) {
    const due = d.days_left < 0 ? 3 : d.days_left <= 7 ? 2 : 1;
    const weeklyNag = due === 3 && d.reminder_stage === 3 && (!d.last_reminded_on || (now.getTime() - d.last_reminded_on.getTime()) / 86_400_000 >= 7);
    if (due <= d.reminder_stage && !weeklyNag) continue;
    const to = new Map<string, string>();
    if (d.owner_email) to.set(d.owner_email, d.owner_name ?? "there");
    for (const m of managers) if (!to.has(m.email)) to.set(m.email, m.name);
    if (!to.size) continue;
    const when = d.expires_on.toISOString().slice(0, 10);
    const subject = due === 3 ? `Document expired: ${d.title}` : `Document expires on ${when}: ${d.title}`;
    const body = due === 3
      ? `"${d.title}" expired on ${when}. Upload a current version or archive it so your records stay accurate.${link ? ` Open the library: ${link}` : ""}`
      : `"${d.title}" expires on ${when} (${d.days_left} ${d.days_left === 1 ? "day" : "days"} left). Upload a renewed version before then.${link ? ` Open the library: ${link}` : ""}`;
    for (const [address, name] of to) { await email.send({ template: "dpdp_notice", to: address, data: { name, orgName: d.org_name, subject, body } }); emails++; }
    await withTenant(db, { organizationId, userId: null }, (tx) => tx.$executeRaw`UPDATE library_documents SET reminder_stage = ${due}, last_reminded_on = ${today}::date WHERE id = ${d.id}::uuid`);
    reminded++;
  }
  return { examined: docs.length, reminded, emails };
}
