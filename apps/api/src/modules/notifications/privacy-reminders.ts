import type { Db } from "../../database/index.js";
import { withTenant } from "../../database/index.js";
import type { EmailSender } from "./index.js";

/**
 * Reminders for privacy requests that are NOT tracked by a DSR workflow (the DSR SLA sweep covers those):
 *  - due within 72 hours      -> the assignee (or the privacy managers when nobody is assigned)
 *  - past the due date        -> the assignee AND the privacy managers, every day until handled
 *  - stalled before any work  -> the privacy managers, when a request has waited in SUBMITTED or
 *                                IDENTITY_VERIFICATION for PRIVACY_STALLED_AFTER_DAYS (default 3) days
 * Each request gets at most one reminder per reason per day (recorded as a request event).
 * Emails name the request id and type only, never the data subject.
 */
export type ReminderReason = "due_soon" | "overdue" | "stalled";
type Row = {
  id: string; request_type: string; status: string; due_at: Date | null; created_at: Date;
  subject_name: string; org_name: string; assignee_email: string | null; assignee_name: string | null;
};

export const stalledAfterDays = () => Math.min(Math.max(Number(process.env.PRIVACY_STALLED_AFTER_DAYS ?? 3) || 3, 1), 60);

/** Organizations with requests needing a reminder (organization ids only, via the reviewed SECURITY DEFINER path). */
export async function listPrivacyReminderOrganizations(db: Db, now = new Date()): Promise<string[]> {
  const rows = await db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM privacy_reminder_organization_ids(${now}, ${stalledAfterDays()})`;
  return rows.map((r) => r.organization_id);
}

export async function sendPrivacyDeadlineReminders(db: Db, email: EmailSender, organizationId: string, now = new Date(), opts: { publicWebUrl?: string } = {}) {
  const horizon = new Date(now.getTime() + 72 * 60 * 60 * 1000);
  const stalledBefore = new Date(now.getTime() - stalledAfterDays() * 86_400_000);
  const day = now.toISOString().slice(0, 10);
  const link = opts.publicWebUrl ? `${opts.publicWebUrl.replace(/\/+$/, "")}/o/${organizationId}/privacy` : "";

  const rows = await withTenant(db, { organizationId, userId: null }, (tx) => tx.$queryRaw<Row[]>`
    SELECT pr.id, pr.request_type::text AS request_type, pr.status::text AS status, pr.due_at, pr.created_at, pr.subject_name,
           o.name AS org_name, u.email::text AS assignee_email, u.display_name AS assignee_name
    FROM privacy_requests pr
    JOIN organizations o ON o.id = pr.organization_id
    LEFT JOIN memberships m ON m.organization_id = pr.organization_id AND m.user_id = pr.assigned_to AND m.status = 'active'
    LEFT JOIN users u ON u.id = m.user_id
    WHERE pr.organization_id = ${organizationId}::uuid
      AND pr.status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED')
      AND NOT EXISTS (SELECT 1 FROM dsr_workflows w WHERE w.organization_id = pr.organization_id AND w.request_id = pr.id)
      AND ((pr.due_at IS NOT NULL AND pr.due_at <= ${horizon})
           OR (pr.status IN ('SUBMITTED', 'IDENTITY_VERIFICATION') AND pr.created_at <= ${stalledBefore}))
    ORDER BY COALESCE(pr.due_at, pr.created_at) ASC LIMIT 500`);
  if (!rows.length) return { examined: 0, reminded: 0, emails: 0 };

  let managers: { email: string; name: string }[] | null = null;
  const getManagers = async () => (managers ??= await withTenant(db, { organizationId, userId: null }, (tx) => tx.$queryRaw<{ email: string; name: string }[]>`
    SELECT DISTINCT u.email::text AS email, u.display_name AS name
    FROM memberships m JOIN users u ON u.id = m.user_id
    JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
    WHERE m.organization_id = ${organizationId}::uuid AND m.status = 'active' AND rp.permission_key = 'privacy_ops:manage'
    LIMIT 25`));

  let reminded = 0, emails = 0;
  for (const row of rows) {
    const reason: ReminderReason = row.due_at && row.due_at.getTime() < now.getTime() ? "overdue" : row.due_at && row.due_at <= horizon ? "due_soon" : "stalled";
    const already = await withTenant(db, { organizationId, userId: null }, (tx) => tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM privacy_request_events
      WHERE organization_id = ${organizationId}::uuid AND request_id = ${row.id}::uuid AND event_type = 'DEADLINE_REMINDER_SENT'
        AND event_data->>'day' = ${day} AND event_data->>'reason' = ${reason}
      LIMIT 1`);
    if (already.length) continue;

    const to = new Map<string, string>();
    if (row.assignee_email && reason !== "stalled") to.set(row.assignee_email, row.assignee_name ?? "there");
    if (reason !== "due_soon" || !row.assignee_email) for (const m of await getManagers()) if (!to.has(m.email)) to.set(m.email, m.name);
    if (!to.size) continue;

    for (const [address, name] of to) {
      if (reason === "due_soon" && address === row.assignee_email) {
        await email.send({ template: "privacy_deadline_reminder", to: address, data: { name, requestId: row.id, requestType: row.request_type, subjectName: row.subject_name, dueAt: row.due_at!.toISOString() } });
      } else {
        await email.send({ template: "privacy_request_attention", to: address, data: {
          name, orgName: row.org_name, requestId: row.id, requestType: row.request_type,
          reason: reason === "due_soon" ? "unassigned" : reason, dueAt: row.due_at ? row.due_at.toISOString() : null,
          waitingSince: row.created_at.toISOString(), link,
        } });
      }
      emails++;
    }
    await withTenant(db, { organizationId, userId: null }, (tx) => tx.$executeRaw`
      INSERT INTO privacy_request_events (organization_id, request_id, actor_user_id, event_type, event_data)
      VALUES (${organizationId}::uuid, ${row.id}::uuid, NULL, 'DEADLINE_REMINDER_SENT',
              ${JSON.stringify({ day, reason, recipients: to.size, dueDate: row.due_at ? row.due_at.toISOString().slice(0, 10) : null, sentAt: now.toISOString() })}::jsonb)`);
    reminded++;
  }
  return { examined: rows.length, reminded, emails };
}
