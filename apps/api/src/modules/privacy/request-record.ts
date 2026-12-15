import { withTenant, type Db } from "../../database/index.js";
import { NotFoundError } from "../../common/errors.js";
import { verifyAuditChain, type StoredAuditEvent } from "./dsr-workflow/domain/auditChain.js";
import { TYPE_LABEL } from "./reply-templates.js";

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/**
 * One complete record of how a privacy request was handled: who asked, how identity was checked, the deadline and whether it was met,
 * every message, task, approval and file (with its fingerprint), and whether the tamper-evident log still checks out.
 * It is what you hand to a regulator, an auditor or a lawyer to show the request was handled properly.
 */
export class RequestRecordService {
  constructor(private readonly db: Db) {}

  async record(orgId: string, userId: string, requestId: string, now = new Date()) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const [r] = await tx.$queryRaw<{ id: string; type: string; status: string; name: string; email: string; description: string; jurisdiction: string | null; created_at: Date; due_at: Date | null; completed_at: Date | null; resolution_note: string | null; assignee: string | null; verification_required: boolean }[]>`
        SELECT r.id::text, r.request_type::text AS type, r.status::text, r.subject_name AS name, r.subject_email::text AS email, r.description, r.jurisdiction,
               r.created_at, r.due_at, r.completed_at, r.resolution_note, u.display_name AS assignee, r.identity_verification_required AS verification_required
        FROM privacy_requests r LEFT JOIN users u ON u.id = r.assigned_to WHERE r.organization_id = ${orgId}::uuid AND r.id = ${requestId}::uuid`;
      if (!r) throw new NotFoundError("Request not found.");
      const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
      const [wf] = await tx.$queryRaw<{ id: string; stage: string; sla_status: string; due_at: Date; original_due_at: Date; completed_at: Date | null; escalation_level: number; paused_total_seconds: number }[]>`
        SELECT id::text, stage::text, sla_status::text, due_at, original_due_at, completed_at, escalation_level, paused_total_seconds FROM dsr_workflows
        WHERE organization_id = ${orgId}::uuid AND request_id = ${requestId}::uuid`;
      const extensions = await tx.$queryRaw<{ extension_days: number; justification: string; status: string; previous_due_at: Date; new_due_at: Date; subject_notified_at: Date | null }[]>`
        SELECT extension_days, justification, status::text, previous_due_at, new_due_at, subject_notified_at FROM dsr_deadline_extensions
        WHERE organization_id = ${orgId}::uuid AND request_id = ${requestId}::uuid ORDER BY created_at`;
      const identity = await tx.$queryRaw<{ method: string; reference: string | null; at: Date; decision: string | null; note: string | null; decided_at: Date | null; reviewer: string | null }[]>`
        SELECT a.method, a.evidence_reference AS reference, a.created_at AS at, d.decision, d.reviewer_note AS note, d.decided_at, u.display_name AS reviewer
        FROM privacy_identity_verification_attempts a LEFT JOIN privacy_identity_verification_decisions d ON d.organization_id = a.organization_id AND d.verification_id = a.id
        LEFT JOIN users u ON u.id = d.reviewer_user_id WHERE a.organization_id = ${orgId}::uuid AND a.request_id = ${requestId}::uuid ORDER BY a.created_at`;
      const tasks = await tx.$queryRaw<{ title: string; type: string; system_name: string | null; status: string; due_at: Date | null; completed_at: Date | null; assignee: string | null }[]>`
        SELECT t.title, t.type::text, t.system_name, t.status::text, t.due_at, t.completed_at, u.display_name AS assignee FROM dsr_tasks t LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.organization_id = ${orgId}::uuid AND t.request_id = ${requestId}::uuid ORDER BY t.created_at`;
      const approvals = await tx.$queryRaw<{ stage: string; status: string; requested_at: Date; decided_at: Date | null; decider: string | null; note: string | null }[]>`
        SELECT a.stage::text, a.status::text, a.requested_at, a.decided_at, u.display_name AS decider, coalesce(a.decision_note, a.rejection_reason) AS note
        FROM dsr_approvals a LEFT JOIN users u ON u.id = a.decided_by_id WHERE a.organization_id = ${orgId}::uuid AND a.request_id = ${requestId}::uuid ORDER BY a.requested_at`;
      const [ful] = await tx.$queryRaw<{ status: string; completion_notes: string | null; verified_at: Date | null; verifier: string | null; exception_legal_basis: string | null; deletion_confirmed_at: Date | null; completed_at: Date | null }[]>`
        SELECT f.status::text, f.completion_notes, f.verified_at, u.display_name AS verifier, f.exception_legal_basis, f.deletion_confirmed_at, f.completed_at
        FROM dsr_fulfillments f LEFT JOIN users u ON u.id = f.verified_by_id WHERE f.organization_id = ${orgId}::uuid AND f.request_id = ${requestId}::uuid`;
      const evidence = await tx.$queryRaw<{ file_name: string; category: string; size_bytes: number; sha256: string; created_at: Date; deleted_at: Date | null; is_subject_deliverable: boolean }[]>`
        SELECT file_name, category::text, size_bytes, sha256, created_at, deleted_at, is_subject_deliverable FROM dsr_evidence
        WHERE organization_id = ${orgId}::uuid AND request_id = ${requestId}::uuid ORDER BY created_at`;
      const messages = await tx.$queryRaw<{ direction: string; kind: string; visibility: string; delivery_status: string; created_at: Date; body: string }[]>`
        SELECT direction::text, kind::text, visibility::text, delivery_status::text, created_at, body FROM dsr_messages
        WHERE organization_id = ${orgId}::uuid AND request_id = ${requestId}::uuid ORDER BY created_at`;
      const audit = await tx.$queryRaw<{ id: string; actor_id: string | null; actor_type: string; action: string; entity_type: string; entity_id: string | null; metadata: unknown; prev_hash: string | null; hash: string; request_id: string | null; created_at: Date }[]>`
        SELECT id::text, actor_id::text, actor_type::text, action, entity_type, entity_id, metadata, prev_hash, hash, request_id::text, created_at
        FROM dsr_audit_events WHERE organization_id = ${orgId}::uuid ORDER BY created_at, id LIMIT 50000`;
      const chain = verifyAuditChain(audit.map((e): StoredAuditEvent => ({ id: e.id, prevHash: e.prev_hash, hash: e.hash, organizationId: orgId, requestId: e.request_id, actorId: e.actor_id, actorType: e.actor_type, action: e.action, entityType: e.entity_type, entityId: e.entity_id, metadata: e.metadata, createdAt: e.created_at.toISOString() })));
      const mine = audit.filter((e) => e.request_id === requestId);
      const events = await tx.$queryRaw<{ event_type: string; created_at: Date }[]>`
        SELECT event_type, created_at FROM privacy_request_events WHERE organization_id = ${orgId}::uuid AND request_id = ${requestId}::uuid ORDER BY created_at`;

