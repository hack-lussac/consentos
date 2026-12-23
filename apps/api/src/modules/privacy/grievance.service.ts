import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import { bandOf, byUrgency, detailProblem, summarise, type DetailInput, type Outcome } from "./grievance.js";

export interface Actor { userId: string; requestId?: string; ip?: string | null }
interface Raw {
  id: string; status: string; name: string; email: string; description: string; created_at: Date; due_at: Date | null; completed_at: Date | null; assignee: string | null;
  category: string | null; acknowledged_at: Date | null; acknowledged_by: string | null; outcome: Outcome | null; outcome_note: string | null; board_at: string | null; board_ref: string | null;
}

/** The queue of grievances (privacy requests of type GRIEVANCE) with deadlines, acknowledgement, outcome and Board referral. */
export class GrievanceService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  private async record(tx: TenantTx, orgId: string, a: Actor, id: string, action: string, data: Record<string, unknown>) {
    await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: "user", action: `privacy.grievance.${action}`, resourceType: "privacy_request", resourceId: id, requestId: a.requestId, sourceIp: null, metadata: data });
  }

  async list(orgId: string, a: Actor, now = new Date()) {
    return this.tx(orgId, a, async (tx) => {
      const raw = await tx.$queryRaw<Raw[]>`
        SELECT r.id::text, r.status::text, r.subject_name AS name, r.subject_email::text AS email, r.description, r.created_at, r.due_at, r.completed_at, u.display_name AS assignee,
               g.category, g.acknowledged_at, ab.display_name AS acknowledged_by, g.outcome, g.outcome_note, to_char(g.board_escalated_at, 'YYYY-MM-DD') AS board_at, g.board_reference AS board_ref
        FROM privacy_requests r
        LEFT JOIN grievance_details g ON g.organization_id = r.organization_id AND g.request_id = r.id
        LEFT JOIN users u ON u.id = r.assigned_to LEFT JOIN users ab ON ab.id = g.acknowledged_by
        WHERE r.organization_id = ${orgId}::uuid AND r.request_type = 'GRIEVANCE'
        ORDER BY r.created_at DESC LIMIT 500`;
      const rows = raw.map((r) => {
        const b = bandOf({ status: r.status, dueAt: r.due_at, now });
        return { id: r.id, status: r.status, name: r.name, email: r.email, description: r.description.slice(0, 600), createdAt: r.created_at, dueAt: r.due_at, completedAt: r.completed_at, assignee: r.assignee,
          category: r.category ?? "", acknowledgedAt: r.acknowledged_at, acknowledgedBy: r.acknowledged_by, outcome: (r.outcome ?? "NONE") as Outcome, outcomeNote: r.outcome_note ?? "",
          boardEscalatedAt: r.board_at, boardReference: r.board_ref ?? "", band: b.band, daysLeft: b.daysLeft };
      }).sort(byUrgency);
      return { summary: summarise(rows), data: rows };
    });
  }

  private async grievance(tx: TenantTx, orgId: string, requestId: string) {
    const [r] = await tx.$queryRaw<{ status: string }[]>`SELECT status::text FROM privacy_requests WHERE organization_id = ${orgId}::uuid AND id = ${requestId}::uuid AND request_type = 'GRIEVANCE'`;
    if (!r) throw new NotFoundError("Grievance");
    return r;
  }

  /** Records that the person has been told their grievance was received. Keeps the first time. */
  async acknowledge(orgId: string, a: Actor, requestId: string) {
    return this.tx(orgId, a, async (tx) => {
      const g = await this.grievance(tx, orgId, requestId);
      if (["COMPLETED", "REJECTED", "CANCELLED"].includes(g.status)) throw new BadRequestError("This grievance is already closed.");
      await tx.$executeRaw`INSERT INTO grievance_details (organization_id, request_id, acknowledged_at, acknowledged_by, updated_by) VALUES (${orgId}::uuid, ${requestId}::uuid, now(), ${a.userId}::uuid, ${a.userId}::uuid)
        ON CONFLICT (organization_id, request_id) DO UPDATE SET acknowledged_at = coalesce(grievance_details.acknowledged_at, now()), acknowledged_by = coalesce(grievance_details.acknowledged_by, ${a.userId}::uuid), updated_by = ${a.userId}::uuid, updated_at = now()`;
      await this.record(tx, orgId, a, requestId, "acknowledge", {});
      return { ok: true };
    });
  }

  async save(orgId: string, a: Actor, requestId: string, i: DetailInput, now = new Date()) {
    return this.tx(orgId, a, async (tx) => {
      const g = await this.grievance(tx, orgId, requestId);
      const problem = detailProblem(i, g.status, now);
      if (problem) throw new BadRequestError(problem);
      await tx.$executeRaw`INSERT INTO grievance_details (organization_id, request_id, category, outcome, outcome_note, board_escalated_at, board_reference, updated_by)
        VALUES (${orgId}::uuid, ${requestId}::uuid, ${i.category}, ${i.outcome}, ${i.outcomeNote.trim()}, ${i.boardEscalatedAt}::date, ${i.boardReference.trim()}, ${a.userId}::uuid)
        ON CONFLICT (organization_id, request_id) DO UPDATE SET category = EXCLUDED.category, outcome = EXCLUDED.outcome, outcome_note = EXCLUDED.outcome_note,
          board_escalated_at = EXCLUDED.board_escalated_at, board_reference = EXCLUDED.board_reference, updated_by = ${a.userId}::uuid, updated_at = now()`;
      await this.record(tx, orgId, a, requestId, "update", { category: i.category, outcome: i.outcome, escalated: !!i.boardEscalatedAt });
      return { ok: true };
    });
  }
}
