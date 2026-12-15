import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";

export interface Actor { userId: string | null; requestId?: string | null; ip?: string | null }
const PERIODS = { "3m": 3, "6m": 6, "12m": 12 } as const;
export type Period = keyof typeof PERIODS;

/** The reporting window: the last 3, 6 or 12 months up to now. */
export function periodOf(p: Period, now = new Date()) {
  const from = new Date(now); from.setUTCMonth(from.getUTCMonth() - PERIODS[p]);
  return { key: p, from, to: now, months: PERIODS[p] };
}

export interface Pack {
  organization: string; generatedAt: string; generatedBy: string | null; period: { key: string; from: string; to: string; months: number };
  readiness: { score: number; passing: number; warnings: number; failing: number; asOf: string; trend: { day: string; score: number }[] } | null;
  consent: { websites: number; granted: number; denied: number; withdrawn: number; people: number } | null;
  requests: { total: number; completed: number; open: number; overdue: number; avgDays: number | null; onTimePercent: number | null; byType: { type: string; n: number }[] } | null;
  breaches: { total: number; reportable: number; open: number; closed: number; withoutReview: number } | null;
  dataList: { activities: number; reviewOverdue: number; withoutRetention: number; dpias: number; dpiasApproved: number; dpiasOpen: number } | null;
  guardians: { requests: number; verified: number; pending: number } | null;
  vendors: { total: number; noAgreement: number; expiring: number; notReviewed: number; overseas: number } | null;
  discovery: { sources: number; openFindings: number; serious: number; tasksOpen: number; tasksOverdue: number; tasksDone: number; lastScanAt: string | null } | null;
  training: { items: number; assigned: number; done: number; overdue: number; percent: number | null } | null;
  auditTrail: { entries: number; firstAt: string | null; lastAt: string | null; intact: boolean | null; checked: number | null; brokenAtSeq: string | null };
  gaps: { area: string; text: string; level: "HIGH" | "MEDIUM" }[];
}

/** The things an auditor would raise first, worked out from the numbers. Most serious first. */
export function gapsOf(p: Omit<Pack, "gaps">): Pack["gaps"] {
  const g: Pack["gaps"] = [];
  const add = (area: string, level: "HIGH" | "MEDIUM", text: string) => g.push({ area, level, text });
  if (!p.auditTrail.intact && p.auditTrail.intact !== null) add("Activity log", "HIGH", `The activity log failed its tamper check at entry ${p.auditTrail.brokenAtSeq}. Find out why before an audit.`);
  if (p.requests?.overdue) add("Privacy requests", "HIGH", `${p.requests.overdue} privacy request${p.requests.overdue === 1 ? " is" : "s are"} past the due date.`);
  if (p.breaches?.open) add("Breaches", "HIGH", `${p.breaches.open} breach${p.breaches.open === 1 ? " is" : "es are"} still open.`);
  if (p.vendors?.noAgreement) add("Vendors", "HIGH", `${p.vendors.noAgreement} vendor${p.vendors.noAgreement === 1 ? " has" : "s have"} no signed agreement.`);
  if (p.discovery?.serious) add("Data discovery", "HIGH", `${p.discovery.serious} serious finding${p.discovery.serious === 1 ? "" : "s"} (such as Aadhaar, card or health data) still open${p.discovery.tasksOpen ? `, ${p.discovery.tasksOpen} fix task${p.discovery.tasksOpen === 1 ? "" : "s"} under way` : ""}.`);
  if (p.readiness && p.readiness.failing) add("DPDP readiness", p.readiness.failing > 3 ? "HIGH" : "MEDIUM", `${p.readiness.failing} readiness check${p.readiness.failing === 1 ? " is" : "s are"} failing.`);
  if (p.training && p.training.percent !== null && p.training.percent < 90) add("Training", "MEDIUM", `Only ${p.training.percent}% of required sign-offs are done${p.training.overdue ? `, ${p.training.overdue} overdue` : ""}.`);
  if (p.vendors?.expiring) add("Vendors", "MEDIUM", `${p.vendors.expiring} vendor agreement${p.vendors.expiring === 1 ? " ends" : "s end"} within 30 days or already ended.`);
  if (p.vendors?.notReviewed) add("Vendors", "MEDIUM", `${p.vendors.notReviewed} vendor${p.vendors.notReviewed === 1 ? " has" : "s have"} not had a security check.`);
  if (p.dataList && p.dataList.activities === 0) add("Data list", "MEDIUM", "The data list (records of processing) is empty.");
  if (p.dataList?.reviewOverdue) add("Data list", "MEDIUM", `${p.dataList.reviewOverdue} data list entr${p.dataList.reviewOverdue === 1 ? "y is" : "ies are"} past the review date.`);
  if (p.dataList?.withoutRetention) add("Data list", "MEDIUM", `${p.dataList.withoutRetention} data list entr${p.dataList.withoutRetention === 1 ? "y has" : "ies have"} no retention period.`);
  if (p.dataList?.dpiasOpen) add("Impact assessments", "MEDIUM", `${p.dataList.dpiasOpen} impact assessment${p.dataList.dpiasOpen === 1 ? " is" : "s are"} not approved yet.`);
  if (p.discovery && p.discovery.tasksOverdue) add("Data discovery", "MEDIUM", `${p.discovery.tasksOverdue} fix task${p.discovery.tasksOverdue === 1 ? " is" : "s are"} overdue.`);
  if (p.breaches?.withoutReview) add("Breaches", "MEDIUM", `${p.breaches.withoutReview} closed breach${p.breaches.withoutReview === 1 ? " has" : "es have"} no lessons learned written down.`);
  if (p.consent && p.consent.granted + p.consent.denied + p.consent.withdrawn === 0) add("Consent", "MEDIUM", "No consent choices were recorded in this period.");
  return g.sort((a, b) => (a.level === b.level ? 0 : a.level === "HIGH" ? -1 : 1));
}

