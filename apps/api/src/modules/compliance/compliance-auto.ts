import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import type { CompliancePostureService, Posture, PostureCheck } from "./compliance-posture.service.js";

const DAY = 86_400_000;
const SEVERITY: Record<string, "HIGH" | "MEDIUM"> = { FAIL: "HIGH", WARN: "MEDIUM" };
const DUE_DAYS: Record<string, number> = { HIGH: 14, MEDIUM: 30 };
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
const quarter = (d: Date) => `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`;

export interface AutoResult { score: number | null; raised: number; fixSeen: number; assessmentId: string | null; reminded: number; ranAt: string }
export interface Manager { id: string; email: string; name: string }
export interface Task {
  kind: "FINDING" | "ASSESSMENT" | "CONTROL" | "EVIDENCE" | "RISK" | "DPIA" | "VENDOR_FINDING" | "VENDOR_APPROVAL" | "BREACH_ACTION" | "PRIVACY_REQUEST";
  id: string; title: string; detail: string; dueAt: string | null; overdue: boolean; severity: string | null;
  ownerName: string | null; auto: boolean; fixSeen: boolean; assessmentId: string | null;
  /** Where to open it in the app, relative to the organization (set for items that live in other modules). */
  path?: string;
}

/**
 * The daily compliance check. For every organization with a website it:
 *   1. saves the score and every check's result (the trend, and what changed since last time),
 *   2. raises a finding, with an owner and a due date, for each check that is failing or needs attention
 *      (and notes when the fix has been seen; a person confirms the close),
 *   3. drafts a DPDP self-assessment each quarter from live data, for a person to review and approve,
 *   4. emails the people who manage compliance when something is overdue, due soon, or evidence is about to expire.
 * Nothing is approved, closed or signed off automatically.
 */
export class ComplianceAutoService {
  constructor(
    private readonly db: Db,
    private readonly posture: CompliancePostureService,
    private readonly o: { email?: EmailSender | null; publicWebUrl?: string; warn?: (m: string, e?: unknown) => void } = {},
  ) {}