      const received = r.created_at; const due = wf?.due_at ?? r.due_at; const done = wf?.completed_at ?? r.completed_at;
      const onTime = done && due ? new Date(done) <= new Date(due) : null;
      const open = !done && !["COMPLETED", "REJECTED", "CANCELLED"].includes(r.status);
      const timeline = [
        { at: iso(received)!, what: "Request received" },
        ...identity.flatMap((i) => [{ at: iso(i.at)!, what: `Identity check started (${i.method.toLowerCase().replace(/_/g, " ")})` }, ...(i.decided_at ? [{ at: iso(i.decided_at)!, what: `Identity ${i.decision?.toLowerCase()}${i.reviewer ? ` by ${i.reviewer}` : ""}` }] : [])]),
        ...extensions.map((x) => ({ at: iso(x.subject_notified_at ?? x.new_due_at)!, what: `Deadline extended by ${x.extension_days} days (${x.status.toLowerCase()})` })),
        ...messages.filter((m) => m.visibility !== "INTERNAL").map((m) => ({ at: iso(m.created_at)!, what: `${m.direction === "INBOUND" ? "Message from the person" : "Message to the person"} (${m.kind.toLowerCase().replace(/_/g, " ")})` })),
        ...events.filter((e) => !/created|verification[._]submitted|verification[._](verified|rejected)/i.test(e.event_type)).map((e) => ({ at: iso(e.created_at)!, what: e.event_type.toLowerCase().replace(/[._]/g, " ") })),
        ...(done ? [{ at: iso(done)!, what: `Closed: ${r.status.toLowerCase()}` }] : []),
      ].sort((a, b) => a.at.localeCompare(b.at));

      return {
        generatedAt: now.toISOString(), organization: org?.name ?? "",
        request: { id: r.id, reference: r.id.slice(0, 8).toUpperCase(), type: r.type, typeLabel: TYPE_LABEL[r.type] ?? r.type, status: r.status, name: r.name, email: r.email, description: r.description, jurisdiction: r.jurisdiction, receivedAt: iso(received), dueAt: iso(due), completedAt: iso(done), resolutionNote: r.resolution_note, assignee: r.assignee, identityRequired: r.verification_required },
        deadline: { stage: wf?.stage ?? null, status: wf?.sla_status ?? null, originalDueAt: iso(wf?.original_due_at ?? r.due_at), dueAt: iso(due), completedAt: iso(done), onTime, open, daysTaken: done ? Math.round((new Date(done).getTime() - new Date(received).getTime()) / 86_400_000 * 10) / 10 : null, pausedHours: wf ? Math.round(wf.paused_total_seconds / 360) / 10 : 0, escalationLevel: wf?.escalation_level ?? 0, extensions: extensions.map((x) => ({ days: x.extension_days, reason: x.justification, status: x.status, from: iso(x.previous_due_at), to: iso(x.new_due_at), personTold: !!x.subject_notified_at })) },
        identity: identity.map((i) => ({ method: i.method, reference: i.reference, at: iso(i.at), decision: i.decision, note: i.note, decidedAt: iso(i.decided_at), reviewer: i.reviewer })),
        tasks: tasks.map((t) => ({ title: t.title, type: t.type, system: t.system_name, status: t.status, dueAt: iso(t.due_at), completedAt: iso(t.completed_at), assignee: t.assignee })),
        approvals: approvals.map((a) => ({ stage: a.stage, status: a.status, requestedAt: iso(a.requested_at), decidedAt: iso(a.decided_at), decidedBy: a.decider, note: a.note })),
        fulfillment: ful ? { status: ful.status, notes: ful.completion_notes, verifiedAt: iso(ful.verified_at), verifiedBy: ful.verifier, exceptionBasis: ful.exception_legal_basis, deletionConfirmedAt: iso(ful.deletion_confirmed_at), completedAt: iso(ful.completed_at) } : null,
        evidence: evidence.map((e) => ({ file: e.file_name, category: e.category, sizeBytes: e.size_bytes, sha256: e.sha256, at: iso(e.created_at), removed: !!e.deleted_at, forPerson: e.is_subject_deliverable })),
        messages: messages.map((m) => ({ direction: m.direction, kind: m.kind, internal: m.visibility === "INTERNAL", delivery: m.delivery_status, at: iso(m.created_at), body: m.body })),
        audit: { entriesForRequest: mine.length, organizationEntriesChecked: audit.length, chainValid: chain.valid },
        timeline,
      };
    });
  }
}
