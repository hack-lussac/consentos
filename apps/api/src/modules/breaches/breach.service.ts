import { createHash } from "node:crypto";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { EmailSender } from "../notifications/index.js";
import { maskEmail, type ContactProtector } from "./breach.crypto.js";
import {
  assess,
  deadlinesFor,
  draftNotice,
  requiredNotices,
  transitionProblem,
  DEADLINE_LABEL,
  NEXT,
  REGULATOR_KINDS,
  type AssessmentAnswers,
  type DeadlineKind,
  type Severity,
  type Stage,
} from "./breach.rules.js";

export interface Actor { userId: string | null; requestId?: string | null; ip?: string | null }

type IncidentRow = {
  id: string; reference: string; title: string; description: string; stage: Stage; severity: Severity;
  began_at: Date | null; aware_at: Date; contained_at: Date | null; closed_at: Date | null;
  systems: string[]; data_categories: string[]; sensitive_data: boolean; children_data: boolean;
  people_estimate: number | null; cert_in_applies: boolean; gdpr_applies: boolean; reportable: boolean | null;
  assessment: Record<string, unknown>; assessment_reasons: string; root_cause: string; lessons_learned: string;
  mitigation: string; contact_details: string; owner_user_id: string | null; owner_name: string | null;
  created_by: string | null; created_at: Date; updated_at: Date; org_name: string;
};
type DeadlineRow = { kind: DeadlineKind; due_at: Date; met_at: Date | null; waived: boolean; extended_to: Date | null; extension_reason: string | null };
type NoticeRow = {
  id: string; kind: DeadlineKind; subject: string; body: string; status: "DRAFT" | "APPROVED" | "SENDING" | "SENT"; version: number;
  created_by: string | null; updated_by: string | null; approved_by: string | null; approved_at: Date | null; sent_at: Date | null; reference: string | null;
  updated_at: Date; updated_by_name: string | null; approved_by_name: string | null;
};

export interface CreateInput {
  title: string; description?: string; beganAt?: string | null; awareAt: string; systems?: string[]; dataCategories?: string[];
  peopleEstimate?: number | null; sensitiveData?: boolean; childrenData?: boolean; certInApplies?: boolean; gdprApplies?: boolean;
  ownerUserId?: string | null; contactDetails?: string;
}
export interface UpdateInput {
  title?: string; description?: string; beganAt?: string | null; awareAt?: string; awareAtReason?: string; systems?: string[];
  dataCategories?: string[]; peopleEstimate?: number | null; sensitiveData?: boolean; childrenData?: boolean; certInApplies?: boolean;
  gdprApplies?: boolean; ownerUserId?: string | null; rootCause?: string; lessonsLearned?: string; mitigation?: string; contactDetails?: string;
}

const OPEN: Stage[] = ["REPORTED", "ASSESSING", "CONTAINING", "NOTIFYING", "REMEDIATING"];
const MAX_EVIDENCE = 10 * 1024 * 1024;
const date = (s: string | null | undefined, field: string): Date | null => {
  if (s === null || s === undefined || s === "") return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new BadRequestError(`${field} is not a valid date.`);
  if (d.getTime() > Date.now() + 5 * 60_000) throw new BadRequestError(`${field} can't be in the future.`);
  return d;
};
const clean = (xs: string[] | undefined) => [...new Set((xs ?? []).map((x) => x.trim()).filter(Boolean))].slice(0, 50);

/**
 * Personal data breach management. Every method runs in one tenant transaction (row-level security),
 * writes an entry to the incident timeline and the organization's hash-chained audit log, and queues
 * webhooks for subscribed endpoints.
 */