  private tx<T>(orgId: string, userId: string | null, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId }, fn); }

  async managers(orgId: string): Promise<Manager[]> {
    return this.tx(orgId, null, (tx) => tx.$queryRaw<Manager[]>`
      SELECT u.id::text AS id, u.email::text AS email, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id
      JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
      WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage'
      GROUP BY u.id, u.email, u.display_name, m.created_at ORDER BY m.created_at LIMIT 25`);
  }

  /** Called by the background worker: every organization that is due, one at a time. */
  async run(now = new Date()): Promise<{ organizations: number; raised: number; assessments: number; reminded: number }> {
    const due = await this.db.$queryRaw<{ organization_id: string }[]>`SELECT * FROM compliance_due_organization_ids(${now})`;
    let raised = 0, assessments = 0, reminded = 0;
    for (const d of due) {
      try {
        const r = await this.runOrg(d.organization_id, now);
        if (r) { raised += r.raised; reminded += r.reminded; if (r.assessmentId) assessments++; }
      } catch (e) { this.o.warn?.("compliance check failed for an organization", e); }
    }
    return { organizations: due.length, raised, assessments, reminded };
  }

  async runOrg(orgId: string, now = new Date()): Promise<AutoResult | null> {
    const managers = await this.managers(orgId);
    const lead = managers[0];
    if (!lead) return null;
    const posture = await this.posture.evaluate(orgId, lead.id);

    const core = await this.tx(orgId, lead.id, async (tx) => {
      await tx.$executeRaw`INSERT INTO compliance_auto_state (organization_id) VALUES (${orgId}::uuid) ON CONFLICT (organization_id) DO NOTHING`;
      const [st] = await tx.$queryRaw<{ monitor_assessment_id: string | null; last_assessment_at: Date | null }[]>`
        SELECT monitor_assessment_id::text, last_assessment_at FROM compliance_auto_state WHERE organization_id = ${orgId}::uuid FOR UPDATE`;

      if (posture.score !== null) {
        const slim = posture.checks.map((c) => ({ code: c.code, area: c.area, title: c.title, status: c.status }));
        await tx.$executeRaw`
          INSERT INTO compliance_score_history (organization_id, day, score, passing, warnings, failing, checks)
          VALUES (${orgId}::uuid, ${now.toISOString().slice(0, 10)}::date, ${posture.score}, ${posture.counts.PASS}, ${posture.counts.WARN}, ${posture.counts.FAIL}, ${JSON.stringify(slim)}::jsonb)
          ON CONFLICT (organization_id, day) DO UPDATE SET score = EXCLUDED.score, passing = EXCLUDED.passing, warnings = EXCLUDED.warnings, failing = EXCLUDED.failing, checks = EXCLUDED.checks`;
      }

      let monitorId = st?.monitor_assessment_id ?? null;
      if (monitorId) {
        const ok = await tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM compliance_assessments WHERE organization_id = ${orgId}::uuid AND id = ${monitorId}::uuid`;
        if (!ok.length) monitorId = null;
      }
      if (!monitorId) {
        const [a] = await tx.$queryRaw<{ id: string }[]>`
          INSERT INTO compliance_assessments (organization_id, name, framework, scope, status, created_by)
          VALUES (${orgId}::uuid, 'Continuous monitoring', 'CUSTOM', 'Findings raised automatically from your live data. They stay open until a person confirms the fix.', 'IN_PROGRESS', ${lead.id}::uuid)
          RETURNING id::text`;
        monitorId = a!.id;
        await tx.$executeRaw`UPDATE compliance_auto_state SET monitor_assessment_id = ${monitorId}::uuid WHERE organization_id = ${orgId}::uuid`;
      }

      let raised = 0, fixSeen = 0;
      const open = await tx.$queryRaw<{ id: string; check_code: string; severity: string }[]>`
        SELECT id::text, check_code, severity FROM compliance_findings
        WHERE organization_id = ${orgId}::uuid AND source = 'auto' AND status IN ('OPEN', 'IN_PROGRESS')`;
      const openBy = new Map(open.map((f) => [f.check_code, f]));
      const accepted = new Set((await tx.$queryRaw<{ check_code: string }[]>`
        SELECT DISTINCT check_code FROM compliance_findings WHERE organization_id = ${orgId}::uuid AND source = 'auto' AND status = 'ACCEPTED'
          AND updated_at > ${new Date(now.getTime() - 180 * DAY)}`).map((r) => r.check_code));

      for (const c of posture.checks) {
        const sev = SEVERITY[c.status];
        const existing = openBy.get(c.code);
        if (sev) {
          const description = [c.summary, ...c.details.map((d) => `- ${d}`)].join("\n").slice(0, 3000);
          if (existing) {
            await tx.$executeRaw`UPDATE compliance_findings SET description = ${description}, severity = ${sev}, fix_seen_at = NULL, updated_at = now()
              WHERE organization_id = ${orgId}::uuid AND id = ${existing.id}::uuid AND (description <> ${description} OR severity <> ${sev} OR fix_seen_at IS NOT NULL)`;
          } else if (!accepted.has(c.code)) {
            const [f] = await tx.$queryRaw<{ id: string }[]>`
              INSERT INTO compliance_findings (organization_id, assessment_id, title, description, severity, recommendation, owner_user_id, due_at, status, created_by, source, check_code)
              VALUES (${orgId}::uuid, ${monitorId}::uuid, ${c.title.slice(0, 180)}, ${description}, ${sev}, ${`Open Compliance score to see what to fix. ${c.summary}`.slice(0, 2000)}, ${lead.id}::uuid,
                      ${new Date(now.getTime() + DUE_DAYS[sev]! * DAY)}, 'OPEN', ${lead.id}::uuid, 'auto', ${c.code})
              ON CONFLICT DO NOTHING RETURNING id::text`;
            if (f) {
              raised++;
              await tx.$executeRaw`INSERT INTO compliance_activity_events (organization_id, entity_type, entity_id, actor_user_id, action, event_data)
                VALUES (${orgId}::uuid, 'finding', ${f.id}::uuid, NULL, 'AUTO_RAISED', ${JSON.stringify({ check: c.code, status: c.status })}::jsonb)`;
            }
          }
        } else if (existing && c.status !== "NOT_APPLICABLE") {
          const r = await tx.$executeRaw`UPDATE compliance_findings SET fix_seen_at = now(), updated_at = now()
            WHERE organization_id = ${orgId}::uuid AND id = ${existing.id}::uuid AND fix_seen_at IS NULL`;
          if (r) fixSeen++;
        }
      }
      return { monitorId, raised, fixSeen, lastAssessmentAt: st?.last_assessment_at ?? null };
    });

    const assessmentId = posture.score === null ? null : await this.quarterly(orgId, lead.id, core.lastAssessmentAt, now);
    const reminded = await this.remind(orgId, managers, now);
    const result: AutoResult = { score: posture.score, raised: core.raised, fixSeen: core.fixSeen, assessmentId, reminded, ranAt: now.toISOString() };
    await this.tx(orgId, lead.id, (tx) => tx.$executeRaw`UPDATE compliance_auto_state SET last_run_at = ${now}, last_result = ${JSON.stringify(result)}::jsonb, updated_at = now() WHERE organization_id = ${orgId}::uuid`);
    return result;
  }

  /** A draft DPDP self-assessment every 90 days, unless one was already started. A person reviews it and sends it for approval. */
  private async quarterly(orgId: string, userId: string, last: Date | null, now: Date): Promise<string | null> {
    if (last && now.getTime() - last.getTime() < 90 * DAY) return null;
    const id = await this.tx(orgId, userId, async (tx) => {
      const recent = await tx.$queryRaw<{ id: string; created_at: Date }[]>`
        SELECT id::text, created_at FROM compliance_assessments WHERE organization_id = ${orgId}::uuid AND framework = 'DPDP_INDIA'
          AND created_at > ${new Date(now.getTime() - 90 * DAY)} ORDER BY created_at DESC LIMIT 1`;
      if (recent.length) { await tx.$executeRaw`UPDATE compliance_auto_state SET last_assessment_at = ${recent[0]!.created_at} WHERE organization_id = ${orgId}::uuid`; return null; }
      const [a] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO compliance_assessments (organization_id, name, framework, scope, due_at, status, created_by)
        VALUES (${orgId}::uuid, ${`DPDP self-assessment ${quarter(now)}`}, 'DPDP_INDIA',
                'Prepared automatically from your live data. Check each control, add what the system cannot see, then send it for approval.',
                ${new Date(now.getTime() + 30 * DAY)}, 'IN_PROGRESS', ${userId}::uuid) RETURNING id::text`;
      await tx.$executeRaw`UPDATE compliance_auto_state SET last_assessment_at = ${now} WHERE organization_id = ${orgId}::uuid`;
      return a!.id;
    });
    if (id) await this.posture.applyToAssessment(orgId, userId, id);
    return id;
  }

  private async remind(orgId: string, managers: Manager[], now: Date): Promise<number> {
    if (!this.o.email || !managers.length) return 0;
    const soon = new Date(now.getTime() + 3 * DAY); const again = new Date(now.getTime() - 7 * DAY); const evSoon = new Date(now.getTime() + 14 * DAY);
    const { findings, evidence, orgName } = await this.tx(orgId, managers[0]!.id, async (tx) => {
      const findings = await tx.$queryRaw<{ id: string; title: string; due_at: Date; severity: string }[]>`
        SELECT id::text, title, due_at, severity FROM compliance_findings WHERE organization_id = ${orgId}::uuid AND status IN ('OPEN', 'IN_PROGRESS')
          AND due_at IS NOT NULL AND due_at < ${soon} AND (reminded_at IS NULL OR reminded_at < ${again}) ORDER BY due_at LIMIT 30`;
      const evidence = await tx.$queryRaw<{ id: string; title: string; expires_at: Date }[]>`
        SELECT id::text, title, expires_at FROM compliance_evidence WHERE organization_id = ${orgId}::uuid AND expires_at IS NOT NULL
          AND expires_at < ${evSoon} AND expiry_reminded_at IS NULL ORDER BY expires_at LIMIT 30`;
      const [o] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
      return { findings, evidence, orgName: o?.name ?? "your organization" };
    });
    if (!findings.length && !evidence.length) return 0;
    const day = (d: Date) => new Date(d).toISOString().slice(0, 10);
    const lines = [
      ...findings.map((f) => `- ${new Date(f.due_at) < now ? "OVERDUE" : "Due"} ${day(f.due_at)} (${f.severity.toLowerCase()}): ${f.title}`),
      ...evidence.map((e) => `- Evidence ${new Date(e.expires_at) < now ? "expired" : "expires"} ${day(e.expires_at)}: ${e.title}`),
    ];
    const link = this.o.publicWebUrl ? `\n\nOpen your compliance tasks: ${this.o.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/compliance-tasks` : "";
    const n = findings.length + evidence.length;
    let sent = 0;
    for (const m of managers) {
      try {
        await this.o.email.send({ template: "breach_notice", to: m.email, data: { name: m.name, orgName, subject: `${n} compliance item${n === 1 ? "" : "s"} need${n === 1 ? "s" : ""} attention`, body: `${lines.join("\n")}${link}` } });
        sent++;
      } catch (e) { this.o.warn?.("compliance reminder failed", e); }
    }
    if (sent) await this.tx(orgId, managers[0]!.id, async (tx) => {
      if (findings.length) await tx.$executeRaw`UPDATE compliance_findings SET reminded_at = ${now} WHERE organization_id = ${orgId}::uuid AND id = ANY(${findings.map((f) => f.id)}::uuid[])`;
      if (evidence.length) await tx.$executeRaw`UPDATE compliance_evidence SET expiry_reminded_at = ${now} WHERE organization_id = ${orgId}::uuid AND id = ANY(${evidence.map((e) => e.id)}::uuid[])`;
    });
    return sent ? n : 0;
  }

  // ---- reading ----

  async state(orgId: string, userId: string) {
    return this.tx(orgId, userId, async (tx) => {
      const [s] = await tx.$queryRaw<{ enabled: boolean; last_run_at: Date | null; last_result: unknown }[]>`
        SELECT enabled, last_run_at, last_result FROM compliance_auto_state WHERE organization_id = ${orgId}::uuid`;
      return { enabled: s?.enabled ?? true, lastRunAt: iso(s?.last_run_at ?? null), lastResult: s?.last_result ?? null };
    });
  }

  async setEnabled(orgId: string, userId: string, enabled: boolean) {
    await this.tx(orgId, userId, (tx) => tx.$executeRaw`
      INSERT INTO compliance_auto_state (organization_id, enabled) VALUES (${orgId}::uuid, ${enabled})
      ON CONFLICT (organization_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`);
    return this.state(orgId, userId);
  }

  async history(orgId: string, userId: string, days = 90) {
    const rows = await this.tx(orgId, userId, (tx) => tx.$queryRaw<{ day: string; score: number; passing: number; warnings: number; failing: number; checks: { code: string; area: string; title: string; status: string }[] }[]>`
      SELECT to_char(day, 'YYYY-MM-DD') AS day, score, passing, warnings, failing, checks FROM compliance_score_history
      WHERE organization_id = ${orgId}::uuid AND day >= (now() - make_interval(days => ${days}))::date ORDER BY day`);
    const last = rows[rows.length - 1]; const prev = rows[rows.length - 2];
    const changes = last && prev
      ? last.checks.flatMap((c) => { const p = prev.checks.find((x) => x.code === c.code); return p && p.status !== c.status ? [{ code: c.code, area: c.area, title: c.title, from: p.status, to: c.status }] : []; })
      : [];
    return { data: rows.map(({ checks: _c, ...r }) => r), changes, since: prev?.day ?? null, state: await this.state(orgId, userId) };
  }

  async tasks(orgId: string, userId: string, now = new Date()): Promise<{ data: Task[]; counts: { overdue: number; thisWeek: number; total: number } }> {
    const rows = await this.tx(orgId, userId, async (tx) => {
      const findings = await tx.$queryRaw<{ id: string; title: string; severity: string; due_at: Date | null; owner: string | null; source: string; fix_seen_at: Date | null; assessment_id: string; description: string }[]>`
        SELECT f.id::text, f.title, f.severity, f.due_at, u.display_name AS owner, f.source, f.fix_seen_at, f.assessment_id::text, f.description
        FROM compliance_findings f LEFT JOIN users u ON u.id = f.owner_user_id
        WHERE f.organization_id = ${orgId}::uuid AND f.status IN ('OPEN', 'IN_PROGRESS') LIMIT 200`;
      const assessments = await tx.$queryRaw<{ id: string; name: string; due_at: Date; status: string }[]>`
        SELECT id::text, name, due_at, status FROM compliance_assessments WHERE organization_id = ${orgId}::uuid AND status <> 'COMPLETED' AND due_at IS NOT NULL LIMIT 50`;
      const controls = await tx.$queryRaw<{ assessment_id: string; control_code: string; title: string; due_at: Date; owner: string | null; status: string }[]>`
        SELECT ac.assessment_id::text, ac.control_code, fc.title, ac.due_at, u.display_name AS owner, ac.status
        FROM compliance_assessment_controls ac JOIN compliance_assessments ca ON ca.organization_id = ac.organization_id AND ca.id = ac.assessment_id
        JOIN privacy_framework_controls fc ON fc.framework = ca.framework AND fc.control_code = ac.control_code LEFT JOIN users u ON u.id = ac.owner_user_id
        WHERE ac.organization_id = ${orgId}::uuid AND ac.due_at IS NOT NULL AND ac.status NOT IN ('IMPLEMENTED', 'NOT_APPLICABLE') AND ca.status <> 'COMPLETED' LIMIT 100`;
      const evidence = await tx.$queryRaw<{ id: string; title: string; expires_at: Date }[]>`
        SELECT id::text, title, expires_at FROM compliance_evidence WHERE organization_id = ${orgId}::uuid AND expires_at IS NOT NULL AND expires_at < ${new Date(now.getTime() + 30 * DAY)} LIMIT 50`;
      const risks = await tx.$queryRaw<{ id: string; title: string; risk_score: number }[]>`
        SELECT id::text, title, risk_score FROM privacy_risks WHERE organization_id = ${orgId}::uuid AND status = 'OPEN' AND risk_score >= 15 ORDER BY risk_score DESC LIMIT 20`;
      // Open or accepted risks whose review date or treatment deadline has passed, or falls in the next 7 days.
      const riskReviews = await tx.$queryRaw<{ id: string; title: string; status: string; review_at: Date | null; due_at: Date | null; owner: string | null }[]>`
        SELECT r.id::text, r.title, r.status, r.review_at, r.due_at, u.display_name AS owner
        FROM privacy_risks r LEFT JOIN users u ON u.id = r.owner_user_id
        WHERE r.organization_id = ${orgId}::uuid AND r.status <> 'CLOSED'
          AND ((r.review_at IS NOT NULL AND r.review_at < ${new Date(now.getTime() + 7 * DAY)}) OR (r.status <> 'ACCEPTED' AND r.due_at IS NOT NULL AND r.due_at < ${new Date(now.getTime() + 7 * DAY)}))
        ORDER BY LEAST(COALESCE(r.review_at, 'infinity'), COALESCE(r.due_at, 'infinity')) LIMIT 30`;
      // Audit findings past their due date, and fixes that nobody has checked for two weeks.
      const auditFindings = await tx.$queryRaw<{ id: string; title: string; status: string; severity: string; due_at: Date | null; fixed_at: Date | null; owner: string | null }[]>`
        SELECT f.id::text, f.title, f.status, f.severity, f.due_at, f.fixed_at, u.display_name AS owner
        FROM audit_findings f LEFT JOIN users u ON u.id = f.owner_user_id
        WHERE f.organization_id = ${orgId}::uuid
          AND ((f.status IN ('OPEN', 'IN_PROGRESS') AND f.due_at IS NOT NULL AND f.due_at < ${now})
            OR (f.status = 'FIXED' AND f.fixed_at IS NOT NULL AND f.fixed_at < ${new Date(now.getTime() - 14 * DAY)}))
        ORDER BY f.due_at NULLS LAST LIMIT 30`;
      const dpias = await tx.$queryRaw<{ id: string; title: string; created_at: Date }[]>`
        SELECT id::text, title, created_at FROM dpia_assessments WHERE organization_id = ${orgId}::uuid AND status IN ('DRAFT', 'IN_REVIEW', 'REQUIRES_ACTION') AND created_at < ${new Date(now.getTime() - 30 * DAY)} LIMIT 20`;
      // Work that lives in other modules, so this list is the one place to see everything that needs a person.
      const vendorFindings = await tx.$queryRaw<{ id: string; vendor_id: string; vendor: string; title: string; severity: string; target_date: Date | null; owner: string | null; vendor_response_at: Date | null }[]>`
        SELECT f.id::text, f.vendor_id::text, v.name AS vendor, f.title, f.severity, f.target_date, u.display_name AS owner, f.vendor_response_at
        FROM vendor_findings f JOIN vendors v ON v.organization_id = f.organization_id AND v.id = f.vendor_id LEFT JOIN users u ON u.id = f.owner_user_id
        WHERE f.organization_id = ${orgId}::uuid AND f.status IN ('OPEN', 'IN_PROGRESS') AND v.status <> 'OFFBOARDED' ORDER BY f.target_date NULLS LAST LIMIT 100`;
      const vendorApprovals = await tx.$queryRaw<{ vendor_id: string; vendor: string; step: string; created_at: Date }[]>`
        SELECT a.vendor_id::text, v.name AS vendor, a.step, a.created_at FROM vendor_approvals a JOIN vendors v ON v.organization_id = a.organization_id AND v.id = a.vendor_id
        WHERE a.organization_id = ${orgId}::uuid AND a.status = 'PENDING' AND v.status <> 'OFFBOARDED'
          AND a.round = (SELECT max(b.round) FROM vendor_approvals b WHERE b.organization_id = a.organization_id AND b.vendor_id = a.vendor_id) LIMIT 100`;
      const breachActions = await tx.$queryRaw<{ id: string; incident_id: string; reference: string; title: string; due_at: Date | null; owner: string | null }[]>`
        SELECT a.id::text, a.incident_id::text, i.reference, a.title, a.due_at, u.display_name AS owner
        FROM breach_actions a JOIN breach_incidents i ON i.organization_id = a.organization_id AND i.id = a.incident_id LEFT JOIN users u ON u.id = a.owner_user_id
        WHERE a.organization_id = ${orgId}::uuid AND a.status = 'OPEN' AND i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE') ORDER BY a.due_at NULLS LAST LIMIT 100`;
      const requests = await tx.$queryRaw<{ id: string; request_type: string; subject_name: string; due_at: Date; owner: string | null }[]>`
        SELECT r.id::text, r.request_type::text, r.subject_name, r.due_at, u.display_name AS owner FROM privacy_requests r LEFT JOIN users u ON u.id = r.assigned_to
        WHERE r.organization_id = ${orgId}::uuid AND r.completed_at IS NULL AND r.status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED') AND r.due_at IS NOT NULL
          AND r.due_at < ${new Date(now.getTime() + 7 * DAY)} ORDER BY r.due_at LIMIT 100`;
      return { findings, assessments, controls, evidence, risks, riskReviews, auditFindings, dpias, vendorFindings, vendorApprovals, breachActions, requests };
    });
    const t = (x: Omit<Task, "overdue">): Task => ({ ...x, overdue: !!x.dueAt && new Date(x.dueAt) < now });
    const out: Task[] = [
      ...rows.findings.map((f) => t({ kind: "FINDING", id: f.id, title: f.title, detail: f.fix_seen_at ? "The fix has been detected. Confirm and close it." : f.description.split("\n")[0]!.slice(0, 200), dueAt: iso(f.due_at), severity: f.severity, ownerName: f.owner, auto: f.source === "auto", fixSeen: !!f.fix_seen_at, assessmentId: f.assessment_id })),
      ...rows.assessments.map((a) => t({ kind: "ASSESSMENT", id: a.id, title: a.name, detail: `Assessment, ${a.status.toLowerCase().replace(/_/g, " ")}`, dueAt: iso(a.due_at), severity: null, ownerName: null, auto: false, fixSeen: false, assessmentId: a.id })),
      ...rows.controls.map((c) => t({ kind: "CONTROL", id: `${c.assessment_id}:${c.control_code}`, title: c.title, detail: `Control ${c.control_code}, ${c.status.toLowerCase().replace(/_/g, " ")}`, dueAt: iso(c.due_at), severity: null, ownerName: c.owner, auto: false, fixSeen: false, assessmentId: c.assessment_id })),
      ...rows.evidence.map((e) => t({ kind: "EVIDENCE", id: e.id, title: e.title, detail: new Date(e.expires_at) < now ? "This evidence has expired. Replace it." : "This evidence is about to expire.", dueAt: iso(e.expires_at), severity: null, ownerName: null, auto: false, fixSeen: false, assessmentId: null })),
      ...rows.risks.map((r) => t({ kind: "RISK", id: r.id, title: r.title, detail: `High privacy risk (score ${r.risk_score}). Add or confirm how you are treating it.`, dueAt: null, severity: "HIGH", ownerName: null, auto: false, fixSeen: false, assessmentId: null })),
      ...rows.riskReviews.map((r) => {
        const reviewDue = r.status === "ACCEPTED" || !r.due_at || (r.review_at && r.review_at < r.due_at);
        return t({ kind: "RISK", id: `${r.id}:review`, title: r.title, detail: reviewDue ? (r.status === "ACCEPTED" ? "Accepted risk is due for review. Confirm the reason still holds." : "Risk review is due.") : "Risk treatment deadline.",
          dueAt: iso(reviewDue ? r.review_at : r.due_at), severity: null, ownerName: r.owner, auto: false, fixSeen: false, assessmentId: null, path: "records" });
      }),
      ...rows.auditFindings.map((f) => t({ kind: "FINDING", id: `audit:${f.id}`, title: f.title,
        detail: f.status === "FIXED" ? "Audit finding was fixed but the fix has not been checked." : "Audit finding is past its due date. Fix it, or say why it is waived.",
        dueAt: iso(f.status === "FIXED" ? f.fixed_at : f.due_at), severity: f.severity, ownerName: f.owner, auto: false, fixSeen: false, assessmentId: null, path: "audit-pack/programme" })),
      ...rows.dpias.map((d) => t({ kind: "DPIA", id: d.id, title: d.title, detail: "Impact assessment still unfinished after 30 days.", dueAt: null, severity: null, ownerName: null, auto: false, fixSeen: false, assessmentId: null })),
      ...rows.vendorFindings.map((f) => t({ kind: "VENDOR_FINDING", id: f.id, title: `${f.vendor}: ${f.title}`, detail: f.vendor_response_at ? "The vendor has answered. Review the response and close it." : "Vendor finding still open.", dueAt: iso(f.target_date), severity: f.severity, ownerName: f.owner, auto: false, fixSeen: !!f.vendor_response_at, assessmentId: null, path: `vendors/${f.vendor_id}` })),
      ...rows.vendorApprovals.map((a) => t({ kind: "VENDOR_APPROVAL", id: `${a.vendor_id}:${a.step}`, title: `${a.vendor}: ${a.step.toLowerCase()} approval`, detail: `Waiting for the ${a.step.toLowerCase()} approver since ${iso(a.created_at)!.slice(0, 10)}.`, dueAt: null, severity: null, ownerName: null, auto: false, fixSeen: false, assessmentId: null, path: `vendors/${a.vendor_id}` })),
      ...rows.breachActions.map((a) => t({ kind: "BREACH_ACTION", id: a.id, title: a.title, detail: `Breach ${a.reference} response action.`, dueAt: iso(a.due_at), severity: null, ownerName: a.owner, auto: false, fixSeen: false, assessmentId: null, path: `breaches/${a.incident_id}` })),
      ...rows.requests.map((r) => t({ kind: "PRIVACY_REQUEST", id: r.id, title: `${r.request_type.toLowerCase().replace(/_/g, " ")} request from ${r.subject_name}`, detail: new Date(r.due_at) < now ? "This request is past its deadline." : "This request is due within a week.", dueAt: iso(r.due_at), severity: null, ownerName: r.owner, auto: false, fixSeen: false, assessmentId: null, path: `privacy-record/${r.id}` })),
    ];
    const rank = (x: Task) => (x.overdue ? 0 : x.dueAt ? 1 : 2);
    out.sort((a, b) => rank(a) - rank(b) || (a.dueAt && b.dueAt ? a.dueAt.localeCompare(b.dueAt) : 0));
    const week = now.getTime() + 7 * DAY;
    return { data: out, counts: { overdue: out.filter((x) => x.overdue).length, thisWeek: out.filter((x) => !x.overdue && x.dueAt && new Date(x.dueAt).getTime() < week).length, total: out.length } };
  }

  /** Everything the printable report needs, in one call. */
  async report(orgId: string, userId: string, now = new Date()) {
    const posture: Posture = await this.posture.evaluate(orgId, userId);
    const history = (await this.history(orgId, userId, 180)).data;
    const rest = await this.tx(orgId, userId, async (tx) => {
      const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
      const bySeverity = await tx.$queryRaw<{ severity: string; status: string; n: number }[]>`
        SELECT severity, status, count(*)::int AS n FROM compliance_findings WHERE organization_id = ${orgId}::uuid GROUP BY 1, 2`;
      const open = await tx.$queryRaw<{ title: string; severity: string; due_at: Date | null; owner: string | null }[]>`
        SELECT f.title, f.severity, f.due_at, u.display_name AS owner FROM compliance_findings f LEFT JOIN users u ON u.id = f.owner_user_id
        WHERE f.organization_id = ${orgId}::uuid AND f.status IN ('OPEN', 'IN_PROGRESS')
        ORDER BY CASE f.severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 ELSE 3 END, f.due_at NULLS LAST LIMIT 25`;
      const assessments = await tx.$queryRaw<{ id: string; name: string; framework: string; status: string; due_at: Date | null; created_at: Date }[]>`
        SELECT id::text, name, framework, status, due_at, created_at FROM compliance_assessments WHERE organization_id = ${orgId}::uuid AND name <> 'Continuous monitoring' ORDER BY created_at DESC LIMIT 12`;
      const controlCounts = await tx.$queryRaw<{ assessment_id: string; status: string; n: number }[]>`
        SELECT assessment_id::text, status, count(*)::int AS n FROM compliance_assessment_controls WHERE organization_id = ${orgId}::uuid GROUP BY 1, 2`;
      const frameworks = await tx.$queryRaw<{ framework: string; total: number; automatic: number }[]>`
        SELECT framework, count(*)::int AS total, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM unnest(auto_checks) x WHERE x LIKE 'P:%'))::int AS automatic
        FROM privacy_framework_controls WHERE framework <> 'CUSTOM' GROUP BY 1 ORDER BY 1`;
      const [ev] = await tx.$queryRaw<{ total: number; expired: number; soon: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE expires_at < ${now})::int AS expired,
               count(*) FILTER (WHERE expires_at >= ${now} AND expires_at < ${new Date(now.getTime() + 30 * DAY)})::int AS soon
        FROM compliance_evidence WHERE organization_id = ${orgId}::uuid`;
      return { org, bySeverity, open, assessments, controlCounts, frameworks, ev };
    });
    return {
      generatedAt: now.toISOString(), organization: rest.org?.name ?? "", score: posture.score, counts: posture.counts,
      checks: posture.checks.map((c: PostureCheck) => ({ code: c.code, area: c.area, title: c.title, status: c.status, summary: c.summary })),
      history, findings: { byStatus: rest.bySeverity, open: rest.open.map((f) => ({ title: f.title, severity: f.severity, dueAt: iso(f.due_at), owner: f.owner })) },
      assessments: rest.assessments.map((a) => ({ name: a.name, framework: a.framework, status: a.status, dueAt: iso(a.due_at), createdAt: iso(a.created_at), controls: Object.fromEntries(rest.controlCounts.filter((c) => c.assessment_id === a.id).map((c) => [c.status, c.n])) })),
      frameworks: rest.frameworks, evidence: rest.ev ?? { total: 0, expired: 0, soon: 0 },
    };
  }
}
