import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";
import { summarise, type FindingStatus } from "./audit-programme.js";
import type { Actor, AuditPackService, Period } from "./auditpack.service.js";
import type { BoardData, FindingsBoard, RiskBoard } from "./board-pack.js";

/** Collects what the board pack needs: the audit report numbers, the risk register and the audit findings. */
export class BoardPackService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly pack: AuditPackService) {}
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  /** A part that fails leaves a gap in the pack and never stops the whole download. */
  private async section<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>): Promise<T | null> {
    try { return await this.tx(orgId, a, fn); } catch { return null; }
  }

  async data(ctx: OrgContext, a: Actor, period: Period, now = new Date(), recordDownload = true): Promise<BoardData> {
    const orgId = ctx.orgId;
    const pack = await this.pack.build(ctx, a, period, now);
    const risks = await this.section<RiskBoard>(orgId, a, async (tx) => {
      const [c] = await tx.$queryRaw<{ open: number; high: number; medium: number; low: number; accepted: number; overdue: number }[]>`
        SELECT count(*) FILTER (WHERE status IN ('OPEN','IN_TREATMENT'))::int AS open,
               count(*) FILTER (WHERE status IN ('OPEN','IN_TREATMENT') AND risk_score >= 15)::int AS high,
               count(*) FILTER (WHERE status IN ('OPEN','IN_TREATMENT') AND risk_score BETWEEN 8 AND 14)::int AS medium,
               count(*) FILTER (WHERE status IN ('OPEN','IN_TREATMENT') AND risk_score < 8)::int AS low,
               count(*) FILTER (WHERE status = 'ACCEPTED')::int AS accepted,
               count(*) FILTER (WHERE status <> 'CLOSED' AND review_at IS NOT NULL AND review_at < ${now})::int AS overdue
        FROM privacy_risks WHERE organization_id = ${orgId}::uuid`;
      const top = await tx.$queryRaw<{ title: string; score: number; status: string; owner: string | null; due: Date | null }[]>`
        SELECT r.title, r.risk_score::int AS score, r.status, u.display_name AS owner, r.due_at AS due
        FROM privacy_risks r LEFT JOIN users u ON u.id = r.owner_user_id
        WHERE r.organization_id = ${orgId}::uuid AND r.status IN ('OPEN','IN_TREATMENT') ORDER BY r.risk_score DESC, r.title LIMIT 5`;
      return { open: c!.open, high: c!.high, medium: c!.medium, low: c!.low, accepted: c!.accepted, reviewsOverdue: c!.overdue,
        top: top.map((x) => ({ title: x.title, score: x.score, status: x.status, owner: x.owner, dueAt: x.due ? x.due.toISOString() : null })) };
    });
    const findings = await this.section<FindingsBoard>(orgId, a, async (tx) => {
      const rows = await tx.$queryRaw<{ title: string; status: FindingStatus; severity: "LOW" | "MEDIUM" | "HIGH"; dueAt: Date | null; fixedAt: Date | null; owner: string | null }[]>`
        SELECT f.title, f.status, f.severity, f.due_at AS "dueAt", f.fixed_at AS "fixedAt", u.display_name AS owner
        FROM audit_findings f LEFT JOIN users u ON u.id = f.owner_user_id WHERE f.organization_id = ${orgId}::uuid LIMIT 2000`;
      const [pl] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_plans WHERE organization_id = ${orgId}::uuid AND status <> 'CANCELLED'`;
      const s = summarise(rows, now);
      const sev = { HIGH: 0, MEDIUM: 1, LOW: 2 };
      const late = rows.filter((r) => (r.status === "OPEN" || r.status === "IN_PROGRESS") && r.dueAt && r.dueAt < now)
        .sort((x, y) => sev[x.severity] - sev[y.severity] || x.dueAt!.getTime() - y.dueAt!.getTime()).slice(0, 5)
        .map((r) => ({ title: r.title, severity: r.severity, owner: r.owner, dueAt: r.dueAt!.toISOString() }));
      return { total: s.total, stillToFix: s.open + s.inProgress, overdue: s.overdue, fixedNotChecked: s.fixed, verified: s.verified, highOpen: s.highOpen, plans: pl?.n ?? 0, late };
    });
    if (recordDownload) await this.tx(orgId, a, (tx) => this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: "user", action: "auditpack.board_pack.download", resourceType: "audit_pack", resourceId: orgId,
      requestId: a.requestId ?? null, sourceIp: null, metadata: { period } }));
    return { pack, risks, findings };
  }
}
