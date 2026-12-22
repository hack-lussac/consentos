import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";
import { APPROVAL_STEPS, OFFBOARD_STEPS, approvalStepsFor, tprmScore, type Criticality, type ScoreInput } from "./tprm.score.js";
import type { Actor } from "./vendor.service.js";

export const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as const;
export const FINDING_STATUS = ["OPEN", "IN_PROGRESS", "CLOSED", "ACCEPTED"] as const;
export const CONTRACT_KINDS = ["MSA", "NDA", "DPA", "SLA", "SECURITY", "PRIVACY", "OTHER"] as const;
export const CRITICALITY = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
const DAY = 86_400_000;

type V = { id: string; name: string; role: string; country: string; data_types: string[]; status: string; criticality: Criticality; onboarding_status: string; agreement_status: string; security_review: string; review_over: boolean; owner_name: string | null; service: string };
type F = { id: string; vendor_id: string; title: string; severity: string; status: string; root_cause: string; action_plan: string; owner_user_id: string | null; owner_name: string | null; target_date: string | null; overdue: boolean; closure_note: string; closed_at: Date | null; accepted_reason: string; created_at: Date };
type C = { id: string; vendor_id: string; kind: string; title: string; version: string; signed_at: string | null; expires_at: string | null; days_left: number | null; auto_renews: boolean; status: string; has_data_clause: boolean; has_audit_right: boolean; has_termination_clause: boolean; breach_notice_hours: number | null; document_url: string; notes: string };
type S = { id: string; vendor_id: string; name: string; service: string; country: string; data_access: string; status: string; decided_at: Date | null };