export class BreachService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly email: EmailSender,
    private readonly contacts: ContactProtector,
    private readonly opts: { publicWebUrl?: string } = {},
  ) {}

  private tx<T>(orgId: string, actor: Actor, fn: (tx: TenantTx) => Promise<T>) {
    return withTenant(this.db, { organizationId: orgId, userId: actor.userId }, fn);
  }

  private async log(tx: TenantTx, orgId: string, actor: Actor, incidentId: string, action: string, detail: Record<string, unknown> = {}) {
    await tx.$executeRaw`INSERT INTO breach_events (organization_id, incident_id, action, detail, actor_user_id)
      VALUES (${orgId}::uuid, ${incidentId}::uuid, ${action}, ${JSON.stringify(detail)}::jsonb, ${actor.userId}::uuid)`;
    await this.audit.record(tx, {
      organizationId: orgId, actorUserId: actor.userId, actorType: actor.userId ? "user" : "system",
      action: `breach.${action}`, resourceType: "breach_incident", resourceId: incidentId,
      requestId: actor.requestId ?? null, sourceIp: actor.ip ?? null, metadata: detail,
    });
  }

  private async webhook(tx: TenantTx, orgId: string, event: "breach.created" | "breach.updated" | "breach.notified", payload: Record<string, unknown>) {
    const endpoints = await tx.webhookEndpoint.findMany({ where: { organizationId: orgId, isActive: true, events: { has: event } }, select: { id: true } });
    if (endpoints.length) {
      await tx.webhookDelivery.createMany({
        data: endpoints.map((e) => ({ organizationId: orgId, endpointId: e.id, eventType: event, payload: { ...payload, occurredAt: new Date().toISOString() } })),
      });
    }
  }

  private async incident(tx: TenantTx, orgId: string, id: string): Promise<IncidentRow> {
    const rows = await tx.$queryRaw<IncidentRow[]>`
      SELECT i.*, o.name AS org_name, u.display_name AS owner_name
      FROM breach_incidents i JOIN organizations o ON o.id = i.organization_id
      LEFT JOIN users u ON u.id = i.owner_user_id
      WHERE i.organization_id = ${orgId}::uuid AND i.id = ${id}::uuid`;
    if (!rows[0]) throw new NotFoundError();
    return rows[0];
  }

  private async assertMember(tx: TenantTx, orgId: string, userId: string | null | undefined) {
    if (!userId) return;
    const m = await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM memberships WHERE organization_id = ${orgId}::uuid AND user_id = ${userId}::uuid AND status = 'active'`;
    if (!m.length) throw new BadRequestError("The owner must be an active member of this organization.");
  }

  // ------------------------------------------------------------------------------------ register
  async list(orgId: string, actor: Actor, q: { scope?: "open" | "closed" | "all" }) {
    return this.tx(orgId, actor, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT i.id, i.reference, i.title, i.stage, i.severity, i.aware_at AS "awareAt", i.people_estimate AS "peopleEstimate",
             i.reportable, i.closed_at AS "closedAt", u.display_name AS "ownerName",
             (SELECT min(COALESCE(d.extended_to, d.due_at)) FROM breach_deadlines d WHERE d.incident_id = i.id AND d.met_at IS NULL AND NOT d.waived) AS "nextDueAt",
             (SELECT count(*)::int FROM breach_deadlines d WHERE d.incident_id = i.id AND d.met_at IS NULL AND NOT d.waived AND COALESCE(d.extended_to, d.due_at) < now()) AS "overdue",
             (SELECT count(*)::int FROM breach_affected_people p WHERE p.incident_id = i.id) AS "people"
      FROM breach_incidents i LEFT JOIN users u ON u.id = i.owner_user_id
      WHERE i.organization_id = ${orgId}::uuid
        AND (${q.scope ?? "all"} = 'all' OR (${q.scope ?? "all"} = 'open') = (i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE')))
      ORDER BY (i.stage IN ('CLOSED', 'NOT_REPORTABLE')), i.aware_at DESC
      LIMIT 500`);
  }

  async summary(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, async (tx) => {
      const [s] = await tx.$queryRaw<{ open: number; overdue: number }[]>`
        SELECT count(*) FILTER (WHERE i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE'))::int AS open,
               (SELECT count(*)::int FROM breach_deadlines d JOIN breach_incidents x ON x.id = d.incident_id
                 WHERE d.organization_id = ${orgId}::uuid AND d.met_at IS NULL AND NOT d.waived
                   AND x.stage NOT IN ('CLOSED', 'NOT_REPORTABLE') AND COALESCE(d.extended_to, d.due_at) < now()) AS overdue
        FROM breach_incidents i WHERE i.organization_id = ${orgId}::uuid`;
      const next = await tx.$queryRaw<{ id: string; reference: string; title: string; kind: DeadlineKind; dueAt: Date }[]>`
        SELECT i.id, i.reference, i.title, d.kind, COALESCE(d.extended_to, d.due_at) AS "dueAt"
        FROM breach_deadlines d JOIN breach_incidents i ON i.id = d.incident_id
        WHERE d.organization_id = ${orgId}::uuid AND d.met_at IS NULL AND NOT d.waived AND i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE')
        ORDER BY COALESCE(d.extended_to, d.due_at) LIMIT 1`;
      return { open: s?.open ?? 0, overdue: s?.overdue ?? 0, next: next[0] ? { ...next[0], label: DEADLINE_LABEL[next[0].kind] } : null };
    });
  }

  async create(orgId: string, actor: Actor, input: CreateInput) {
    const awareAt = date(input.awareAt, "Became aware at")!;
    const beganAt = date(input.beganAt, "Began at");
    if (beganAt && beganAt > awareAt) throw new BadRequestError("The breach can't begin after you became aware of it.");
    return this.tx(orgId, actor, async (tx) => {
      await this.assertMember(tx, orgId, input.ownerUserId ?? actor.userId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"breach-ref:" + orgId}, 0))`;
      const year = new Date().getUTCFullYear();
      const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_incidents WHERE organization_id = ${orgId}::uuid AND reference LIKE ${`BR-${year}-%`}`;
      const reference = `BR-${year}-${String((c?.n ?? 0) + 1).padStart(4, "0")}`;
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO breach_incidents (organization_id, reference, title, description, began_at, aware_at, systems, data_categories,
          people_estimate, sensitive_data, children_data, cert_in_applies, gdpr_applies, owner_user_id, created_by, contact_details)
        VALUES (${orgId}::uuid, ${reference}, ${input.title.trim()}, ${input.description?.trim() ?? ""}, ${beganAt}, ${awareAt},
          ${JSON.stringify(clean(input.systems))}::jsonb, ${JSON.stringify(clean(input.dataCategories))}::jsonb,
          ${input.peopleEstimate ?? null}, ${input.sensitiveData ?? false}, ${input.childrenData ?? false},
          ${input.certInApplies ?? false}, ${input.gdprApplies ?? false}, ${(input.ownerUserId ?? actor.userId) ?? null}::uuid,
          ${actor.userId}::uuid, ${input.contactDetails?.trim() ?? ""})
        RETURNING id`;
      const id = row!.id;
      for (const d of deadlinesFor(awareAt, { certIn: input.certInApplies ?? false, gdpr: input.gdprApplies ?? false })) {
        await tx.$executeRaw`INSERT INTO breach_deadlines (organization_id, incident_id, kind, due_at) VALUES (${orgId}::uuid, ${id}::uuid, ${d.kind}, ${d.dueAt})`;
      }
      await this.log(tx, orgId, actor, id, "created", { reference, awareAt: awareAt.toISOString() });
      await this.webhook(tx, orgId, "breach.created", { breachId: id, reference, stage: "REPORTED" });
      return { id, reference };
    });
  }

  async get(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      const i = await this.incident(tx, orgId, id);
      const deadlines = await tx.$queryRaw<DeadlineRow[]>`SELECT kind, due_at, met_at, waived, extended_to, extension_reason FROM breach_deadlines WHERE incident_id = ${id}::uuid ORDER BY due_at`;
      const notices = await tx.$queryRaw<NoticeRow[]>`
        SELECT n.*, uu.display_name AS updated_by_name, ua.display_name AS approved_by_name
        FROM breach_notices n LEFT JOIN users uu ON uu.id = n.updated_by LEFT JOIN users ua ON ua.id = n.approved_by
        WHERE n.incident_id = ${id}::uuid ORDER BY n.created_at`;
      const [people] = await tx.$queryRaw<{ total: number; sent: number; failed: number; pending: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE notice_status = 'SENT')::int AS sent,
               count(*) FILTER (WHERE notice_status = 'FAILED')::int AS failed, count(*) FILTER (WHERE notice_status = 'PENDING')::int AS pending
        FROM breach_affected_people WHERE incident_id = ${id}::uuid`;
      const events = await tx.$queryRaw<{ id: string; action: string; detail: Record<string, unknown>; createdAt: Date; actorName: string | null }[]>`
        SELECT e.id, e.action, e.detail, e.created_at AS "createdAt", u.display_name AS "actorName"
        FROM breach_events e LEFT JOIN users u ON u.id = e.actor_user_id
        WHERE e.incident_id = ${id}::uuid ORDER BY e.created_at, e.id LIMIT 500`;
      const evidence = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT ev.id, ev.file_name AS "fileName", ev.content_type AS "contentType", ev.size_bytes AS "size", ev.sha256, ev.description,
               ev.created_at AS "createdAt", u.display_name AS "addedBy"
        FROM breach_evidence ev LEFT JOIN users u ON u.id = ev.added_by WHERE ev.incident_id = ${id}::uuid ORDER BY ev.created_at`;
      const result = assessFromRow(i);
      const required = i.reportable ? requiredNotices({ certInApplies: i.cert_in_applies, gdprApplies: i.gdpr_applies, gdprNotifyAuthority: result?.gdprNotifyAuthority ?? i.gdpr_applies, hasPeople: (people?.total ?? 0) > 0 }) : [];
      return {
        id: i.id, reference: i.reference, title: i.title, description: i.description, stage: i.stage, severity: i.severity,
        beganAt: i.began_at, awareAt: i.aware_at, containedAt: i.contained_at, closedAt: i.closed_at,
        systems: i.systems, dataCategories: i.data_categories, sensitiveData: i.sensitive_data, childrenData: i.children_data,
        peopleEstimate: i.people_estimate, certInApplies: i.cert_in_applies, gdprApplies: i.gdpr_applies, reportable: i.reportable,
        assessment: i.assessment, assessmentReasons: i.assessment_reasons, rootCause: i.root_cause, lessonsLearned: i.lessons_learned,
        mitigation: i.mitigation, contactDetails: i.contact_details, ownerUserId: i.owner_user_id, ownerName: i.owner_name,
        createdAt: i.created_at, updatedAt: i.updated_at,
        deadlines: deadlines.map((d) => ({ kind: d.kind, label: DEADLINE_LABEL[d.kind], dueAt: d.extended_to ?? d.due_at, originalDueAt: d.due_at, metAt: d.met_at, waived: d.waived, extensionReason: d.extension_reason })),
        notices: notices.map((n) => ({ id: n.id, kind: n.kind, label: DEADLINE_LABEL[n.kind], subject: n.subject, body: n.body, status: n.status, version: n.version, updatedBy: n.updated_by, updatedByName: n.updated_by_name, approvedByName: n.approved_by_name, approvedAt: n.approved_at, sentAt: n.sent_at, reference: n.reference, updatedAt: n.updated_at })),
        requiredNotices: required.map((k) => ({ kind: k, label: DEADLINE_LABEL[k] })),
        people: people ?? { total: 0, sent: 0, failed: 0, pending: 0 },
        evidence, events,
        nextStages: nextStagesFor(i.stage),
      };
    });
  }

  async update(orgId: string, actor: Actor, id: string, input: UpdateInput) {
    return this.tx(orgId, actor, async (tx) => {
      const i = await this.incident(tx, orgId, id);
      if (i.stage === "CLOSED") throw new ConflictError("This breach is closed.");
      if (input.ownerUserId) await this.assertMember(tx, orgId, input.ownerUserId);
      const changed: string[] = [];
      const set = <T>(field: string, value: T | undefined, current: unknown) => {
        if (value === undefined) return current as T;
        if (JSON.stringify(value) !== JSON.stringify(current)) changed.push(field);
        return value;
      };
      const awareAt = input.awareAt !== undefined ? date(input.awareAt, "Became aware at")! : i.aware_at;
      const awareMoved = awareAt.getTime() !== new Date(i.aware_at).getTime();
      if (awareMoved) {
        const [sent] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_notices WHERE incident_id = ${id}::uuid AND status = 'SENT'`;
        if ((sent?.n ?? 0) > 0 && (input.awareAtReason ?? "").trim().length < 10) throw new BadRequestError("Notices were already sent. Give a reason (10 characters or more) for changing when you became aware.");
        changed.push("awareAt");
      }
      const beganAt = input.beganAt !== undefined ? date(input.beganAt, "Began at") : i.began_at;
      if (beganAt && beganAt > awareAt) throw new BadRequestError("The breach can't begin after you became aware of it.");
      if (input.beganAt !== undefined && String(beganAt?.getTime()) !== String(i.began_at ? new Date(i.began_at).getTime() : undefined)) changed.push("beganAt");
      const v = {
        title: set("title", input.title?.trim(), i.title), description: set("description", input.description?.trim(), i.description),
        systems: set("systems", input.systems ? clean(input.systems) : undefined, i.systems),
        dataCategories: set("dataCategories", input.dataCategories ? clean(input.dataCategories) : undefined, i.data_categories),
        peopleEstimate: set("peopleEstimate", input.peopleEstimate, i.people_estimate),
        sensitiveData: set("sensitiveData", input.sensitiveData, i.sensitive_data), childrenData: set("childrenData", input.childrenData, i.children_data),
        certIn: set("certInApplies", input.certInApplies, i.cert_in_applies), gdpr: set("gdprApplies", input.gdprApplies, i.gdpr_applies),
        owner: set("ownerUserId", input.ownerUserId, i.owner_user_id), rootCause: set("rootCause", input.rootCause?.trim(), i.root_cause),
        lessons: set("lessonsLearned", input.lessonsLearned?.trim(), i.lessons_learned), mitigation: set("mitigation", input.mitigation?.trim(), i.mitigation),
        contact: set("contactDetails", input.contactDetails?.trim(), i.contact_details),
      };
      if (!changed.length) return { changed };
      await tx.$executeRaw`
        UPDATE breach_incidents SET title = ${v.title}, description = ${v.description}, began_at = ${beganAt}, aware_at = ${awareAt},
          systems = ${JSON.stringify(v.systems)}::jsonb, data_categories = ${JSON.stringify(v.dataCategories)}::jsonb,
          people_estimate = ${v.peopleEstimate}, sensitive_data = ${v.sensitiveData}, children_data = ${v.childrenData},
          cert_in_applies = ${v.certIn}, gdpr_applies = ${v.gdpr}, owner_user_id = ${v.owner}::uuid, root_cause = ${v.rootCause},
          lessons_learned = ${v.lessons}, mitigation = ${v.mitigation}, contact_details = ${v.contact}, updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      // Deadlines follow "aware at" and the CERT-In / GDPR switches; met ones stay as they were.
      const wanted = deadlinesFor(awareAt, { certIn: v.certIn, gdpr: v.gdpr });
      for (const d of wanted) {
        await tx.$executeRaw`
          INSERT INTO breach_deadlines (organization_id, incident_id, kind, due_at, waived)
          VALUES (${orgId}::uuid, ${id}::uuid, ${d.kind}, ${d.dueAt}, ${i.stage === "NOT_REPORTABLE"})
          ON CONFLICT (incident_id, kind) DO UPDATE SET due_at = CASE WHEN breach_deadlines.met_at IS NULL THEN EXCLUDED.due_at ELSE breach_deadlines.due_at END,
            waived = CASE WHEN breach_deadlines.met_at IS NULL AND ${i.stage !== "NOT_REPORTABLE"} THEN false ELSE breach_deadlines.waived END`;
      }
      const kinds = wanted.map((d) => d.kind);
      await tx.$executeRaw`UPDATE breach_deadlines SET waived = true WHERE incident_id = ${id}::uuid AND met_at IS NULL AND NOT (kind = ANY(${kinds}::text[]))`;
      // Re-run the stored assessment so the GDPR decision follows the GDPR switch.
      const stored = i.assessment as Partial<AssessmentAnswers>;
      if (i.reportable !== null && typeof stored.personalData === "boolean" && stored.impact) {
        const r = assess(stored as AssessmentAnswers, v.gdpr);
        await tx.$executeRaw`UPDATE breach_incidents SET assessment = jsonb_set(assessment, '{result}', ${JSON.stringify(r)}::jsonb) WHERE id = ${id}::uuid`;
        if (v.gdpr && i.stage !== "NOT_REPORTABLE") await tx.$executeRaw`UPDATE breach_deadlines SET waived = ${!r.gdprNotifyAuthority} WHERE incident_id = ${id}::uuid AND kind = 'GDPR_SA' AND met_at IS NULL`;
      }
      await this.log(tx, orgId, actor, id, "updated", { fields: changed, ...(awareMoved ? { awareAtFrom: new Date(i.aware_at).toISOString(), awareAtTo: awareAt.toISOString(), reason: input.awareAtReason ?? "" } : {}) });
      return { changed };
    });
  }

  // ------------------------------------------------------------------------------------ assessment and stages
  async saveAssessment(orgId: string, actor: Actor, id: string, answers: AssessmentAnswers & { reasons?: string }) {
    return this.tx(orgId, actor, async (tx) => {
      const i = await this.incident(tx, orgId, id);
      if (i.stage === "CLOSED") throw new ConflictError("This breach is closed.");
      const r = assess(answers, i.gdpr_applies);
      const reasons = [...r.reasons, ...(answers.reasons?.trim() ? [`Assessor's note: ${answers.reasons.trim()}`] : [])].join("\n");
      const stage: Stage = i.stage === "REPORTED" ? "ASSESSING" : i.stage;
      await tx.$executeRaw`
        UPDATE breach_incidents SET reportable = ${r.reportable}, severity = ${r.severity}, assessment = ${JSON.stringify({ ...answers, result: r })}::jsonb,
          assessment_reasons = ${reasons}, sensitive_data = ${answers.sensitiveData}, children_data = ${answers.childrenData},
          people_estimate = COALESCE(${answers.peopleEstimate}, people_estimate), stage = ${stage}, updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      if (i.gdpr_applies) await tx.$executeRaw`UPDATE breach_deadlines SET waived = ${!r.gdprNotifyAuthority} WHERE incident_id = ${id}::uuid AND kind = 'GDPR_SA' AND met_at IS NULL`;
      await this.log(tx, orgId, actor, id, "assessed", { reportable: r.reportable, severity: r.severity, gdprNotifyAuthority: r.gdprNotifyAuthority });
      if (stage !== i.stage) await this.log(tx, orgId, actor, id, "stage_changed", { from: i.stage, to: stage });
      return r;
    });
  }

  async transition(orgId: string, actor: Actor, id: string, to: Stage, note?: string) {
    return this.tx(orgId, actor, async (tx) => {
      const i = await this.incident(tx, orgId, id);
      const sent = await tx.$queryRaw<{ kind: DeadlineKind }[]>`SELECT kind FROM breach_notices WHERE incident_id = ${id}::uuid AND status = 'SENT'`;
      const [p] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_affected_people WHERE incident_id = ${id}::uuid`;
      const r = assessFromRow(i);
      const required = requiredNotices({ certInApplies: i.cert_in_applies, gdprApplies: i.gdpr_applies, gdprNotifyAuthority: r?.gdprNotifyAuthority ?? i.gdpr_applies, hasPeople: (p?.n ?? 0) > 0 });
      const problem = transitionProblem(i.stage, to, { reportable: i.reportable, requiredNotices: required, sentNotices: sent.map((s) => s.kind), hasPeople: (p?.n ?? 0) > 0, rootCause: i.root_cause });
      if (problem) throw new ConflictError(problem);
      if (to === "CLOSED") {
        const [open] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_actions WHERE organization_id = ${orgId}::uuid AND incident_id = ${id}::uuid AND status = 'OPEN'`;
        if (open?.n) throw new ConflictError(`${open.n} response ${open.n === 1 ? "action is" : "actions are"} still open. Finish ${open.n === 1 ? "it" : "them"} or mark ${open.n === 1 ? "it" : "them"} not needed before closing.`);
      }
      await tx.$executeRaw`
        UPDATE breach_incidents SET stage = ${to},
          contained_at = CASE WHEN ${to} = 'NOTIFYING' AND contained_at IS NULL THEN now() ELSE contained_at END,
          closed_at = CASE WHEN ${to} IN ('CLOSED', 'NOT_REPORTABLE') THEN now() WHEN ${to} = 'ASSESSING' THEN NULL ELSE closed_at END,
          updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      if (to === "NOT_REPORTABLE") await tx.$executeRaw`UPDATE breach_deadlines SET waived = true WHERE incident_id = ${id}::uuid AND met_at IS NULL`;
      if (to === "ASSESSING" && i.stage === "NOT_REPORTABLE") await tx.$executeRaw`UPDATE breach_deadlines SET waived = false WHERE incident_id = ${id}::uuid AND met_at IS NULL`;
      await this.log(tx, orgId, actor, id, "stage_changed", { from: i.stage, to, ...(note?.trim() ? { note: note.trim() } : {}) });
      await this.webhook(tx, orgId, "breach.updated", { breachId: id, reference: i.reference, stage: to });
      return { stage: to };
    });
  }

  async extendDeadline(orgId: string, actor: Actor, id: string, kind: DeadlineKind, input: { extendedTo: string; reason: string }) {
    const to = new Date(input.extendedTo);
    if (Number.isNaN(to.getTime())) throw new BadRequestError("The new due date is not valid.");
    return this.tx(orgId, actor, async (tx) => {
      const i = await this.incident(tx, orgId, id);
      const [d] = await tx.$queryRaw<DeadlineRow[]>`SELECT kind, due_at, met_at, waived, extended_to, extension_reason FROM breach_deadlines WHERE incident_id = ${id}::uuid AND kind = ${kind}`;
      if (!d) throw new NotFoundError();
      if (d.met_at) throw new ConflictError("This deadline was already met.");
      if (to <= new Date(d.extended_to ?? d.due_at)) throw new BadRequestError("The new due date must be later than the current one.");
      await tx.$executeRaw`UPDATE breach_deadlines SET extended_to = ${to}, extension_reason = ${input.reason.trim()}, last_reminder = NULL WHERE incident_id = ${id}::uuid AND kind = ${kind}`;
      await this.log(tx, orgId, actor, id, "deadline_extended", { kind, from: new Date(d.extended_to ?? d.due_at).toISOString(), to: to.toISOString(), reason: input.reason.trim(), reference: i.reference });
      return { kind, dueAt: to };
    });
  }

  // ------------------------------------------------------------------------------------ affected people
  async listPeople(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      await this.incident(tx, orgId, id);
      const rows = await tx.$queryRaw<{ id: string; name: string | null; email: string | null; source: string; notice_status: string; sent_at: Date | null; attempts: number; last_error: string | null; contact_removed_at: Date | null }[]>`
        SELECT id, name, email, source, notice_status, sent_at, attempts, last_error, contact_removed_at
        FROM breach_affected_people WHERE incident_id = ${id}::uuid ORDER BY created_at LIMIT 5000`;
      return rows.map((r) => ({
        id: r.id, name: this.contacts.open(r.name), email: maskEmail(this.contacts.open(r.email)), source: r.source, status: r.notice_status,
        sentAt: r.sent_at, attempts: r.attempts, lastError: r.last_error, contactRemoved: Boolean(r.contact_removed_at),
      }));
    });
  }

  async addPeople(orgId: string, actor: Actor, id: string, people: { name?: string; email: string }[], source: "UPLOAD" | "MANUAL" | "PRIVACY_REQUESTS") {
    if (people.length > 5000) throw new BadRequestError("Add at most 5,000 people at a time.");
    return this.tx(orgId, actor, async (tx) => {
      const i = await this.incident(tx, orgId, id);
      if (i.stage === "CLOSED" || i.stage === "NOT_REPORTABLE") throw new ConflictError("This breach is closed.");
      let added = 0, skipped = 0;
      for (const p of people) {
        const email = p.email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) { skipped++; continue; }
        const n = await tx.$executeRaw`
          INSERT INTO breach_affected_people (organization_id, incident_id, subject_hash, name, email, source)
          VALUES (${orgId}::uuid, ${id}::uuid, ${this.contacts.fingerprint(orgId, email)}, ${p.name?.trim() ? this.contacts.seal(p.name.trim().slice(0, 200)) : null},
            ${this.contacts.seal(email)}, ${source})
          ON CONFLICT (incident_id, subject_hash) DO NOTHING`;
        if (n) added++; else skipped++;
      }
      await this.log(tx, orgId, actor, id, "people_added", { source, added, skipped });
      return { added, skipped };
    });
  }

  /** People who made privacy requests since a date: ANTIMORA's own records with a contact address. */
  async importFromRequests(orgId: string, actor: Actor, id: string, since: string) {
    const from = date(since, "Since");
    if (!from) throw new BadRequestError("Choose a start date.");
    const rows = await this.tx(orgId, actor, (tx) => tx.$queryRaw<{ name: string; email: string }[]>`
      SELECT DISTINCT ON (lower(subject_email::text)) subject_name AS name, subject_email::text AS email
      FROM privacy_requests WHERE organization_id = ${orgId}::uuid AND created_at >= ${from} AND subject_email IS NOT NULL
      ORDER BY lower(subject_email::text), created_at DESC LIMIT 5000`);
    const r = await this.addPeople(orgId, actor, id, rows, "PRIVACY_REQUESTS");
    return { ...r, found: rows.length };
  }

  async removePerson(orgId: string, actor: Actor, id: string, personId: string) {
    return this.tx(orgId, actor, async (tx) => {
      await this.incident(tx, orgId, id);
      const n = await tx.$executeRaw`UPDATE breach_affected_people SET notice_status = 'SKIPPED', name = NULL, email = NULL, contact_removed_at = now()
        WHERE incident_id = ${id}::uuid AND id = ${personId}::uuid AND notice_status <> 'SENT'`;
      if (!n) throw new ConflictError("This person was already notified or does not exist.");
      await this.log(tx, orgId, actor, id, "person_removed", { personId });
      return { removed: true };
    });
  }

  // ------------------------------------------------------------------------------------ notices
  async generateNotice(orgId: string, actor: Actor, id: string, kind: DeadlineKind) {
    return this.tx(orgId, actor, async (tx) => {
      const i = await this.incident(tx, orgId, id);
      if (i.reportable !== true) throw new ConflictError("Assess the breach as reportable before drafting notices.");
      const [existing] = await tx.$queryRaw<{ id: string; status: string }[]>`SELECT id, status FROM breach_notices WHERE incident_id = ${id}::uuid AND kind = ${kind}`;
      if (existing && (existing.status === "SENT" || existing.status === "SENDING")) throw new ConflictError("This notice was already sent.");
      const d = draftNotice(kind, {
        orgName: i.org_name, reference: i.reference, title: i.title, description: i.description, beganAt: i.began_at, awareAt: i.aware_at,
        containedAt: i.contained_at, systems: i.systems, dataCategories: i.data_categories, peopleEstimate: i.people_estimate,
        severity: i.severity, mitigation: i.mitigation, rootCause: i.root_cause, contactDetails: i.contact_details,
      });
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO breach_notices (organization_id, incident_id, kind, subject, body, created_by, updated_by)
        VALUES (${orgId}::uuid, ${id}::uuid, ${kind}, ${d.subject}, ${d.body}, ${actor.userId}::uuid, ${actor.userId}::uuid)
        ON CONFLICT (incident_id, kind) DO UPDATE SET subject = EXCLUDED.subject, body = EXCLUDED.body, status = 'DRAFT',
          version = breach_notices.version + 1, updated_by = EXCLUDED.updated_by, approved_by = NULL, approved_at = NULL, updated_at = now()
        RETURNING id`;
      await this.log(tx, orgId, actor, id, "notice_drafted", { kind, noticeId: row!.id });
      return { id: row!.id };
    });
  }

  async editNotice(orgId: string, actor: Actor, id: string, noticeId: string, input: { subject: string; body: string }) {
    return this.tx(orgId, actor, async (tx) => {
      await this.incident(tx, orgId, id);
      const n = await tx.$executeRaw`
        UPDATE breach_notices SET subject = ${input.subject.trim()}, body = ${input.body}, status = 'DRAFT', version = version + 1,
          updated_by = ${actor.userId}::uuid, approved_by = NULL, approved_at = NULL, updated_at = now()
        WHERE incident_id = ${id}::uuid AND id = ${noticeId}::uuid AND status IN ('DRAFT', 'APPROVED')`;
      if (!n) throw new ConflictError("Only unsent notices can be edited.");
      await this.log(tx, orgId, actor, id, "notice_edited", { noticeId });
      return { status: "DRAFT" };
    });
  }

  /** Four-eyes: the approver must not be the last person who wrote the notice, unless they are the only manager. */
  async approveNotice(orgId: string, actor: Actor, id: string, noticeId: string) {
    return this.tx(orgId, actor, async (tx) => {
      await this.incident(tx, orgId, id);
      const [n] = await tx.$queryRaw<{ status: string; updated_by: string | null; kind: DeadlineKind }[]>`SELECT status, updated_by, kind FROM breach_notices WHERE incident_id = ${id}::uuid AND id = ${noticeId}::uuid`;
      if (!n) throw new NotFoundError();
      if (n.status !== "DRAFT") throw new ConflictError(n.status === "APPROVED" ? "This notice is already approved." : "This notice was already sent.");
      let soleManager = false;
      if (n.updated_by && n.updated_by === actor.userId) {
        const [m] = await tx.$queryRaw<{ n: number }[]>`
          SELECT count(DISTINCT m.user_id)::int AS n FROM memberships m
          JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
          WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage'`;
        soleManager = (m?.n ?? 0) <= 1;
        if (!soleManager) throw new ForbiddenError("Another manager must approve a notice you wrote (four-eyes rule).");
      }
      await tx.$executeRaw`UPDATE breach_notices SET status = 'APPROVED', approved_by = ${actor.userId}::uuid, approved_at = now(), updated_at = now() WHERE id = ${noticeId}::uuid`;
      await this.log(tx, orgId, actor, id, "notice_approved", { noticeId, kind: n.kind, ...(soleManager ? { soleManager: true } : {}) });
      return { status: "APPROVED", soleManager };
    });
  }

  /**
   * Regulator notices: ANTIMORA does not file with the regulator; record the reference and the time it was
   * submitted. People's notice: emails every pending person (first 200 now, the rest by the worker).
   */
  async sendNotice(orgId: string, actor: Actor, id: string, noticeId: string, input: { reference?: string; sentAt?: string }) {
    const result = await this.tx(orgId, actor, async (tx) => {
      const i = await this.incident(tx, orgId, id);
      const [n] = await tx.$queryRaw<{ status: string; kind: DeadlineKind }[]>`SELECT status, kind FROM breach_notices WHERE incident_id = ${id}::uuid AND id = ${noticeId}::uuid`;
      if (!n) throw new NotFoundError();
      if (n.status !== "APPROVED") throw new ConflictError(n.status === "DRAFT" ? "Approve the notice before sending it." : "This notice was already sent.");
      if (REGULATOR_KINDS.includes(n.kind)) {
        const ref = (input.reference ?? "").trim();
        if (ref.length < 2) throw new BadRequestError("Enter the reference or acknowledgement number you received when filing.");
        const at = date(input.sentAt, "Submitted at") ?? new Date();
        await tx.$executeRaw`UPDATE breach_notices SET status = 'SENT', sent_at = ${at}, reference = ${ref}, updated_at = now() WHERE id = ${noticeId}::uuid`;
        await tx.$executeRaw`UPDATE breach_deadlines SET met_at = ${at} WHERE incident_id = ${id}::uuid AND kind = ${n.kind} AND met_at IS NULL`;
        await this.log(tx, orgId, actor, id, "notice_sent", { kind: n.kind, reference: ref, sentAt: at.toISOString() });
        await this.webhook(tx, orgId, "breach.notified", { breachId: id, reference: i.reference, notice: n.kind });
        return { status: "SENT" as const, people: false };
      }
      const [p] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_affected_people WHERE incident_id = ${id}::uuid AND notice_status IN ('PENDING', 'FAILED')`;
      if (!p?.n) throw new ConflictError("Add the affected people before sending their notice.");
      await tx.$executeRaw`UPDATE breach_notices SET status = 'SENDING', updated_at = now() WHERE id = ${noticeId}::uuid`;
      await this.log(tx, orgId, actor, id, "notice_sending", { kind: n.kind, people: p.n });
      return { status: "SENDING" as const, people: true };
    });
    if (result.people) {
      const d = await this.deliverPeopleNotices(orgId, id, 200);
      return { status: d.finished ? "SENT" : "SENDING", sent: d.sent, failed: d.failed, remaining: d.remaining };
    }
    return { status: result.status };
  }

  /** Emails up to `limit` people for one incident's SENDING people notice. Used by the API and the worker. */
  async deliverPeopleNotices(orgId: string, incidentId: string, limit = 200) {
    const system: Actor = { userId: null };
    const batch = await this.tx(orgId, system, async (tx) => {
      const [n] = await tx.$queryRaw<{ id: string; subject: string; body: string; org_name: string }[]>`
        SELECT n.id, n.subject, n.body, o.name AS org_name FROM breach_notices n JOIN organizations o ON o.id = n.organization_id
        WHERE n.incident_id = ${incidentId}::uuid AND n.kind = 'PEOPLE' AND n.status = 'SENDING'`;
      if (!n) return null;
      const people = await tx.$queryRaw<{ id: string; name: string | null; email: string | null; attempts: number }[]>`
        SELECT id, name, email, attempts FROM breach_affected_people
        WHERE incident_id = ${incidentId}::uuid AND (notice_status = 'PENDING' OR (notice_status = 'FAILED' AND attempts < 3)) AND email IS NOT NULL
        ORDER BY created_at LIMIT ${limit}`;
      return { notice: n, people };
    });
    if (!batch) return { sent: 0, failed: 0, remaining: 0, finished: true };
    let sent = 0, failed = 0;
    for (const p of batch.people) {
      const to = this.contacts.open(p.email);
      let error: string | null = to ? null : "Contact details could not be read.";
      if (to) {
        try {
          await this.email.send({ template: "breach_notice", to, data: { name: this.contacts.open(p.name) ?? "", orgName: batch.notice.org_name, subject: batch.notice.subject, body: batch.notice.body } });
        } catch (e) {
          error = e instanceof Error ? e.message.slice(0, 300) : "Email could not be sent.";
        }
      }
      await this.tx(orgId, system, (tx) => error
        ? tx.$executeRaw`UPDATE breach_affected_people SET notice_status = 'FAILED', attempts = attempts + 1, last_error = ${error} WHERE id = ${p.id}::uuid`
        : tx.$executeRaw`UPDATE breach_affected_people SET notice_status = 'SENT', sent_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = ${p.id}::uuid`);
      if (error) failed++; else sent++;
    }
    return this.tx(orgId, system, async (tx) => {
      const [r] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_affected_people
        WHERE incident_id = ${incidentId}::uuid AND email IS NOT NULL AND (notice_status = 'PENDING' OR (notice_status = 'FAILED' AND attempts < 3))`;
      const remaining = r?.n ?? 0;
      if (!remaining) {
        await tx.$executeRaw`UPDATE breach_notices SET status = 'SENT', sent_at = now(), updated_at = now() WHERE incident_id = ${incidentId}::uuid AND kind = 'PEOPLE' AND status = 'SENDING'`;
        await tx.$executeRaw`UPDATE breach_deadlines SET met_at = now() WHERE incident_id = ${incidentId}::uuid AND kind = 'PEOPLE' AND met_at IS NULL`;
      }
      if (sent || failed || !remaining) {
        await this.log(tx, orgId, system, incidentId, remaining ? "people_notified" : "notice_sent", { kind: "PEOPLE", sent, failed, remaining });
        if (!remaining) await this.webhook(tx, orgId, "breach.notified", { breachId: incidentId, notice: "PEOPLE" });
      }
      return { sent, failed, remaining, finished: !remaining };
    });
  }

  // ------------------------------------------------------------------------------------ worker jobs
  /**
   * Deadline reminders for one organization. Each open deadline gets at most one email per step:
   * 24 hours left, 6 hours left, then once a day while overdue. Sent to the owner and every member who
   * can manage compliance (at most 25). Emails name the breach reference and deadline only.
   */
  async sendDeadlineReminders(orgId: string, now = new Date()) {
    const system: Actor = { userId: null };
    const due = await this.tx(orgId, system, (tx) => tx.$queryRaw<{ incident_id: string; reference: string; title: string; kind: DeadlineKind; due: Date; last_reminder: string | null; owner_user_id: string | null; org_name: string }[]>`
      SELECT d.incident_id, i.reference, i.title, d.kind, COALESCE(d.extended_to, d.due_at) AS due, d.last_reminder, i.owner_user_id, o.name AS org_name
      FROM breach_deadlines d JOIN breach_incidents i ON i.id = d.incident_id JOIN organizations o ON o.id = i.organization_id
      WHERE d.organization_id = ${orgId}::uuid AND d.met_at IS NULL AND NOT d.waived AND i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE')
        AND COALESCE(d.extended_to, d.due_at) <= ${new Date(now.getTime() + 24 * 3_600_000)}
      ORDER BY due LIMIT 200`);
    if (!due.length) return { reminded: 0, emails: 0 };
    const managers = await this.tx(orgId, system, (tx) => tx.$queryRaw<{ user_id: string; email: string; name: string }[]>`
      SELECT DISTINCT u.id AS user_id, u.email::text AS email, u.display_name AS name
      FROM memberships m JOIN users u ON u.id = m.user_id
      JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
      WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage' LIMIT 25`);
    const link = this.opts.publicWebUrl ? `${this.opts.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/breaches` : "";
    let reminded = 0, emails = 0;
    for (const d of due) {
      const left = new Date(d.due).getTime() - now.getTime();
      const step = left < 0 ? `overdue-${now.toISOString().slice(0, 10)}` : left <= 6 * 3_600_000 ? "6h" : "24h";
      if (d.last_reminder === step) continue;
      const to = new Map<string, string>();
      for (const m of managers) to.set(m.email, m.name);
      if (!to.size) continue;
      for (const [address, name] of to) {
        try {
          await this.email.send({ template: "breach_deadline", to: address, data: {
            name, orgName: d.org_name, reference: d.reference, title: d.title, deadline: DEADLINE_LABEL[d.kind],
            dueAt: new Date(d.due).toISOString(), overdue: left < 0, link: link ? `${link}/${d.incident_id}` : "",
          } });
          emails++;
        } catch {
          // one failed address must not stop the others; the next run retries this step
        }
      }
      await this.tx(orgId, system, async (tx) => {
        await tx.$executeRaw`UPDATE breach_deadlines SET last_reminder = ${step} WHERE incident_id = ${d.incident_id}::uuid AND kind = ${d.kind}`;
        await this.log(tx, orgId, system, d.incident_id, "deadline_reminder", { kind: d.kind, step, recipients: to.size });
      });
      reminded++;
    }
    return { reminded, emails };
  }

  /** Continues people's notices that are still sending (large lists). */
  async continueSending(orgId: string) {
    const rows = await this.tx(orgId, { userId: null }, (tx) => tx.$queryRaw<{ incident_id: string }[]>`
      SELECT incident_id FROM breach_notices WHERE organization_id = ${orgId}::uuid AND kind = 'PEOPLE' AND status = 'SENDING'`);
    let sent = 0;
    for (const r of rows) sent += (await this.deliverPeopleNotices(orgId, r.incident_id, 500)).sent;
    return { incidents: rows.length, sent };
  }

  /** Removes names and email addresses 90 days after an incident closed; the fingerprint and status stay as proof. */
  async purgeContacts(orgId: string, now = new Date()) {
    const system: Actor = { userId: null };
    return this.tx(orgId, system, async (tx) => {
      const rows = await tx.$queryRaw<{ incident_id: string; n: number }[]>`
        WITH gone AS (
          UPDATE breach_affected_people p SET name = NULL, email = NULL, contact_removed_at = ${now}
          FROM breach_incidents i
          WHERE p.incident_id = i.id AND p.organization_id = ${orgId}::uuid AND p.email IS NOT NULL
            AND i.closed_at IS NOT NULL AND i.closed_at <= ${new Date(now.getTime() - 90 * 86_400_000)}
          RETURNING p.incident_id)
        SELECT incident_id, count(*)::int AS n FROM gone GROUP BY incident_id`;
      for (const r of rows) await this.log(tx, orgId, system, r.incident_id, "contacts_removed", { people: r.n });
      return { incidents: rows.length, people: rows.reduce((a, r) => a + r.n, 0) };
    });
  }

  // ------------------------------------------------------------------------------------ evidence
  async addEvidence(orgId: string, actor: Actor, id: string, file: { originalname: string; mimetype: string; buffer: Buffer }, description: string) {
    if (!file.buffer.length) throw new BadRequestError("The file is empty.");
    if (file.buffer.length > MAX_EVIDENCE) throw new BadRequestError("Evidence files can be at most 10 MB.");
    const sha256 = createHash("sha256").update(file.buffer).digest("hex");
    const name = file.originalname.replace(/[\\/\r\n\0]/g, "_").slice(0, 255) || "evidence";
    return this.tx(orgId, actor, async (tx) => {
      await this.incident(tx, orgId, id);
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO breach_evidence (organization_id, incident_id, file_name, content_type, size_bytes, sha256, content, description, added_by)
        VALUES (${orgId}::uuid, ${id}::uuid, ${name}, ${(file.mimetype || "application/octet-stream").slice(0, 120)}, ${file.buffer.length},
          ${sha256}, ${file.buffer}, ${description.trim().slice(0, 2000)}, ${actor.userId}::uuid)
        RETURNING id`;
      await this.log(tx, orgId, actor, id, "evidence_added", { evidenceId: row!.id, fileName: name, sha256, size: file.buffer.length });
      return { id: row!.id, sha256 };
    });
  }

  async getEvidence(orgId: string, actor: Actor, id: string, evidenceId: string) {
    return this.tx(orgId, actor, async (tx) => {
      const [row] = await tx.$queryRaw<{ file_name: string; content_type: string; sha256: string; content: Buffer }[]>`
        SELECT file_name, content_type, sha256, content FROM breach_evidence WHERE incident_id = ${id}::uuid AND id = ${evidenceId}::uuid AND organization_id = ${orgId}::uuid`;
      if (!row) throw new NotFoundError();
      const buf = Buffer.from(row.content);
      if (createHash("sha256").update(buf).digest("hex") !== row.sha256) throw new ConflictError("The stored file no longer matches its fingerprint.");
      await this.log(tx, orgId, actor, id, "evidence_downloaded", { evidenceId });
      return { fileName: row.file_name, contentType: row.content_type, content: buf };
    });
  }

  // ------------------------------------------------------------------------------------ export
  async exportCsv(orgId: string, actor: Actor, id: string): Promise<string> {
    const b = await this.get(orgId, actor, id);
    const cell = (v: unknown) => {
      let s = v instanceof Date ? v.toISOString() : v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const lines = [["section", "time", "item", "detail", "by"].map(cell).join(",")];
    lines.push(["incident", b.awareAt, b.reference, `${b.title} (stage ${b.stage}, severity ${b.severity})`, b.ownerName].map(cell).join(","));
    for (const d of b.deadlines) lines.push(["deadline", d.dueAt, d.label, d.metAt ? `met ${new Date(d.metAt).toISOString()}` : d.waived ? "not required" : "open", ""].map(cell).join(","));
    for (const n of b.notices) lines.push(["notice", n.sentAt ?? n.updatedAt, n.label, `${n.status}${n.reference ? `, reference ${n.reference}` : ""}`, n.approvedByName ?? ""].map(cell).join(","));
    for (const e of b.events) lines.push(["timeline", e.createdAt, e.action, e.detail, e.actorName ?? "system"].map(cell).join(","));
    return lines.join("\r\n") + "\r\n";
  }
}

export const nextStagesFor = (stage: Stage): Stage[] => NEXT[stage];

function assessFromRow(i: IncidentRow): { gdprNotifyAuthority: boolean } | null {
  const r = (i.assessment as { result?: { gdprNotifyAuthority?: boolean } }).result;
  return r && typeof r.gdprNotifyAuthority === "boolean" ? { gdprNotifyAuthority: r.gdprNotifyAuthority } : null;
}
export { OPEN as OPEN_STAGES };
