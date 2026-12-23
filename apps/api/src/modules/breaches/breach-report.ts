import { withTenant, type Db } from "../../database/index.js";
import { NotFoundError } from "../../common/errors.js";
import { DEADLINE_LABEL, type DeadlineKind } from "./breach.rules.js";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * One document about one breach: what happened, when you knew, what you decided, who was told and when, the proof kept, and what changed after.
 * For the Data Protection Board, CERT-In, an insurer, an auditor or your own board. Contact details of affected people are never included.
 */
export async function breachReport(db: Db, orgId: string, userId: string, id: string, now = new Date()) {
  return withTenant(db, { organizationId: orgId, userId }, async (tx) => {
    const [b] = await tx.$queryRaw<{ id: string; reference: string; title: string; description: string; stage: string; severity: string; began_at: Date | null; aware_at: Date; contained_at: Date | null; closed_at: Date | null;
      systems: string[]; data_categories: string[]; sensitive_data: boolean; children_data: boolean; people_estimate: number | null; reportable: boolean | null; assessment_reasons: string | null; root_cause: string; lessons_learned: string; mitigation: string; owner: string | null }[]>`
      SELECT i.id::text, i.reference, i.title, i.description, i.stage, i.severity, i.began_at, i.aware_at, i.contained_at, i.closed_at, i.systems, i.data_categories, i.sensitive_data, i.children_data, i.people_estimate, i.reportable,
             i.assessment_reasons, i.root_cause, i.lessons_learned, i.mitigation, u.display_name AS owner
      FROM breach_incidents i LEFT JOIN users u ON u.id = i.owner_user_id WHERE i.organization_id = ${orgId}::uuid AND i.id = ${id}::uuid`;
    if (!b) throw new NotFoundError("Breach not found.");
    const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
    const dl = await tx.$queryRaw<{ kind: string; due_at: Date; met_at: Date | null; waived: boolean; extended_to: Date | null; extension_reason: string | null }[]>`
      SELECT kind, due_at, met_at, waived, extended_to, extension_reason FROM breach_deadlines WHERE organization_id = ${orgId}::uuid AND incident_id = ${id}::uuid ORDER BY due_at`;
    const notices = await tx.$queryRaw<{ kind: string; status: string; subject: string; approved_by: string | null; approved_at: Date | null; sent_at: Date | null; reference: string | null }[]>`
      SELECT n.kind, n.status, n.subject, u.display_name AS approved_by, n.approved_at, n.sent_at, n.reference FROM breach_notices n LEFT JOIN users u ON u.id = n.approved_by
      WHERE n.organization_id = ${orgId}::uuid AND n.incident_id = ${id}::uuid ORDER BY n.created_at`;
    const [pp] = await tx.$queryRaw<{ total: number; sent: number; failed: number; pending: number }[]>`
      SELECT count(*)::int AS total, count(*) FILTER (WHERE notice_status = 'SENT')::int AS sent, count(*) FILTER (WHERE notice_status = 'FAILED')::int AS failed,
             count(*) FILTER (WHERE notice_status NOT IN ('SENT', 'FAILED'))::int AS pending FROM breach_affected_people WHERE organization_id = ${orgId}::uuid AND incident_id = ${id}::uuid`;
    const evidence = await tx.$queryRaw<{ file_name: string; size_bytes: number; sha256: string; description: string | null; created_at: Date }[]>`
      SELECT file_name, size_bytes, sha256, description, created_at FROM breach_evidence WHERE organization_id = ${orgId}::uuid AND incident_id = ${id}::uuid ORDER BY created_at`;
    const events = await tx.$queryRaw<{ action: string; created_at: Date; by: string | null }[]>`
      SELECT e.action, e.created_at, u.display_name AS by FROM breach_events e LEFT JOIN users u ON u.id = e.actor_user_id
      WHERE e.organization_id = ${orgId}::uuid AND e.incident_id = ${id}::uuid ORDER BY e.created_at`;
    const acts = await tx.$queryRaw<{ title: string; kind: string; status: string; due_at: Date | null; owner: string | null }[]>`
      SELECT a.title, a.kind, a.status, a.due_at, u.display_name AS owner FROM breach_actions a LEFT JOIN users u ON u.id = a.owner_user_id
      WHERE a.organization_id = ${orgId}::uuid AND a.incident_id = ${id}::uuid ORDER BY a.created_at`;
    const vend = await tx.$queryRaw<{ name: string; role: string; note: string }[]>`
      SELECT v.name, bv.role, bv.note FROM breach_vendors bv JOIN vendors v ON v.id = bv.vendor_id
      WHERE bv.organization_id = ${orgId}::uuid AND bv.incident_id = ${id}::uuid ORDER BY v.name`;
    const label = (k: string) => DEADLINE_LABEL[k as DeadlineKind] ?? k;
    const deadlines = dl.map((x) => {
      const due = x.extended_to ?? x.due_at;
      return { kind: label(x.kind), dueAt: iso(due), originalDueAt: iso(x.due_at), extendedBecause: x.extension_reason, metAt: iso(x.met_at), waived: x.waived,
        outcome: x.waived ? "not needed" : x.met_at ? (x.met_at <= due ? "on time" : "late") : due < now ? "overdue" : "open" };
    });
    const hours = (a: Date | null, c: Date) => (a ? Math.round(((a.getTime() - c.getTime()) / 3_600_000) * 10) / 10 : null);
    return {
      generatedAt: now.toISOString(), organization: org?.name ?? "",
      breach: { reference: b.reference, title: b.title, description: b.description, stage: b.stage, severity: b.severity, owner: b.owner, beganAt: iso(b.began_at), awareAt: iso(b.aware_at), containedAt: iso(b.contained_at), closedAt: iso(b.closed_at),
        hoursToContain: hours(b.contained_at, b.aware_at), systems: b.systems, dataCategories: b.data_categories, sensitive: b.sensitive_data, children: b.children_data, peopleEstimate: b.people_estimate },
      decision: { reportable: b.reportable, reasons: b.assessment_reasons },
      deadlines, notices: notices.map((n) => ({ kind: label(n.kind), status: n.status.toLowerCase(), subject: n.subject, approvedBy: n.approved_by, approvedAt: iso(n.approved_at), sentAt: iso(n.sent_at), reference: n.reference })),
      people: { recorded: pp?.total ?? 0, told: pp?.sent ?? 0, failed: pp?.failed ?? 0, waiting: pp?.pending ?? 0 },
      evidence: evidence.map((e) => ({ file: e.file_name, bytes: e.size_bytes, sha256: e.sha256, note: e.description, at: iso(e.created_at) })),
      after: { rootCause: b.root_cause, mitigation: b.mitigation, lessons: b.lessons_learned },
      timeline: events.map((e) => ({ at: iso(e.created_at), what: e.action.replace(/[._]/g, " ").toLowerCase(), by: e.by })),
      response: {
        actions: acts.map((x) => ({ title: x.title, kind: x.kind, owner: x.owner, dueAt: iso(x.due_at), status: x.status, overdue: x.status === "OPEN" && x.due_at !== null && x.due_at < now })),
        vendors: vend.map((x) => ({ name: x.name, role: x.role, note: x.note })),
      },
      gaps: [
        ...(acts.filter((x) => x.status === "OPEN").length ? [`${acts.filter((x) => x.status === "OPEN").length} response ${acts.filter((x) => x.status === "OPEN").length === 1 ? "action is" : "actions are"} still open.`] : []),
        ...(b.stage === "CLOSED" && !b.root_cause.trim() ? ["No root cause is recorded."] : []),
        ...(b.stage === "CLOSED" && !b.lessons_learned.trim() ? ["No lessons learned are recorded."] : []),
        ...deadlines.filter((d) => d.outcome === "overdue").map((d) => `${d.kind} is overdue.`),
        ...deadlines.filter((d) => d.outcome === "late").map((d) => `${d.kind} was sent late.`),
        ...((pp?.failed ?? 0) > 0 ? [`${pp!.failed} affected ${pp!.failed === 1 ? "person" : "people"} could not be reached.`] : []),
      ],
    };
  });
}
