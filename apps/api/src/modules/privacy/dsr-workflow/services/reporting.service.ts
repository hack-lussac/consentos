import { DsrPermissions } from '../domain/permissions.js';
import { approvalStagePermissions } from '../domain/approvalRoles.js';
import { evaluateSla } from '../domain/sla.js';
import { Actor, DSR_REQUEST_TYPES } from '../domain/types.js';
import { recordAudit } from '../infra/audit.js';
import { withTenant } from '../infra/tenant.js';
import { requirePermission } from './context.js';

const DAY_MS = 86_400_000;

export interface RegisterQuery { limit?: number; offset?: number; type?: string; q?: string }

/**
 * DSR register: privacy requests of supported types joined with their workflow state.
 * Requires only dsr:read (separate from Privacy Operations' privacy_ops:read).
 */
export function listRegister(actor: Actor, query: RegisterQuery) {
  requirePermission(actor, DsrPermissions.READ);
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const offset = Math.max(query.offset ?? 0, 0);
  const type = query.type && (DSR_REQUEST_TYPES as readonly string[]).includes(query.type) ? query.type : null;
  const q = query.q?.trim() ? `%${query.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const rows = await tx.$queryRaw<Array<Record<string, unknown>>>`
      SELECT pr.id, pr.request_type::text AS type, pr.status::text AS status,
             pr.subject_name AS "subjectName", pr.subject_email::text AS "subjectEmail",
             pr.jurisdiction, pr.due_at AS "dueAt", pr.assigned_to AS "assignedTo", pr.created_at AS "createdAt",
             pr.identity_verification_required AS "identityVerificationRequired",
             w.stage::text AS "workflowStage", w.sla_status::text AS "slaStatus", w.due_at AS "workflowDueAt",
             w.escalation_level AS "escalationLevel",
             (SELECT d.decision FROM privacy_identity_verification_attempts a
                LEFT JOIN privacy_identity_verification_decisions d
                  ON d.organization_id = a.organization_id AND d.verification_id = a.id
               WHERE a.organization_id = pr.organization_id AND a.request_id = pr.id
                 AND (a.expires_at IS NULL OR a.expires_at > now())
               ORDER BY a.created_at DESC, a.id DESC LIMIT 1) AS "identityDecision",
             count(*) OVER() AS "totalCount"
      FROM privacy_requests pr
      LEFT JOIN dsr_workflows w ON w.organization_id = pr.organization_id AND w.request_id = pr.id
      WHERE pr.organization_id = ${actor.organizationId}::uuid
        AND pr.request_type::text IN ('ACCESS','DATA_PORTABILITY','RECTIFICATION','ERASURE','RESTRICTION','OBJECTION','GRIEVANCE')
        AND (${type}::text IS NULL OR pr.request_type::text = ${type}::text)
        AND (${q}::text IS NULL OR pr.subject_name ILIKE ${q}::text OR pr.subject_email::text ILIKE ${q}::text OR pr.id::text ILIKE ${q}::text)
      ORDER BY pr.created_at DESC, pr.id DESC
      LIMIT ${limit} OFFSET ${offset}`;
    const total = rows.length ? Number(rows[0]!.totalCount) : 0;
    return { data: rows.map(({ totalCount: _t, ...r }) => r), total, limit, offset };
  });
}

/** Active members as assignment/approver candidates, with the DSR capabilities their role grants. */
export function listAssignableMembers(actor: Actor) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const members = await tx.membership.findMany({
      where: { organizationId: actor.organizationId, status: 'active' },
      select: {
        userId: true,
        user: { select: { displayName: true, email: true } },
        role: { select: { name: true, permissions: { select: { permissionKey: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return members
      .map((m) => {
        const perms = new Set(m.role.permissions.map((p) => p.permissionKey));
        return {
          userId: m.userId,
          displayName: m.user.displayName,
          email: m.user.email,
          roleName: m.role.name,
          canRead: perms.has(DsrPermissions.READ),
          canManage: perms.has(DsrPermissions.MANAGE),
          canReview: perms.has(DsrPermissions.REVIEW),
          approvalStages: approvalStagePermissions(perms),
        };
      })
      .filter((m) => m.canRead);
  });
}

export interface ReportQuery { from?: Date; to?: Date }

function range(q: ReportQuery) {
  const to = q.to ?? new Date();
  const from = q.from ?? new Date(to.getTime() - 90 * DAY_MS);
  return { from, to };
}

/** Operational and compliance metrics for workflows started in the window. No personal data. */
export function getSummaryReport(actor: Actor, query: ReportQuery) {
  requirePermission(actor, DsrPermissions.READ);
  const { from, to } = range(query);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const org = { organizationId: actor.organizationId };
    const wfs = await tx.dsrWorkflow.findMany({
      where: { ...org, createdAt: { gte: from, lte: to } },
      include: { slaPolicy: { select: { atRiskThresholdPct: true } }, request: { select: { requestType: true } } },
    });
    const now = new Date();
    const byType: Record<string, { total: number; open: number; met: number; breached: number }> = {};
    const byStage: Record<string, number> = {};
    const bySla: Record<string, number> = {};
    let completed = 0; let met = 0; let totalDays = 0;
    for (const wf of wfs) {
      const type = wf.request.requestType;
      const t = (byType[type] ??= { total: 0, open: 0, met: 0, breached: 0 });
      t.total++;
      byStage[wf.stage] = (byStage[wf.stage] ?? 0) + 1;
      const ev = evaluateSla(wf, wf.slaPolicy.atRiskThresholdPct, now);
      bySla[ev.status] = (bySla[ev.status] ?? 0) + 1;
      if (wf.completedAt) {
        completed++;
        totalDays += (wf.completedAt.getTime() - wf.slaStartedAt.getTime()) / DAY_MS;
        if (ev.status === 'MET') { met++; t.met++; } else t.breached++;
      } else t.open++;
    }
    const ids = wfs.map((w) => w.requestId);
    const [extensions, escalations, approvals] = await Promise.all([
      tx.dsrDeadlineExtension.groupBy({ by: ['status'], where: { ...org, requestId: { in: ids } }, _count: { _all: true } }),
      tx.dsrEscalation.groupBy({ by: ['level'], where: { ...org, requestId: { in: ids } }, _count: { _all: true } }),
      tx.dsrApproval.groupBy({ by: ['stage', 'status'], where: { ...org, requestId: { in: ids } }, _count: { _all: true } }),
    ]);
    return {
      window: { from, to },
      totals: {
        workflows: wfs.length,
        open: wfs.length - completed,
        completed,
        slaComplianceRate: completed ? Math.round((met / completed) * 1000) / 10 : null,
        averageDaysToRespond: completed ? Math.round((totalDays / completed) * 10) / 10 : null,
      },
      byType, byStage, bySlaStatus: bySla,
      extensions: Object.fromEntries(extensions.map((e) => [e.status, e._count._all])),
      escalations: Object.fromEntries(escalations.map((e) => [`level_${e.level}`, e._count._all])),
      approvals: approvals.map((a) => ({ stage: a.stage, status: a.status, count: a._count._all })),
    };
  });
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/**
 * CSV of workflow metadata for the window. Deliberately excludes subject names and emails, so it can
 * be shared for compliance reporting. The export itself is recorded in the DSR audit chain.
 */
export function exportWorkflowCsv(actor: Actor, query: ReportQuery) {
  requirePermission(actor, DsrPermissions.READ);
  const { from, to } = range(query);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    const wfs = await tx.dsrWorkflow.findMany({
      where: { organizationId: actor.organizationId, createdAt: { gte: from, lte: to } },
      include: { slaPolicy: { select: { name: true, atRiskThresholdPct: true } }, request: { select: { requestType: true, jurisdiction: true } } },
      orderBy: { createdAt: 'asc' },
      take: 10_000,
    });
    const extCounts = await tx.dsrDeadlineExtension.groupBy({
      by: ['requestId'], where: { organizationId: actor.organizationId, status: 'APPROVED', requestId: { in: wfs.map((w) => w.requestId) } }, _count: { _all: true },
    });
    const ext = new Map(extCounts.map((e) => [e.requestId, e._count._all]));
    const now = new Date();
    const header = ['request_id', 'request_type', 'jurisdiction', 'stage', 'sla_status', 'sla_policy', 'received_at', 'original_due_at', 'due_at', 'completed_at', 'paused_seconds', 'approved_extensions', 'escalation_level', 'closed_reason_recorded'];
    const lines = [header.join(',')];
    for (const w of wfs) {
      const ev = evaluateSla(w, w.slaPolicy.atRiskThresholdPct, now);
      lines.push([
        w.requestId, w.request.requestType, w.request.jurisdiction, w.stage, ev.status, w.slaPolicy.name,
        w.slaStartedAt, w.originalDueAt, w.dueAt, w.completedAt, w.pausedTotalSeconds, ext.get(w.requestId) ?? 0,
        w.escalationLevel, w.closedReason ? 'yes' : 'no',
      ].map(csvCell).join(','));
    }
    await recordAudit(tx, {
      organizationId: actor.organizationId, actorId: actor.id, action: 'dsr.report.exported',
      entityType: 'DsrReport', metadata: { rows: wfs.length, from: from.toISOString(), to: to.toISOString() },
    });
    return { fileName: `dsr-workflows-${from.toISOString().slice(0, 10)}-to-${to.toISOString().slice(0, 10)}.csv`, csv: lines.join('\r\n') + '\r\n' };
  });
}
