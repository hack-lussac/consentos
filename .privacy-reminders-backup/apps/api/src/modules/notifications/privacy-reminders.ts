import type { Db } from "../../database/index.js";
import { withTenant } from "../../database/index.js";
import type { EmailSender } from "./index.js";

type ReminderRow = { id: string; organization_id: string; subject_name: string; request_type: string; due_at: Date; assignee_email: string; assignee_name: string };
/** Sends one internal reminder per request/due-date/day. Invoke from a scheduler once daily per organization. */
export async function sendPrivacyDeadlineReminders(db: Db, email: EmailSender, organizationId: string, now = new Date()) {
  const horizon = new Date(now.getTime() + 72 * 60 * 60 * 1000);
  const rows = await withTenant(db, { organizationId, userId: null }, tx => tx.$queryRaw<ReminderRow[]>`
    SELECT pr.id, pr.organization_id, pr.subject_name, pr.request_type::text AS request_type, pr.due_at,
           u.email AS assignee_email, u.display_name AS assignee_name
    FROM privacy_requests pr
    JOIN memberships m ON m.organization_id = pr.organization_id AND m.user_id = pr.assigned_to AND m.status = 'active'
    JOIN users u ON u.id = m.user_id
    WHERE pr.organization_id = ${organizationId}::uuid AND pr.due_at IS NOT NULL
      AND pr.due_at <= ${horizon} AND pr.status NOT IN ('COMPLETED','REJECTED','CANCELLED')
    ORDER BY pr.due_at ASC LIMIT 500`);
  let sent = 0;
  for (const row of rows) {
    const dayKey = row.due_at.toISOString().slice(0, 10);
    const alreadySent = await withTenant(db, { organizationId, userId: null }, tx => tx.$queryRaw<{ id: string }[]>`SELECT id FROM privacy_request_events WHERE organization_id=${organizationId}::uuid AND request_id=${row.id}::uuid AND event_type='DEADLINE_REMINDER_SENT' AND event_data->>'dueDate'=${dayKey} LIMIT 1`);
    if (alreadySent.length) continue;
    await email.send({ template: "privacy_deadline_reminder", to: row.assignee_email, data: { name: row.assignee_name, requestId: row.id, requestType: row.request_type, subjectName: row.subject_name, dueAt: row.due_at.toISOString() } });
    await withTenant(db, { organizationId, userId: null }, tx => tx.$executeRaw`INSERT INTO privacy_request_events (organization_id, request_id, actor_user_id, event_type, event_data) VALUES (${organizationId}::uuid, ${row.id}::uuid, NULL, 'DEADLINE_REMINDER_SENT', ${JSON.stringify({ dueDate: dayKey, sentAt: now.toISOString() })}::jsonb)`);
    sent++;
  }
  return { examined: rows.length, sent };
}
