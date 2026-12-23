import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { Actor } from "./auditpack.service.js";
import { moveProblem, summarise, type FindingStatus } from "./audit-programme.js";

export interface PlanInput { title: string; scope: string; auditor: string; plannedFor: string | null; status: "PLANNED" | "IN_PROGRESS" | "DONE" | "CANCELLED"; summary: string }
export interface FindingInput {
  planId: string | null; title: string; detail: string; area: string; severity: "LOW" | "MEDIUM" | "HIGH"; owner: string | null; dueAt: string | null;
  status: FindingStatus; correctiveAction: string; verificationNote: string; waiverNote?: string;
}

const dateOrNull = (s: string | null) => (s ? new Date(s) : null);

/** Audit plans, the findings they raise, and the corrective action that closes each finding. */
export class AuditProgrammeService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  private async record(tx: TenantTx, orgId: string, a: Actor, entity: string, id: string, action: string, data: Record<string, unknown>) {
    await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: "user", action: `auditpack.${entity}.${action}`, resourceType: entity, resourceId: id, requestId: a.requestId ?? null, sourceIp: null, metadata: data });
  }
  private async member(tx: TenantTx, orgId: string, userId: string | null) {
    if (!userId) return;
    const [m] = await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM memberships WHERE organization_id = ${orgId}::uuid AND user_id = ${userId}::uuid AND status = 'active'`;
    if (!m) throw new BadRequestError("The owner must be a member of this organization.");
  }

  async listPlans(orgId: string, a: Actor) {
    return this.tx(orgId, a, (tx) => tx.$queryRaw<unknown[]>`
      SELECT p.id::text, p.title, p.scope, p.auditor, to_char(p.planned_for, 'YYYY-MM-DD') AS "plannedFor", p.status, p.summary, p.completed_at AS "completedAt", p.updated_at AS "updatedAt",
             count(f.id)::int AS "findings", count(f.id) FILTER (WHERE f.status IN ('OPEN','IN_PROGRESS'))::int AS "openFindings"
      FROM audit_plans p LEFT JOIN audit_findings f ON f.organization_id = p.organization_id AND f.plan_id = p.id
      WHERE p.organization_id = ${orgId}::uuid GROUP BY p.id ORDER BY coalesce(p.planned_for, p.created_at::date) DESC, p.created_at DESC LIMIT 200`);
  }

  async savePlan(orgId: string, a: Actor, id: string | null, i: PlanInput) {
    return this.tx(orgId, a, async (tx) => {
      const done = i.status === "DONE" ? new Date() : null;
      let rows: { id: string }[];
      if (id) {
        rows = await tx.$queryRaw<{ id: string }[]>`UPDATE audit_plans SET title = ${i.title}, scope = ${i.scope}, auditor = ${i.auditor}, planned_for = ${i.plannedFor}::date,
          status = ${i.status}, summary = ${i.summary}, completed_at = CASE WHEN ${i.status} = 'DONE' THEN coalesce(completed_at, ${done}) ELSE NULL END, updated_at = now()
          WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid RETURNING id::text`;
        if (!rows[0]) throw new NotFoundError("Audit plan");
      } else {
        rows = await tx.$queryRaw<{ id: string }[]>`INSERT INTO audit_plans (organization_id, title, scope, auditor, planned_for, status, summary, completed_at, created_by)
          VALUES (${orgId}::uuid, ${i.title}, ${i.scope}, ${i.auditor}, ${i.plannedFor}::date, ${i.status}, ${i.summary}, ${done}, ${a.userId}::uuid) RETURNING id::text`;
      }
      await this.record(tx, orgId, a, "plan", rows[0]!.id, id ? "update" : "create", { title: i.title, status: i.status });
      return { id: rows[0]!.id };
    });
  }

  async listFindings(orgId: string, a: Actor, planId?: string) {
    return this.tx(orgId, a, async (tx) => {
      const rows = await tx.$queryRaw<(Record<string, unknown> & { status: FindingStatus; dueAt: Date | null; fixedAt: Date | null; severity: "LOW" | "MEDIUM" | "HIGH" })[]>`
        SELECT f.id::text, f.plan_id::text AS "planId", p.title AS "planTitle", f.title, f.detail, f.area, f.severity, f.owner_user_id::text AS owner, u.display_name AS "ownerName",
               f.due_at AS "dueAt", f.status, f.corrective_action AS "correctiveAction", f.fixed_at AS "fixedAt", fb.display_name AS "fixedByName",
               f.verified_at AS "verifiedAt", vb.display_name AS "verifiedByName", f.verification_note AS "verificationNote", (f.fixed_by IS NOT NULL AND f.fixed_by = f.verified_by) AS "selfVerified"
        FROM audit_findings f LEFT JOIN audit_plans p ON p.organization_id = f.organization_id AND p.id = f.plan_id
          LEFT JOIN users u ON u.id = f.owner_user_id LEFT JOIN users fb ON fb.id = f.fixed_by LEFT JOIN users vb ON vb.id = f.verified_by
        WHERE f.organization_id = ${orgId}::uuid AND (${planId ?? null}::uuid IS NULL OR f.plan_id = ${planId ?? null}::uuid)
        ORDER BY (f.status IN ('VERIFIED','WAIVED')), CASE f.severity WHEN 'HIGH' THEN 0 WHEN 'MEDIUM' THEN 1 ELSE 2 END, f.due_at NULLS LAST, f.created_at DESC LIMIT 500`;
      const now = new Date();
      return { summary: summarise(rows, now), data: rows };
    });
  }

  async saveFinding(orgId: string, a: Actor, id: string | null, i: FindingInput) {
    return this.tx(orgId, a, async (tx) => {
      await this.member(tx, orgId, i.owner);
      if (i.planId) {
        const [p] = await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM audit_plans WHERE organization_id = ${orgId}::uuid AND id = ${i.planId}::uuid`;
        if (!p) throw new BadRequestError("That audit plan does not exist.");
      }
      let prev: { status: FindingStatus; fixedBy: string | null; fixedAt: Date | null; verifiedBy: string | null; verifiedAt: Date | null } | undefined;
      if (id) {
        [prev] = await tx.$queryRaw<NonNullable<typeof prev>[]>`SELECT status, fixed_by::text AS "fixedBy", fixed_at AS "fixedAt", verified_by::text AS "verifiedBy", verified_at AS "verifiedAt"
          FROM audit_findings WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
        if (!prev) throw new NotFoundError("Audit finding");
      }
      const from = prev?.status ?? "OPEN";
      const problem = moveProblem(from, i.status, { correctiveAction: i.correctiveAction, verificationNote: i.verificationNote, waiverNote: i.waiverNote ?? i.verificationNote });
      if (problem) throw new BadRequestError(problem);
      const now = new Date();
      const fixedBy = i.status === "FIXED" || i.status === "VERIFIED" ? (from === "FIXED" || from === "VERIFIED" ? prev?.fixedBy ?? null : a.userId) : null;
      const fixedAt = i.status === "FIXED" || i.status === "VERIFIED" ? (from === "FIXED" || from === "VERIFIED" ? prev?.fixedAt ?? now : now) : null;
      const verifiedBy = i.status === "VERIFIED" ? (from === "VERIFIED" ? prev?.verifiedBy ?? null : a.userId) : null;
      const verifiedAt = i.status === "VERIFIED" ? (from === "VERIFIED" ? prev?.verifiedAt ?? now : now) : null;
      const note = i.status === "VERIFIED" || i.status === "WAIVED" ? i.verificationNote : "";
      let rows: { id: string }[];
      if (id) {
        rows = await tx.$queryRaw<{ id: string }[]>`UPDATE audit_findings SET plan_id = ${i.planId}::uuid, title = ${i.title}, detail = ${i.detail}, area = ${i.area}, severity = ${i.severity},
          owner_user_id = ${i.owner}::uuid, due_at = ${dateOrNull(i.dueAt)}, status = ${i.status}, corrective_action = ${i.correctiveAction}, fixed_by = ${fixedBy}::uuid, fixed_at = ${fixedAt},
          verified_by = ${verifiedBy}::uuid, verified_at = ${verifiedAt}, verification_note = ${note}, updated_at = now()
          WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid RETURNING id::text`;
      } else {
        rows = await tx.$queryRaw<{ id: string }[]>`INSERT INTO audit_findings (organization_id, plan_id, title, detail, area, severity, owner_user_id, due_at, status, corrective_action, fixed_by, fixed_at, verified_by, verified_at, verification_note, created_by)
          VALUES (${orgId}::uuid, ${i.planId}::uuid, ${i.title}, ${i.detail}, ${i.area}, ${i.severity}, ${i.owner}::uuid, ${dateOrNull(i.dueAt)}, ${i.status}, ${i.correctiveAction}, ${fixedBy}::uuid, ${fixedAt},
                  ${verifiedBy}::uuid, ${verifiedAt}, ${note}, ${a.userId}::uuid) RETURNING id::text`;
      }
      await this.record(tx, orgId, a, "finding", rows[0]!.id, id ? (from !== i.status ? `moved_to_${i.status.toLowerCase()}` : "update") : "create", { title: i.title, severity: i.severity, from, to: i.status });
      return { id: rows[0]!.id };
    });
  }
}