const fView = (f: F) => ({ id: f.id, title: f.title, severity: f.severity, status: f.status, rootCause: f.root_cause, actionPlan: f.action_plan, owner: f.owner_user_id, ownerName: f.owner_name, targetDate: f.target_date, overdue: f.overdue, closureNote: f.closure_note, closedAt: f.closed_at, acceptedReason: f.accepted_reason, createdAt: f.created_at });
const cView = (c: C) => ({ id: c.id, kind: c.kind, title: c.title, version: c.version, signedAt: c.signed_at, expiresAt: c.expires_at, daysLeft: c.days_left, autoRenews: c.auto_renews, status: c.status, hasDataClause: c.has_data_clause, hasAuditRight: c.has_audit_right, hasTerminationClause: c.has_termination_clause, breachNoticeHours: c.breach_notice_hours, documentUrl: c.document_url, notes: c.notes });
const sView = (s: S) => ({ id: s.id, name: s.name, service: s.service, country: s.country, dataAccess: s.data_access, status: s.status, decidedAt: s.decided_at });
const toInput = (v: V, fs: F[], cs: C[], ss: S[]): ScoreInput => ({
  status: v.status, criticality: v.criticality, country: v.country, dataTypes: v.data_types, role: v.role, agreementStatus: v.agreement_status, securityReview: v.security_review,
  findings: fs.map((f) => ({ severity: f.severity, status: f.status, overdue: f.overdue })),
  contracts: cs.map((c) => ({ kind: c.kind, status: c.status, expired: c.days_left !== null && c.days_left < 0, hasDataClause: c.has_data_clause, hasAuditRight: c.has_audit_right, breachNoticeHours: c.breach_notice_hours })),
  subprocessors: ss.map((s) => ({ status: s.status, country: s.country })), reviewOverdue: v.review_over,
});
const csvCell = (x: unknown) => { const s = x === null || x === undefined ? "" : String(x); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"` : s; };

/** Vendor risk management on top of the vendor register: findings, contracts, sub-processors, approvals, offboarding, a score you can explain and a live dashboard. */
export class VendorTprmService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  private async note(tx: TenantTx, orgId: string, a: Actor, vendorId: string, kind: string, detail: string) {
    await tx.$executeRaw`INSERT INTO vendor_activity (id, organization_id, vendor_id, actor_user_id, kind, detail) VALUES (${uuidv7()}::uuid, ${orgId}::uuid, ${vendorId}::uuid, ${a.userId}::uuid, ${kind}, ${detail.slice(0, 400)})`;
    await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: a.userId ? "user" : "system", requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action: `vendor.${kind}`, resourceType: "vendor", resourceId: vendorId, metadata: { detail: detail.slice(0, 200) } });
  }
  private async vendor(tx: TenantTx, orgId: string, id: string) {
    const [v] = await tx.$queryRaw<V[]>`
      SELECT v.id, v.name, v.role, v.country, vendor_all_data_types(v.id, v.data_types) AS data_types, v.status, v.criticality, v.onboarding_status, v.agreement_status, v.security_review, v.service, u.display_name AS owner_name,
             (v.last_reviewed_at IS NOT NULL AND v.last_reviewed_at + (v.review_every_months || ' months')::interval < now()) AS review_over
        FROM vendors v LEFT JOIN users u ON u.id = v.owner_user_id WHERE v.organization_id = ${orgId}::uuid AND v.id = ${id}::uuid`;
    if (!v) throw new NotFoundError("Vendor not found.");
    return v;
  }
  private findings(tx: TenantTx, orgId: string, vendorId: string | null) {
    return tx.$queryRaw<F[]>`
      SELECT f.id, f.vendor_id, f.title, f.severity, f.status, f.root_cause, f.action_plan, f.owner_user_id, u.display_name AS owner_name, to_char(f.target_date, 'YYYY-MM-DD') AS target_date,
             (f.status IN ('OPEN', 'IN_PROGRESS') AND f.target_date IS NOT NULL AND f.target_date < current_date) AS overdue, f.closure_note, f.closed_at, f.accepted_reason, f.created_at
        FROM vendor_findings f LEFT JOIN users u ON u.id = f.owner_user_id
       WHERE f.organization_id = ${orgId}::uuid AND (${vendorId}::uuid IS NULL OR f.vendor_id = ${vendorId}::uuid)
       ORDER BY array_position(ARRAY['CRITICAL','HIGH','MEDIUM','LOW','INFO'], f.severity), f.created_at DESC`;
  }
  private contracts(tx: TenantTx, orgId: string, vendorId: string | null) {
    return tx.$queryRaw<C[]>`
      SELECT id, vendor_id, kind, title, version, to_char(signed_at, 'YYYY-MM-DD') AS signed_at, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, (expires_at - current_date)::int AS days_left,
             auto_renews, status, has_data_clause, has_audit_right, has_termination_clause, breach_notice_hours, document_url, notes
        FROM vendor_contracts WHERE organization_id = ${orgId}::uuid AND (${vendorId}::uuid IS NULL OR vendor_id = ${vendorId}::uuid) ORDER BY expires_at NULLS LAST, created_at DESC`;
  }
  private subs(tx: TenantTx, orgId: string, vendorId: string | null) {
    return tx.$queryRaw<S[]>`SELECT id, vendor_id, name, service, country, data_access, status, decided_at FROM vendor_subprocessors WHERE organization_id = ${orgId}::uuid AND (${vendorId}::uuid IS NULL OR vendor_id = ${vendorId}::uuid) ORDER BY name`;
  }
  private async member(tx: TenantTx, orgId: string, userId: string | null | undefined) {
    if (!userId) return;
    const [m] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM memberships WHERE organization_id = ${orgId}::uuid AND user_id = ${userId}::uuid AND status::text = 'active'`;
    if (!m?.n) throw new BadRequestError("The owner must be an active member of this organization.");
  }

  // ---------- profile
  async profile(ctx: OrgContext, a: Actor, id: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const v = await this.vendor(tx, ctx.orgId, id);
      const [fs, cs, ss] = await Promise.all([this.findings(tx, ctx.orgId, id), this.contracts(tx, ctx.orgId, id), this.subs(tx, ctx.orgId, id)]);
      const approvals = await tx.$queryRaw<{ id: string; step: string; status: string; comment: string; decided_at: Date | null; decided_name: string | null; round: number }[]>`
        SELECT p.id, p.step, p.status, p.comment, p.decided_at, u.display_name AS decided_name, p.round FROM vendor_approvals p LEFT JOIN users u ON u.id = p.decided_by
         WHERE p.organization_id = ${ctx.orgId}::uuid AND p.vendor_id = ${id}::uuid ORDER BY p.round DESC, p.created_at`;
      const activity = await tx.$queryRaw<{ id: string; kind: string; detail: string; at: Date; actor: string | null }[]>`
        SELECT x.id, x.kind, x.detail, x.at, u.display_name AS actor FROM vendor_activity x LEFT JOIN users u ON u.id = x.actor_user_id
         WHERE x.organization_id = ${ctx.orgId}::uuid AND x.vendor_id = ${id}::uuid ORDER BY x.at DESC LIMIT 100`;
      const [off] = await tx.$queryRaw<{ offboarding: Record<string, boolean> }[]>`SELECT offboarding FROM vendors WHERE id = ${id}::uuid`;
      const [q] = await tx.$queryRaw<{ sent: number; answered: number }[]>`SELECT count(*) FILTER (WHERE status = 'SENT')::int AS sent, count(*) FILTER (WHERE status = 'ANSWERED')::int AS answered FROM vendor_questionnaires WHERE vendor_id = ${id}::uuid`;
      const risk = tprmScore(toInput(v, fs, cs, ss));
      return {
        vendor: { id: v.id, name: v.name, role: v.role, service: v.service, country: v.country, status: v.status, criticality: v.criticality, onboardingStatus: v.onboarding_status, ownerName: v.owner_name, dataTypes: v.data_types },
        risk, findings: fs.map(fView), contracts: cs.map(cView), subprocessors: ss.map(sView), questionnaires: { sent: q?.sent ?? 0, answered: q?.answered ?? 0 },
        approvals: approvals.map((p) => ({ id: p.id, step: p.step, status: p.status, comment: p.comment, decidedAt: p.decided_at, decidedBy: p.decided_name, round: p.round })),
        offboarding: Object.fromEntries(OFFBOARD_STEPS.map((k) => [k, off?.offboarding?.[k] === true])),
        activity: activity.map((x) => ({ id: x.id, kind: x.kind, detail: x.detail, at: x.at, actor: x.actor })),
      };
    });
  }

  async setCriticality(ctx: OrgContext, a: Actor, id: string, criticality: Criticality) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const v = await this.vendor(tx, ctx.orgId, id);
      await tx.$executeRaw`UPDATE vendors SET criticality = ${criticality}, updated_at = now() WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      await this.note(tx, ctx.orgId, a, id, "criticality", `Criticality changed from ${v.criticality.toLowerCase()} to ${criticality.toLowerCase()}`);
      return { criticality };
    });
  }

  // ---------- findings
  async addFinding(ctx: OrgContext, a: Actor, vendorId: string, i: { title: string; severity: string; rootCause?: string; actionPlan?: string; owner?: string | null; targetDate?: string | null }) {
    return this.tx(ctx.orgId, a, async (tx) => {
      await this.vendor(tx, ctx.orgId, vendorId); await this.member(tx, ctx.orgId, i.owner);
      const id = uuidv7();
      await tx.$executeRaw`INSERT INTO vendor_findings (id, organization_id, vendor_id, title, severity, root_cause, action_plan, owner_user_id, target_date, created_by)
        VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${vendorId}::uuid, ${i.title}, ${i.severity}, ${i.rootCause ?? ""}, ${i.actionPlan ?? ""}, ${i.owner ?? null}::uuid, ${i.targetDate ?? null}::date, ${a.userId}::uuid)`;
      await this.note(tx, ctx.orgId, a, vendorId, "finding.added", `${i.severity.toLowerCase()} finding: ${i.title}`);
      return { id };
    });
  }
  async updateFinding(ctx: OrgContext, a: Actor, vendorId: string, fid: string, i: { title?: string; severity?: string; status?: string; rootCause?: string; actionPlan?: string; owner?: string | null; targetDate?: string | null; closureNote?: string; acceptedReason?: string }) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const [cur] = await tx.$queryRaw<{ status: string; title: string; closure_note: string; accepted_reason: string }[]>`SELECT status, title, closure_note, accepted_reason FROM vendor_findings WHERE id = ${fid}::uuid AND vendor_id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (!cur) throw new NotFoundError("Finding not found.");
      if (i.owner) await this.member(tx, ctx.orgId, i.owner);
      const status = i.status ?? cur.status;
      const closure = i.closureNote ?? cur.closure_note; const accepted = i.acceptedReason ?? cur.accepted_reason;
      if (status === "CLOSED" && !closure.trim()) throw new BadRequestError("Say how this was fixed before closing it. Closing needs a closure note.");
      if (status === "ACCEPTED" && !accepted.trim()) throw new BadRequestError("Say why the risk is accepted. Accepting a risk needs a reason.");
      await tx.$executeRaw`UPDATE vendor_findings SET title = COALESCE(${i.title ?? null}, title), severity = COALESCE(${i.severity ?? null}, severity), status = ${status},
          root_cause = COALESCE(${i.rootCause ?? null}, root_cause), action_plan = COALESCE(${i.actionPlan ?? null}, action_plan),
          owner_user_id = CASE WHEN ${i.owner !== undefined} THEN ${i.owner ?? null}::uuid ELSE owner_user_id END, target_date = CASE WHEN ${i.targetDate !== undefined} THEN ${i.targetDate ?? null}::date ELSE target_date END,
          closure_note = ${closure}, accepted_reason = ${accepted}, closed_at = CASE WHEN ${status} IN ('CLOSED', 'ACCEPTED') THEN COALESCE(closed_at, now()) ELSE NULL END, updated_at = now()
        WHERE id = ${fid}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (status !== cur.status) await this.note(tx, ctx.orgId, a, vendorId, "finding.status", `“${cur.title}” moved from ${cur.status.toLowerCase().replace("_", " ")} to ${status.toLowerCase().replace("_", " ")}`);
      return { ok: true };
    });
  }
  async deleteFinding(ctx: OrgContext, a: Actor, vendorId: string, fid: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const n = await tx.$executeRaw`DELETE FROM vendor_findings WHERE id = ${fid}::uuid AND vendor_id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (!n) throw new NotFoundError("Finding not found.");
      await this.note(tx, ctx.orgId, a, vendorId, "finding.deleted", "A finding was removed");
    });
  }

  // ---------- contracts
  async saveContract(ctx: OrgContext, a: Actor, vendorId: string, cid: string | null, i: { kind: string; title: string; version?: string; signedAt?: string | null; expiresAt?: string | null; autoRenews?: boolean; status?: string; hasDataClause?: boolean; hasAuditRight?: boolean; hasTerminationClause?: boolean; breachNoticeHours?: number | null; documentUrl?: string; notes?: string }) {
    if (i.signedAt && i.expiresAt && i.expiresAt < i.signedAt) throw new BadRequestError("The contract can’t end before it was signed.");
    if (i.documentUrl && !/^https:\/\//i.test(i.documentUrl)) throw new BadRequestError("The document link must start with https://");
    return this.tx(ctx.orgId, a, async (tx) => {
      await this.vendor(tx, ctx.orgId, vendorId);
      if (cid) {
        const n = await tx.$executeRaw`UPDATE vendor_contracts SET kind = ${i.kind}, title = ${i.title}, version = ${i.version ?? "1.0"}, signed_at = ${i.signedAt ?? null}::date, expires_at = ${i.expiresAt ?? null}::date, auto_renews = ${i.autoRenews ?? false},
            status = ${i.status ?? "ACTIVE"}, has_data_clause = ${i.hasDataClause ?? false}, has_audit_right = ${i.hasAuditRight ?? false}, has_termination_clause = ${i.hasTerminationClause ?? false},
            breach_notice_hours = ${i.breachNoticeHours ?? null}::int, document_url = ${i.documentUrl ?? ""}, notes = ${i.notes ?? ""}, updated_at = now()
          WHERE id = ${cid}::uuid AND vendor_id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
        if (!n) throw new NotFoundError("Contract not found.");
        await this.note(tx, ctx.orgId, a, vendorId, "contract.updated", `${i.kind} “${i.title}” updated (version ${i.version ?? "1.0"})`);
        return { id: cid };
      }
      const id = uuidv7();
      await tx.$executeRaw`INSERT INTO vendor_contracts (id, organization_id, vendor_id, kind, title, version, signed_at, expires_at, auto_renews, status, has_data_clause, has_audit_right, has_termination_clause, breach_notice_hours, document_url, notes, created_by)
        VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${vendorId}::uuid, ${i.kind}, ${i.title}, ${i.version ?? "1.0"}, ${i.signedAt ?? null}::date, ${i.expiresAt ?? null}::date, ${i.autoRenews ?? false}, ${i.status ?? "ACTIVE"},
                ${i.hasDataClause ?? false}, ${i.hasAuditRight ?? false}, ${i.hasTerminationClause ?? false}, ${i.breachNoticeHours ?? null}::int, ${i.documentUrl ?? ""}, ${i.notes ?? ""}, ${a.userId}::uuid)`;
      await this.note(tx, ctx.orgId, a, vendorId, "contract.added", `${i.kind} “${i.title}” added`);
      return { id };
    });
  }
  async deleteContract(ctx: OrgContext, a: Actor, vendorId: string, cid: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const n = await tx.$executeRaw`DELETE FROM vendor_contracts WHERE id = ${cid}::uuid AND vendor_id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (!n) throw new NotFoundError("Contract not found.");
      await this.note(tx, ctx.orgId, a, vendorId, "contract.deleted", "A contract was removed");
    });
  }

  // ---------- sub-processors
  async addSub(ctx: OrgContext, a: Actor, vendorId: string, i: { name: string; service?: string; country?: string; dataAccess?: string }) {
    return this.tx(ctx.orgId, a, async (tx) => {
      await this.vendor(tx, ctx.orgId, vendorId);
      const id = uuidv7();
      try {
        await tx.$executeRaw`INSERT INTO vendor_subprocessors (id, organization_id, vendor_id, name, service, country, data_access) VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${vendorId}::uuid, ${i.name}, ${i.service ?? ""}, ${i.country ?? ""}, ${i.dataAccess ?? ""})`;
      } catch (e) { if (String((e as Error).message).includes("vendor_subprocessors_name_idx")) throw new ConflictError("That sub-processor is already listed for this vendor."); throw e; }
      await this.note(tx, ctx.orgId, a, vendorId, "subprocessor.added", `Sub-processor ${i.name} listed${i.country ? ` (${i.country})` : ""}, waiting for approval`);
      return { id };
    });
  }
  async decideSub(ctx: OrgContext, a: Actor, vendorId: string, sid: string, status: "APPROVED" | "REJECTED" | "PENDING") {
    return this.tx(ctx.orgId, a, async (tx) => {
      const [s] = await tx.$queryRaw<{ name: string }[]>`UPDATE vendor_subprocessors SET status = ${status}, decided_by = ${a.userId}::uuid, decided_at = now(), updated_at = now() WHERE id = ${sid}::uuid AND vendor_id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid RETURNING name`;
      if (!s) throw new NotFoundError("Sub-processor not found.");
      await this.note(tx, ctx.orgId, a, vendorId, "subprocessor.decided", `Sub-processor ${s.name}: ${status.toLowerCase()}`);
    });
  }
  async deleteSub(ctx: OrgContext, a: Actor, vendorId: string, sid: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const n = await tx.$executeRaw`DELETE FROM vendor_subprocessors WHERE id = ${sid}::uuid AND vendor_id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (!n) throw new NotFoundError("Sub-processor not found.");
      await this.note(tx, ctx.orgId, a, vendorId, "subprocessor.deleted", "A sub-processor was removed");
    });
  }

  // ---------- approvals: steps depend on how critical the vendor is and whether it touches personal data
  async startApproval(ctx: OrgContext, a: Actor, vendorId: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const v = await this.vendor(tx, ctx.orgId, vendorId);
      if (v.status === "OFFBOARDED") throw new BadRequestError("This vendor has been offboarded.");
      if (v.onboarding_status === "IN_REVIEW") throw new ConflictError("An approval is already in progress.");
      const [r] = await tx.$queryRaw<{ round: number }[]>`SELECT COALESCE(max(round), 0)::int + 1 AS round FROM vendor_approvals WHERE vendor_id = ${vendorId}::uuid`;
      const steps = approvalStepsFor(v.criticality, v.data_types.length > 0);
      for (const step of steps) await tx.$executeRaw`INSERT INTO vendor_approvals (id, organization_id, vendor_id, step, round, started_by) VALUES (${uuidv7()}::uuid, ${ctx.orgId}::uuid, ${vendorId}::uuid, ${step}, ${r?.round ?? 1}, ${a.userId}::uuid)`;
      await tx.$executeRaw`UPDATE vendors SET onboarding_status = 'IN_REVIEW', updated_at = now() WHERE id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      await this.note(tx, ctx.orgId, a, vendorId, "approval.started", `Approval round ${r?.round ?? 1} started: ${steps.join(", ").toLowerCase()}`);
      return { round: r?.round ?? 1, steps };
    });
  }
  async decide(ctx: OrgContext, a: Actor, vendorId: string, approvalId: string, i: { decision: "APPROVED" | "REJECTED"; comment?: string }) {
    if (i.decision === "REJECTED" && !i.comment?.trim()) throw new BadRequestError("Say why it is rejected so the vendor owner can fix it.");
    return this.tx(ctx.orgId, a, async (tx) => {
      const [p] = await tx.$queryRaw<{ step: string; status: string; round: number }[]>`SELECT step, status, round FROM vendor_approvals WHERE id = ${approvalId}::uuid AND vendor_id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (!p) throw new NotFoundError("Approval step not found.");
      if (p.status !== "PENDING") throw new ConflictError("This step has already been decided.");
      if (!(ctx.permissions as ReadonlySet<string>).has(`vendor:approve_${p.step.toLowerCase()}`)) throw new ForbiddenError(`Your role can't decide the ${p.step.toLowerCase()} step. Ask an admin to add that permission on the Roles page.`);
      const named = await tx.$queryRaw<{ user_id: string }[]>`SELECT user_id FROM vendor_approvers WHERE organization_id = ${ctx.orgId}::uuid AND step = ${p.step}`;
      if (named.length && !named.some((x) => x.user_id === a.userId)) throw new ForbiddenError(`Only the named approvers can decide the ${p.step.toLowerCase()} step.`);
      const [cfg] = await tx.$queryRaw<{ on: boolean }[]>`SELECT separation_of_duties AS on FROM vendor_control_settings WHERE organization_id = ${ctx.orgId}::uuid`;
      if (cfg?.on) {
        const [x] = await tx.$queryRaw<{ started_by: string | null; owner: string | null }[]>`SELECT (SELECT started_by FROM vendor_approvals WHERE id = ${approvalId}::uuid) AS started_by, owner_user_id AS owner FROM vendors WHERE id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
        if (x?.started_by && x.started_by === a.userId) throw new ForbiddenError("Separation of duties is on: the person who started this approval can't decide it. Ask someone else to approve.");
        if (x?.owner && x.owner === a.userId) throw new ForbiddenError("Separation of duties is on: the vendor owner can't approve their own vendor. Ask someone else to approve.");
      }
      await tx.$executeRaw`UPDATE vendor_approvals SET status = ${i.decision}, decided_by = ${a.userId}::uuid, decided_at = now(), comment = ${i.comment ?? ""} WHERE id = ${approvalId}::uuid`;
      const round = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM vendor_approvals WHERE vendor_id = ${vendorId}::uuid AND round = ${p.round}`;
      const rejected = round.some((r) => r.status === "REJECTED"); const done = round.every((r) => r.status === "APPROVED");
      const next = rejected ? "REJECTED" : done ? "APPROVED" : "IN_REVIEW";
      await tx.$executeRaw`UPDATE vendors SET onboarding_status = ${next}, status = CASE WHEN ${next} = 'APPROVED' AND status = 'UNDER_REVIEW' THEN 'ACTIVE' ELSE status END, updated_at = now() WHERE id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      await this.note(tx, ctx.orgId, a, vendorId, "approval.decided", `${p.step.toLowerCase()} step ${i.decision.toLowerCase()}${i.comment ? `: ${i.comment}` : ""}${next !== "IN_REVIEW" ? `. Vendor is now ${next.toLowerCase()}` : ""}`);
      return { onboardingStatus: next };
    });
  }

  // ---------- offboarding: the vendor is only marked as stopped when every step is confirmed
  async offboard(ctx: OrgContext, a: Actor, vendorId: string, steps: Record<string, boolean>) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const v = await this.vendor(tx, ctx.orgId, vendorId);
      const merged: Record<string, boolean> = {};
      const [cur] = await tx.$queryRaw<{ offboarding: Record<string, boolean> }[]>`SELECT offboarding FROM vendors WHERE id = ${vendorId}::uuid`;
      for (const k of OFFBOARD_STEPS) merged[k] = steps[k] ?? cur?.offboarding?.[k] === true;
      const all = OFFBOARD_STEPS.every((k) => merged[k]);
      await tx.$executeRaw`UPDATE vendors SET offboarding = ${JSON.stringify(merged)}::jsonb, status = CASE WHEN ${all} THEN 'OFFBOARDED' ELSE status END, updated_at = now() WHERE id = ${vendorId}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      const changed = OFFBOARD_STEPS.filter((k) => merged[k] !== (cur?.offboarding?.[k] === true));
      if (changed.length) await this.note(tx, ctx.orgId, a, vendorId, all ? "offboarded" : "offboarding.step", all ? `All offboarding steps done. ${v.name} is now marked as stopped` : `Offboarding updated: ${changed.join(", ")}`);
      return { done: all, steps: merged };
    });
  }

  // ---------- dashboard and reports: every number is counted from real records
  async dashboard(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const vs = await tx.$queryRaw<V[]>`
        SELECT v.id, v.name, v.role, v.country, vendor_all_data_types(v.id, v.data_types) AS data_types, v.status, v.criticality, v.onboarding_status, v.agreement_status, v.security_review, v.service, NULL::text AS owner_name,
               (v.last_reviewed_at IS NOT NULL AND v.last_reviewed_at + (v.review_every_months || ' months')::interval < now()) AS review_over
          FROM vendors v WHERE v.organization_id = ${ctx.orgId}::uuid`;
      const [fs, cs, ss] = await Promise.all([this.findings(tx, ctx.orgId, null), this.contracts(tx, ctx.orgId, null), this.subs(tx, ctx.orgId, null)]);
      const [q] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM vendor_questionnaires WHERE organization_id = ${ctx.orgId}::uuid AND status = 'SENT' AND expires_at > now()`;
      const [ap] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM vendor_approvals WHERE organization_id = ${ctx.orgId}::uuid AND status = 'PENDING'`;
      const scored = vs.map((v) => ({ v, r: tprmScore(toInput(v, fs.filter((x) => x.vendor_id === v.id), cs.filter((x) => x.vendor_id === v.id), ss.filter((x) => x.vendor_id === v.id))) }));
      const live = scored.filter((s) => s.v.status !== "OFFBOARDED");
      const levels = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
      const open = fs.filter((f) => f.status === "OPEN" || f.status === "IN_PROGRESS");
      const activeContracts = cs.filter((c) => c.status === "ACTIVE");
      return {
        kpis: {
          total: vs.length, active: vs.filter((v) => v.status === "ACTIVE").length, pendingApprovals: vs.filter((v) => v.onboarding_status === "IN_REVIEW").length, approvalStepsWaiting: ap?.n ?? 0,
          critical: live.filter((s) => s.r.level === "CRITICAL").length, high: live.filter((s) => s.r.level === "HIGH").length, assessmentsInProgress: q?.n ?? 0,
          openFindings: open.length, overdueFindings: open.filter((f) => f.overdue).length,
          contractsExpiringSoon: activeContracts.filter((c) => c.days_left !== null && c.days_left >= 0 && c.days_left <= 60).length, contractsExpired: activeContracts.filter((c) => c.days_left !== null && c.days_left < 0).length,
          subprocessorsPending: ss.filter((s) => s.status === "PENDING").length,
        },
        riskDistribution: levels.map((l) => ({ level: l, count: live.filter((s) => s.r.level === l).length })),
        heatmap: (["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).map((c) => ({ criticality: c, cells: levels.map((l) => ({ level: l, count: live.filter((s) => s.v.criticality === c && s.r.level === l).length })) })),
        findingsBySeverity: (["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as const).map((s) => ({ severity: s, open: open.filter((f) => f.severity === s).length, closed: fs.filter((f) => f.severity === s && (f.status === "CLOSED" || f.status === "ACCEPTED")).length })),
        remediation: (["OPEN", "IN_PROGRESS", "CLOSED", "ACCEPTED"] as const).map((st) => ({ status: st, count: fs.filter((f) => f.status === st).length })),
        lifecycle: (["DRAFT", "IN_REVIEW", "APPROVED", "REJECTED"] as const).map((st) => ({ status: st, count: vs.filter((v) => v.onboarding_status === st && v.status !== "OFFBOARDED").length })).concat([{ status: "OFFBOARDED" as never, count: vs.filter((v) => v.status === "OFFBOARDED").length }]),
        expiry: activeContracts.filter((c) => c.days_left !== null && c.days_left <= 180).map((c) => ({ id: c.id, vendorId: c.vendor_id, vendor: vs.find((v) => v.id === c.vendor_id)?.name ?? "", title: c.title, kind: c.kind, expiresAt: c.expires_at, daysLeft: c.days_left })).sort((x, y) => (x.daysLeft ?? 0) - (y.daysLeft ?? 0)).slice(0, 12),
        topRisk: [...live].sort((x, y) => y.r.score - x.r.score).slice(0, 8).map((s) => ({ id: s.v.id, name: s.v.name, criticality: s.v.criticality, level: s.r.level, score: s.r.score, topFactor: [...s.r.factors].sort((p, q2) => q2.points - p.points)[0]?.label ?? "" })),
        overdue: open.filter((f) => f.overdue).slice(0, 8).map((f) => ({ id: f.id, vendorId: f.vendor_id, vendor: vs.find((v) => v.id === f.vendor_id)?.name ?? "", title: f.title, severity: f.severity, targetDate: f.target_date })),
      };
    });
  }

  async csv(ctx: OrgContext, a: Actor, what: "findings" | "contracts" | "subprocessors" | "register") {
    return this.tx(ctx.orgId, a, async (tx) => {
      const vs = await tx.$queryRaw<V[]>`SELECT v.id, v.name, v.role, v.country, vendor_all_data_types(v.id, v.data_types) AS data_types, v.status, v.criticality, v.onboarding_status, v.agreement_status, v.security_review, v.service, NULL::text AS owner_name, false AS review_over FROM vendors v WHERE v.organization_id = ${ctx.orgId}::uuid ORDER BY lower(v.name)`;
      const name = (id: string) => vs.find((v) => v.id === id)?.name ?? "";
      const [fs, cs, ss] = await Promise.all([this.findings(tx, ctx.orgId, null), this.contracts(tx, ctx.orgId, null), this.subs(tx, ctx.orgId, null)]);
      const rows: unknown[][] =
        what === "findings" ? [["Vendor", "Title", "Severity", "Status", "Owner", "Target date", "Overdue", "Root cause", "Action plan", "Closure note"], ...fs.map((f) => [name(f.vendor_id), f.title, f.severity, f.status, f.owner_name, f.target_date, f.overdue ? "yes" : "no", f.root_cause, f.action_plan, f.closure_note])]
        : what === "contracts" ? [["Vendor", "Type", "Title", "Version", "Status", "Signed", "Expires", "Days left", "Data clause", "Audit right", "Breach notice (hours)"], ...cs.map((c) => [name(c.vendor_id), c.kind, c.title, c.version, c.status, c.signed_at, c.expires_at, c.days_left, c.has_data_clause ? "yes" : "no", c.has_audit_right ? "yes" : "no", c.breach_notice_hours])]
        : what === "subprocessors" ? [["Vendor", "Sub-processor", "Service", "Country", "Data access", "Status"], ...ss.map((s) => [name(s.vendor_id), s.name, s.service, s.country, s.data_access, s.status])]
        : [["Vendor", "Role", "Country", "Status", "Criticality", "Approval", "Risk level", "Risk score", "Biggest reason"], ...vs.map((v) => { const r = tprmScore(toInput(v, fs.filter((x) => x.vendor_id === v.id), cs.filter((x) => x.vendor_id === v.id), ss.filter((x) => x.vendor_id === v.id))); return [v.name, v.role, v.country, v.status, v.criticality, v.onboarding_status, r.level, r.score, [...r.factors].sort((p, q) => q.points - p.points)[0]?.label ?? ""]; })];
      return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
    });
  }
}
void APPROVAL_STEPS; void DAY;