/** One report that pulls the evidence from every part of the product, for an auditor, a customer's security review or your own board. */
export class AuditPackService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  /** Each section runs on its own, so a part that is not installed (or fails) leaves a gap instead of breaking the report. */
  private async section<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>): Promise<T | null> {
    try { return await this.tx(orgId, a, fn); } catch { return null; }
  }

  async build(ctx: OrgContext, a: Actor, periodKey: Period = "12m", now = new Date()): Promise<Pack> {
    const orgId = ctx.orgId, per = periodOf(periodKey, now), from = per.from, to = per.to;
    const [org, who] = await this.tx(orgId, a, async (tx) => [
      (await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`)[0]?.name ?? "Organization",
      a.userId ? (await tx.$queryRaw<{ n: string }[]>`SELECT coalesce(display_name, email::text) AS n FROM users WHERE id = ${a.userId}::uuid`)[0]?.n ?? null : null,
    ] as const);

    const readiness = await this.section(orgId, a, async (tx) => {
      const rows = await tx.$queryRaw<{ day: Date; score: number; passing: number; warnings: number; failing: number }[]>`
        SELECT day, score, passing, warnings, failing FROM dpdp_readiness_history WHERE organization_id = ${orgId}::uuid AND day >= ${from}::date ORDER BY day DESC LIMIT 400`;
      const last = rows[0]; if (!last) return null;
      const month = new Map<string, number>(); for (const r of [...rows].reverse()) month.set(r.day.toISOString().slice(0, 7), r.score);
      return { score: last.score, passing: last.passing, warnings: last.warnings, failing: last.failing, asOf: last.day.toISOString().slice(0, 10), trend: [...month.entries()].map(([day, score]) => ({ day, score })) };
    });
    const consent = await this.section(orgId, a, async (tx) => {
      const [w] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM websites WHERE organization_id = ${orgId}::uuid`;
      const [e] = await tx.$queryRaw<{ g: number; d: number; w: number; p: number }[]>`
        SELECT count(*) FILTER (WHERE action::text = 'grant')::int AS g, count(*) FILTER (WHERE action::text = 'deny')::int AS d, count(*) FILTER (WHERE action::text = 'withdraw')::int AS w,
               count(DISTINCT data_subject_id)::int AS p FROM consent_events WHERE organization_id = ${orgId}::uuid AND occurred_at >= ${from} AND occurred_at <= ${to}`;
      return { websites: w?.n ?? 0, granted: e?.g ?? 0, denied: e?.d ?? 0, withdrawn: e?.w ?? 0, people: e?.p ?? 0 };
    });
    const requests = await this.section(orgId, a, async (tx) => {
      const [r] = await tx.$queryRaw<{ total: number; completed: number; open: number; overdue: number; avg: number | null; ontime: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE status::text = 'COMPLETED')::int AS completed,
               count(*) FILTER (WHERE status::text NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED'))::int AS open,
               count(*) FILTER (WHERE status::text NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED') AND due_at < ${to})::int AS overdue,
               avg(extract(epoch FROM (completed_at - created_at)) / 86400) FILTER (WHERE status::text = 'COMPLETED' AND completed_at IS NOT NULL) AS avg,
               count(*) FILTER (WHERE status::text = 'COMPLETED' AND completed_at IS NOT NULL AND completed_at <= due_at)::int AS ontime
        FROM privacy_requests WHERE organization_id = ${orgId}::uuid AND created_at >= ${from} AND created_at <= ${to}`;
      const types = await tx.$queryRaw<{ type: string; n: number }[]>`SELECT request_type::text AS type, count(*)::int AS n FROM privacy_requests WHERE organization_id = ${orgId}::uuid AND created_at >= ${from} AND created_at <= ${to} GROUP BY 1 ORDER BY n DESC`;
      return { total: r?.total ?? 0, completed: r?.completed ?? 0, open: r?.open ?? 0, overdue: r?.overdue ?? 0, avgDays: r?.avg === null || r?.avg === undefined ? null : Math.round(Number(r.avg) * 10) / 10,
        onTimePercent: r && r.completed ? Math.round((r.ontime / r.completed) * 100) : null, byType: types };
    });
    const breaches = await this.section(orgId, a, async (tx) => {
      const [b] = await tx.$queryRaw<{ total: number; reportable: number; open: number; closed: number; noreview: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE reportable)::int AS reportable, count(*) FILTER (WHERE closed_at IS NULL)::int AS open, count(*) FILTER (WHERE closed_at IS NOT NULL)::int AS closed,
               count(*) FILTER (WHERE closed_at IS NOT NULL AND coalesce(lessons_learned, '') = '')::int AS noreview
        FROM breach_incidents WHERE organization_id = ${orgId}::uuid AND created_at >= ${from} AND created_at <= ${to}`;
      return { total: b?.total ?? 0, reportable: b?.reportable ?? 0, open: b?.open ?? 0, closed: b?.closed ?? 0, withoutReview: b?.noreview ?? 0 };
    });
    const dataList = await this.section(orgId, a, async (tx) => {
      const [p] = await tx.$queryRaw<{ n: number; od: number; nr: number }[]>`
        SELECT count(*)::int AS n, count(*) FILTER (WHERE review_at IS NOT NULL AND review_at < ${to})::int AS od, count(*) FILTER (WHERE coalesce(retention, '') = '')::int AS nr
        FROM processing_activities WHERE organization_id = ${orgId}::uuid AND status <> 'ARCHIVED'`;
      const [d] = await tx.$queryRaw<{ n: number; ok: number; open: number }[]>`
        SELECT count(*)::int AS n, count(*) FILTER (WHERE status = 'APPROVED')::int AS ok, count(*) FILTER (WHERE status NOT IN ('APPROVED', 'CLOSED'))::int AS open FROM dpia_assessments WHERE organization_id = ${orgId}::uuid`;
      return { activities: p?.n ?? 0, reviewOverdue: p?.od ?? 0, withoutRetention: p?.nr ?? 0, dpias: d?.n ?? 0, dpiasApproved: d?.ok ?? 0, dpiasOpen: d?.open ?? 0 };
    });
    const guardians = await this.section(orgId, a, async (tx) => {
      const [g] = await tx.$queryRaw<{ n: number; v: number; p: number }[]>`
        SELECT count(*)::int AS n, count(*) FILTER (WHERE status = 'VERIFIED' OR verified_at IS NOT NULL)::int AS v, count(*) FILTER (WHERE status IN ('PENDING', 'SUBMITTED'))::int AS p
        FROM dpdp_guardian_requests WHERE organization_id = ${orgId}::uuid AND created_at >= ${from} AND created_at <= ${to}`;
      return { requests: g?.n ?? 0, verified: g?.v ?? 0, pending: g?.p ?? 0 };
    });
    const vendors = await this.section(orgId, a, async (tx) => {
      const [v] = await tx.$queryRaw<{ n: number; na: number; ex: number; nr: number; os: number }[]>`
        SELECT count(*)::int AS n, count(*) FILTER (WHERE agreement_status <> 'SIGNED' AND role <> 'RECIPIENT')::int AS na,
               count(*) FILTER (WHERE agreement_expires_at IS NOT NULL AND agreement_expires_at < (${to}::timestamptz + interval '30 days')::date)::int AS ex,
               count(*) FILTER (WHERE security_review = 'NOT_DONE')::int AS nr, count(*) FILTER (WHERE country <> '' AND lower(country) NOT IN ('in', 'india'))::int AS os
        FROM vendors WHERE organization_id = ${orgId}::uuid AND status <> 'OFFBOARDED'`;
      return { total: v?.n ?? 0, noAgreement: v?.na ?? 0, expiring: v?.ex ?? 0, notReviewed: v?.nr ?? 0, overseas: v?.os ?? 0 };
    });
    const discovery = await this.section(orgId, a, async (tx) => {
      const [s] = await tx.$queryRaw<{ n: number; last: Date | null }[]>`SELECT count(*)::int AS n, max(last_scan_at) AS last FROM discovery_sources WHERE organization_id = ${orgId}::uuid`;
      const [f] = await tx.$queryRaw<{ open: number; serious: number; to: number; tod: number; td: number }[]>`
        SELECT count(*) FILTER (WHERE status IN ('NEW', 'CONFIRMED'))::int AS open, count(*) FILTER (WHERE status IN ('NEW', 'CONFIRMED') AND sensitivity IN ('HIGH', 'CRITICAL') AND confidence >= 60)::int AS serious,
               count(*) FILTER (WHERE fix_status = 'OPEN')::int AS "to", count(*) FILTER (WHERE fix_status = 'OPEN' AND fix_due_at < ${to})::int AS tod, count(*) FILTER (WHERE fix_status = 'DONE')::int AS td
        FROM discovery_findings WHERE organization_id = ${orgId}::uuid`;
      return { sources: s?.n ?? 0, openFindings: f?.open ?? 0, serious: f?.serious ?? 0, tasksOpen: f?.to ?? 0, tasksOverdue: f?.tod ?? 0, tasksDone: f?.td ?? 0, lastScanAt: s?.last?.toISOString() ?? null };
    });
    const training = await this.section(orgId, a, async (tx) => {
      const [t] = await tx.$queryRaw<{ items: number; assigned: number; done: number; overdue: number }[]>`
        SELECT (SELECT count(*)::int FROM training_items WHERE organization_id = ${orgId}::uuid AND status = 'ACTIVE') AS items,
               count(*)::int AS assigned, count(*) FILTER (WHERE completed_at IS NOT NULL AND item_version = i.version)::int AS done, count(*) FILTER (WHERE completed_at IS NULL AND due_at < ${to})::int AS overdue
        FROM (SELECT DISTINCT ON (a.item_id, a.user_id) a.* FROM training_assignments a WHERE a.organization_id = ${orgId}::uuid ORDER BY a.item_id, a.user_id, a.assigned_at DESC) x
        JOIN training_items i ON i.id = x.item_id AND i.status = 'ACTIVE'`;
      if (!t) return null;
      return { items: t.items, assigned: t.assigned, done: t.done, overdue: t.overdue, percent: t.assigned ? Math.round((t.done / t.assigned) * 100) : null };
    });
    const trail = await this.section(orgId, a, async (tx) => {
      const [l] = await tx.$queryRaw<{ n: number; first: Date | null; last: Date | null }[]>`SELECT count(*)::int AS n, min(created_at) AS first, max(created_at) AS last FROM audit_logs WHERE organization_id = ${orgId}::uuid`;
      return { entries: l?.n ?? 0, firstAt: l?.first?.toISOString() ?? null, lastAt: l?.last?.toISOString() ?? null };
    });
    let verdict: { valid: boolean; checked: number; brokenAtSeq?: string } | null = null;
    if (a.userId) { try { verdict = (await this.audit.verify(orgId, a.userId)) as unknown as { valid: boolean; checked: number; brokenAtSeq?: string }; } catch { verdict = null; } }

    const base: Omit<Pack, "gaps"> = {
      organization: org, generatedAt: now.toISOString(), generatedBy: who, period: { key: per.key, from: from.toISOString(), to: to.toISOString(), months: per.months },
      readiness: readiness ? { ...readiness } : null, consent, requests, breaches, dataList, guardians, vendors, discovery, training,
      auditTrail: { entries: trail?.entries ?? 0, firstAt: trail?.firstAt ?? null, lastAt: trail?.lastAt ?? null, intact: verdict ? verdict.valid : null, checked: verdict?.checked ?? null, brokenAtSeq: verdict && !verdict.valid ? String(verdict.brokenAtSeq ?? "") : null },
    };
    return { ...base, gaps: gapsOf(base) };
  }
}
