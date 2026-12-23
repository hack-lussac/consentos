import { createHash } from "node:crypto";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import { acceptanceProblem, nextAcceptance, type RiskStatus } from "./risk-acceptance.js";
import { INDUSTRIES, RISK_CATEGORIES, SCREENING, level, screen, type Basis, type Flags, type Vendor } from "./records.catalog.js";

export interface Actor { userId: string; requestId?: string | null }
type Check = { code: string; title: string; status: "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE"; summary: string; manual?: boolean };
export interface Sources {
  posture(orgId: string, userId: string): Promise<{ checks: Check[] }>;
  readiness?(orgId: string, userId: string): Promise<{ checks: Check[]; settings: { isSdf: boolean; children: string; disabilityGuardians: boolean; thirdSchedule: string } }>;
}

export interface ActivityInput {
  name: string; purpose: string; lawfulBasis: Basis; dataSubjects: string[]; personalData: string[]; recipients: string[];
  transfers: string | null; retention: string | null; securityMeasures: string[]; owner: string | null; status: "DRAFT" | "ACTIVE" | "UNDER_REVIEW" | "ARCHIVED";
  systems: string[]; vendors: Vendor[]; flags: Flags; reviewAt: string | null; note?: string;
}
export interface RiskAction { title: string; owner: string | null; dueAt: string | null; done: boolean }
export interface RiskInput {
  title: string; description: string; category: (typeof RISK_CATEGORIES)[number]; likelihood: number; impact: number;
  treatment: "MITIGATE" | "ACCEPT" | "TRANSFER" | "AVOID"; mitigation: string; owner: string | null; status: "OPEN" | "IN_TREATMENT" | "ACCEPTED" | "CLOSED";
  activityId: string | null; residualLikelihood: number | null; residualImpact: number | null; dueAt: string | null; reviewAt: string | null; actions: RiskAction[];
  acceptanceNote?: string | null;
}
export interface DpiaRisk { description: string; likelihood: number; impact: number; mitigation: string; residualLikelihood?: number | null; residualImpact?: number | null; owner?: string | null; riskId?: string | null }
export interface DpiaInput { title: string; screening: Flags; answers: Record<string, string>; risks: DpiaRisk[] }
type ControlStatus = "NOT_ASSESSED" | "NOT_APPLICABLE" | "NOT_IMPLEMENTED" | "PARTIALLY_IMPLEMENTED" | "IMPLEMENTED";

const DAY = 86_400_000;
const date = (s: string | null | undefined) => (s ? new Date(s) : null);
const clean = (xs: string[] | undefined, max = 120) => [...new Set((xs ?? []).map((x) => String(x).trim().slice(0, max)).filter(Boolean))].slice(0, 50);
const cell = (x: unknown) => { let s = x == null ? "" : Array.isArray(x) ? x.join("; ") : String(x); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
const MAX_FILE = 10 * 1024 * 1024;

/**
 * Records & Risks: the data list (records of processing), the risk register, guided DPIAs and the law
 * checklist with evidence. Builds on the Phase 5 tables; every change is written to the compliance event
 * history and the organization's audit log.
 */
export class RecordsService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly sources: Sources) {}

  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }

  private async event(tx: TenantTx, orgId: string, a: Actor, entity: string, id: string, action: string, data: Record<string, unknown> = {}) {
    await tx.$executeRaw`INSERT INTO compliance_activity_events (organization_id, entity_type, entity_id, actor_user_id, action, event_data)
      VALUES (${orgId}::uuid, ${entity}, ${id}::uuid, ${a.userId}::uuid, ${action.slice(0, 32)}, ${JSON.stringify(data)}::jsonb)`;
    await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: "user", action: `records.${entity}.${action.toLowerCase()}`,
      resourceType: entity, resourceId: id, requestId: a.requestId ?? null, sourceIp: null, metadata: data });
  }

  private async member(tx: TenantTx, orgId: string, userId: string | null | undefined) {
    if (!userId) return;
    const [m] = await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM memberships WHERE organization_id = ${orgId}::uuid AND user_id = ${userId}::uuid AND status = 'active'`;
    if (!m) throw new BadRequestError("The owner must be an active member of this organization.");
  }

  private async isSdf(orgId: string, a: Actor): Promise<boolean> {
    try { return (await this.sources.readiness?.(orgId, a.userId))?.settings.isSdf ?? false; } catch { return false; }
  }

  // ======================================================================================== overview
  async overview(orgId: string, a: Actor) {
    return this.tx(orgId, a, async (tx) => {
      const [c] = await tx.$queryRaw<{ activities: number; risks: number; high: number; dpias: number; inReview: number; assessments: number }[]>`
        SELECT (SELECT count(*)::int FROM processing_activities WHERE organization_id = ${orgId}::uuid AND status <> 'ARCHIVED') AS activities,
               (SELECT count(*)::int FROM privacy_risks WHERE organization_id = ${orgId}::uuid AND status IN ('OPEN', 'IN_TREATMENT')) AS risks,
               (SELECT count(*)::int FROM privacy_risks WHERE organization_id = ${orgId}::uuid AND status IN ('OPEN', 'IN_TREATMENT') AND risk_score >= 15) AS high,
               (SELECT count(*)::int FROM dpia_assessments WHERE organization_id = ${orgId}::uuid AND status <> 'CLOSED') AS dpias,
               (SELECT count(*)::int FROM dpia_assessments WHERE organization_id = ${orgId}::uuid AND status = 'IN_REVIEW') AS "inReview",
               (SELECT count(*)::int FROM compliance_assessments WHERE organization_id = ${orgId}::uuid) AS assessments`;
      const due = await tx.$queryRaw<{ kind: string; id: string; title: string; dueAt: Date; what: string }[]>`
        SELECT 'ACTIVITY' AS kind, id, name AS title, review_at AS "dueAt", 'Review this entry' AS what FROM processing_activities
          WHERE organization_id = ${orgId}::uuid AND status <> 'ARCHIVED' AND review_at < now() + interval '14 days'
        UNION ALL SELECT 'RISK', id, title, COALESCE(due_at, review_at), CASE WHEN due_at IS NOT NULL THEN 'Treatment due' ELSE 'Review this risk' END FROM privacy_risks
          WHERE organization_id = ${orgId}::uuid AND status IN ('OPEN', 'IN_TREATMENT') AND COALESCE(due_at, review_at) < now() + interval '14 days'
        UNION ALL SELECT 'DPIA', id, title, review_due_at, 'Yearly review' FROM dpia_assessments
          WHERE organization_id = ${orgId}::uuid AND status = 'APPROVED' AND review_due_at < now() + interval '30 days'
        UNION ALL SELECT 'TASK', id, title, due_at, 'Checklist task due' FROM compliance_findings
          WHERE organization_id = ${orgId}::uuid AND status IN ('OPEN', 'IN_PROGRESS') AND due_at < now() + interval '14 days'
        ORDER BY 4 LIMIT 50`;
      return { counts: c, due };
    });
  }

  // ======================================================================================== data list
  async listActivities(orgId: string, a: Actor) {
    const sdf = await this.isSdf(orgId, a);
    return this.tx(orgId, a, async (tx) => {
      const rows = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT p.id, p.name, p.purpose, p.lawful_basis AS "lawfulBasis", p.data_subjects AS "dataSubjects", p.personal_data AS "personalData",
               p.recipients, p.transfers, p.retention, p.security_measures AS "securityMeasures", p.owner_user_id AS owner, u.display_name AS "ownerName",
               p.status, p.systems, p.vendors, p.flags, p.source, p.version, p.review_at AS "reviewAt", p.reviewed_at AS "reviewedAt", p.updated_at AS "updatedAt",
               (SELECT count(*)::int FROM privacy_risks r WHERE r.organization_id = p.organization_id AND r.activity_id = p.id AND r.status IN ('OPEN', 'IN_TREATMENT')) AS "openRisks",
               (SELECT d.status FROM dpia_assessments d WHERE d.organization_id = p.organization_id AND d.activity_id = p.id ORDER BY d.updated_at DESC LIMIT 1) AS "dpiaStatus"
        FROM processing_activities p LEFT JOIN users u ON u.id = p.owner_user_id
        WHERE p.organization_id = ${orgId}::uuid ORDER BY (p.status = 'ARCHIVED'), p.name LIMIT 500`;
      return rows.map((r) => ({ ...r, dpiaNeed: screen((r.flags ?? {}) as Flags, sdf) }));
    });
  }

  async getActivity(orgId: string, a: Actor, id: string) {
    return this.tx(orgId, a, async (tx) => {
      const [p] = await tx.$queryRaw<Record<string, unknown>[]>`SELECT * FROM processing_activities WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      if (!p) throw new NotFoundError("Entry not found.");
      const versions = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT v.version, v.note, v.changed_at AS "changedAt", u.display_name AS "changedBy", v.snapshot
        FROM records_activity_versions v LEFT JOIN users u ON u.id = v.changed_by
        WHERE v.organization_id = ${orgId}::uuid AND v.activity_id = ${id}::uuid ORDER BY v.version DESC LIMIT 50`;
      return { activity: p, versions };
    });
  }

  private validateActivity(i: ActivityInput) {
    for (const v of i.vendors) if (!v.name.trim()) throw new BadRequestError("Every vendor needs a name.");
    if (i.status === "ACTIVE" && !i.personalData.length) throw new BadRequestError("List the personal data before marking the entry active.");
  }

  async saveActivity(orgId: string, a: Actor, id: string | null, i: ActivityInput, source: { kind: "MANUAL" | "TEMPLATE" | "DISCOVERED"; ref?: string } = { kind: "MANUAL" }) {
    this.validateActivity(i);
    const vendors = i.vendors.slice(0, 50).map((v) => ({ name: v.name.trim().slice(0, 120), role: v.role === "RECIPIENT" ? "RECIPIENT" : "PROCESSOR", country: (v.country ?? "").trim().slice(0, 60), contract: !!v.contract }));
    const flags = Object.fromEntries(SCREENING.map((q) => [q.key, !!i.flags[q.key]]).filter(([, v]) => v));
    if (vendors.some((v) => v.country && !/^(IN|India)$/i.test(v.country))) flags.crossBorder = true;
    return this.tx(orgId, a, async (tx) => {
      await this.member(tx, orgId, i.owner);
      const reviewAt = date(i.reviewAt) ?? new Date(Date.now() + 365 * DAY);
      let row: Record<string, unknown> | undefined;
      if (id) {
        [row] = await tx.$queryRaw<Record<string, unknown>[]>`
          UPDATE processing_activities SET name = ${i.name}, purpose = ${i.purpose}, lawful_basis = ${i.lawfulBasis}, data_subjects = ${JSON.stringify(clean(i.dataSubjects))}::jsonb,
            personal_data = ${JSON.stringify(clean(i.personalData))}::jsonb, recipients = ${JSON.stringify(clean(i.recipients, 180))}::jsonb, transfers = ${i.transfers},
            retention = ${i.retention}, security_measures = ${JSON.stringify(clean(i.securityMeasures, 200))}::jsonb, owner_user_id = ${i.owner}::uuid, status = ${i.status},
            systems = ${JSON.stringify(clean(i.systems))}::jsonb, vendors = ${JSON.stringify(vendors)}::jsonb, flags = ${JSON.stringify(flags)}::jsonb,
            review_at = ${reviewAt}, version = version + 1, updated_by = ${a.userId}::uuid, updated_at = now()
          WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid RETURNING *`;
        if (!row) throw new NotFoundError("Entry not found.");
      } else {
        [row] = await tx.$queryRaw<Record<string, unknown>[]>`
          INSERT INTO processing_activities (organization_id, name, purpose, lawful_basis, data_subjects, personal_data, recipients, transfers, retention, security_measures,
            owner_user_id, status, created_by, systems, vendors, flags, source, source_ref, review_at, updated_by)
          VALUES (${orgId}::uuid, ${i.name}, ${i.purpose}, ${i.lawfulBasis}, ${JSON.stringify(clean(i.dataSubjects))}::jsonb, ${JSON.stringify(clean(i.personalData))}::jsonb,
            ${JSON.stringify(clean(i.recipients, 180))}::jsonb, ${i.transfers}, ${i.retention}, ${JSON.stringify(clean(i.securityMeasures, 200))}::jsonb, ${i.owner}::uuid, ${i.status},
            ${a.userId}::uuid, ${JSON.stringify(clean(i.systems))}::jsonb, ${JSON.stringify(vendors)}::jsonb, ${JSON.stringify(flags)}::jsonb, ${source.kind}, ${source.ref ?? null},
            ${reviewAt}, ${a.userId}::uuid)
          RETURNING *`;
      }
      const r = row!;
      await tx.$executeRaw`INSERT INTO records_activity_versions (organization_id, activity_id, version, snapshot, note, changed_by)
        VALUES (${orgId}::uuid, ${r.id as string}::uuid, ${r.version as number}, ${JSON.stringify(r)}::jsonb, ${(i.note ?? "").slice(0, 1000)}, ${a.userId}::uuid)`;
      await this.event(tx, orgId, a, "activity", r.id as string, id ? "UPDATED" : "CREATED", { version: r.version, source: source.kind });
      return r;
    });
  }

  async markReviewed(orgId: string, a: Actor, id: string) {
    return this.tx(orgId, a, async (tx) => {
      const n = await tx.$executeRaw`UPDATE processing_activities SET reviewed_at = now(), review_at = now() + interval '365 days', updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      if (!n) throw new NotFoundError("Entry not found.");
      await this.event(tx, orgId, a, "activity", id, "REVIEWED");
      return { reviewed: true };
    });
  }

  templates() {
    return Object.entries(INDUSTRIES).map(([key, v]) => ({ key, label: v.label, activities: v.activities.map((x) => ({ key: x.key, name: x.name, purpose: x.purpose, personalData: x.personalData })) }));
  }

  async applyTemplate(orgId: string, a: Actor, industry: string, keys: string[]) {
    const ind = INDUSTRIES[industry];
    if (!ind) throw new BadRequestError("Unknown industry.");
    const picked = ind.activities.filter((x) => keys.includes(x.key));
    const have = await this.tx(orgId, a, (tx) => tx.$queryRaw<{ ref: string }[]>`SELECT source_ref AS ref FROM processing_activities WHERE organization_id = ${orgId}::uuid AND source_ref IS NOT NULL`);
    const existing = new Set(have.map((h) => h.ref));
    const created: string[] = [];
    for (const t of picked) {
      const ref = `template:${industry}:${t.key}`;
      if (existing.has(ref)) continue;
      await this.saveActivity(orgId, a, null, {
        name: t.name, purpose: t.purpose, lawfulBasis: t.lawfulBasis, dataSubjects: t.dataSubjects, personalData: t.personalData, recipients: t.recipients,
        transfers: null, retention: t.retention, securityMeasures: t.securityMeasures ?? ["Access limited to staff who need it", "Encryption in transit and at rest"],
        owner: null, status: "DRAFT", systems: t.systems, vendors: t.recipients.map((n) => ({ name: n, role: "PROCESSOR" as const, country: "", contract: false })),
        flags: t.flags ?? {}, reviewAt: null, note: `From the ${ind.label} template`,
      }, { kind: "TEMPLATE", ref });
      created.push(t.name);
    }
    return { created, skipped: picked.length - created.length };
  }

  /** Entries ANTIMORA can propose from what it already knows: cookies and trackers, requests, breaches, children. */
  async suggestions(orgId: string, a: Actor) {
    return this.tx(orgId, a, async (tx) => {
      const have = new Set((await tx.$queryRaw<{ ref: string }[]>`SELECT source_ref AS ref FROM processing_activities WHERE organization_id = ${orgId}::uuid AND source_ref IS NOT NULL`).map((h) => h.ref));
      const out: { ref: string; name: string; purpose: string; lawfulBasis: Basis; personalData: string[]; vendors: Vendor[]; flags: Flags; why: string }[] = [];
      const cookies = await tx.$queryRaw<{ category: string; providers: string[]; n: number }[]>`
        SELECT category, array_remove(array_agg(DISTINCT provider), NULL) AS providers, count(*)::int AS n FROM cookie_inventory
        WHERE organization_id = ${orgId}::uuid AND archived_at IS NULL AND category IN ('ANALYTICS', 'ADVERTISING', 'FUNCTIONAL') GROUP BY category`.catch(() => []);
      const what: Record<string, [string, string, Flags]> = {
        ANALYTICS: ["Website analytics", "Measure visits and improve the website, with the visitor's consent.", {}],
        ADVERTISING: ["Advertising and retargeting", "Show and measure ads, with the visitor's consent.", { profiling: true, monitoring: true }],
        FUNCTIONAL: ["Website features (chat, maps, video)", "Embedded features visitors choose to use.", {}],
      };
      for (const c of cookies) {
        const [name, purpose, flags] = what[c.category]!;
        const vendors = c.providers.slice(0, 20).map((p) => ({ name: p, role: "PROCESSOR" as const, country: "", contract: false }));
        out.push({ ref: `cookies:${c.category}`, name, purpose, lawfulBasis: "CONSENT", personalData: ["Device identifiers", "IP address", "Pages visited"], vendors,
          flags: { ...flags, crossBorder: vendors.length > 0 }, why: `${c.n} ${c.category.toLowerCase()} cookies found on your websites${c.providers.length ? ` (${c.providers.slice(0, 4).join(", ")})` : ""}.` });
      }
      const [counts] = await tx.$queryRaw<{ requests: number; breaches: number; guardians: number; consent: number }[]>`
        SELECT (SELECT count(*)::int FROM privacy_requests WHERE organization_id = ${orgId}::uuid) AS requests,
               (SELECT count(*)::int FROM consent_events WHERE organization_id = ${orgId}::uuid) AS consent,
               0 AS breaches, 0 AS guardians`.catch(() => [{ requests: 0, breaches: 0, guardians: 0, consent: 0 }]);
      const breaches = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_incidents WHERE organization_id = ${orgId}::uuid`.catch(() => [{ n: 0 }]);
      const guardians = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM dpdp_guardian_requests WHERE organization_id = ${orgId}::uuid`.catch(() => [{ n: 0 }]);
      if (counts?.consent) out.push({ ref: "consent:records", name: "Consent records", purpose: "Keep proof of each visitor's consent choices.", lawfulBasis: "LEGAL_OBLIGATION",
        personalData: ["Pseudonymous visitor ID", "Choices and time", "Shortened IP address"], vendors: [{ name: "ANTIMORA", role: "PROCESSOR", country: "IN", contract: true }], flags: { largeScale: true }, why: "Your banner records consent choices." });
      if (counts?.requests) out.push({ ref: "dsr:requests", name: "Handling privacy requests", purpose: "Answer access, correction, erasure and grievance requests.", lawfulBasis: "LEGAL_OBLIGATION",
        personalData: ["Name", "Email address", "Request details", "Identity check result"], vendors: [{ name: "ANTIMORA", role: "PROCESSOR", country: "IN", contract: true }], flags: {}, why: `${counts.requests} privacy requests received.` });
      if (breaches[0]?.n) out.push({ ref: "breach:response", name: "Breach response", purpose: "Investigate personal data breaches and tell the Board and the people affected.", lawfulBasis: "LEGAL_OBLIGATION",
        personalData: ["Names and emails of affected people", "Incident details"], vendors: [], flags: {}, why: `${breaches[0].n} breaches recorded.` });
      if (guardians[0]?.n) out.push({ ref: "dpdp:guardians", name: "Parental consent", purpose: "Get and keep verifiable consent of parents and lawful guardians.", lawfulBasis: "LEGAL_OBLIGATION",
        personalData: ["Parent's name", "Date of birth", "ID last 4 characters", "Child's account ID"], vendors: [], flags: { children: true, sensitive: true }, why: `${guardians[0].n} parental consent requests.` });
      return out.filter((s) => !have.has(s.ref));
    });
  }

  async addSuggestion(orgId: string, a: Actor, ref: string) {
    const s = (await this.suggestions(orgId, a)).find((x) => x.ref === ref);
    if (!s) throw new NotFoundError("This suggestion was already added or no longer applies.");
    return this.saveActivity(orgId, a, null, {
      name: s.name, purpose: s.purpose, lawfulBasis: s.lawfulBasis, dataSubjects: ["Website visitors"], personalData: s.personalData, recipients: s.vendors.map((v) => v.name),
      transfers: null, retention: null, securityMeasures: [], owner: null, status: "DRAFT", systems: ["ANTIMORA"], vendors: s.vendors, flags: s.flags, reviewAt: null,
      note: `Suggested by ANTIMORA: ${s.why}`,
    }, { kind: "DISCOVERED", ref });
  }

  /** Systems, vendors and countries, each with the entries that use them. */
  async dataMap(orgId: string, a: Actor) {
    const rows = (await this.listActivities(orgId, a) as unknown as { status: string }[]).filter((r) => r.status !== "ARCHIVED") as unknown as {
      id: string; name: string; systems: string[]; vendors: Vendor[]; personalData: string[]; flags: Flags }[];
    const systems = new Map<string, { name: string; activities: string[]; data: Set<string> }>();
    const vendors = new Map<string, { name: string; country: string; contract: boolean; activities: string[]; data: Set<string> }>();
    for (const r of rows) {
      for (const s of r.systems ?? []) { const e = systems.get(s) ?? { name: s, activities: [], data: new Set() }; e.activities.push(r.name); r.personalData.forEach((d) => e.data.add(d)); systems.set(s, e); }
      for (const v of r.vendors ?? []) {
        const e = vendors.get(v.name) ?? { name: v.name, country: v.country, contract: v.contract, activities: [], data: new Set() };
        e.activities.push(r.name); e.contract = e.contract && v.contract; r.personalData.forEach((d) => e.data.add(d)); vendors.set(v.name, e);
      }
    }
    const list = <T extends { data: Set<string> }>(m: Map<string, T>) => [...m.values()].map((e) => ({ ...e, data: [...e.data] }));
    const vs = list(vendors);
    return {
      systems: list(systems), vendors: vs,
      countries: [...new Set(vs.map((v) => v.country || "Not known"))].map((c) => ({ country: c, vendors: vs.filter((v) => (v.country || "Not known") === c).map((v) => v.name) })),
      withoutContract: vs.filter((v) => !v.contract).map((v) => v.name),
    };
  }

  async exportCsv(orgId: string, a: Actor) {
    const rows = await this.listActivities(orgId, a) as unknown as Record<string, unknown>[];
    const head = ["Name", "Purpose", "Legal basis", "People", "Personal data", "Systems", "Vendors", "Countries", "Retention", "Security", "Owner", "Status", "High-risk signs", "DPIA", "Version", "Next review"];
    const lines = rows.map((r) => {
      const vendors = (r.vendors as Vendor[]) ?? [];
      return [r.name, r.purpose, r.lawfulBasis, r.dataSubjects, r.personalData, r.systems, vendors.map((v) => `${v.name}${v.contract ? "" : " (no contract)"}`),
        [...new Set(vendors.map((v) => v.country))], r.retention, r.securityMeasures, r.ownerName, r.status, Object.keys((r.flags as object) ?? {}),
        `${(r.dpiaNeed as { result: string }).result}${r.dpiaStatus ? ` / ${r.dpiaStatus}` : ""}`, r.version, r.reviewAt ? new Date(r.reviewAt as string).toISOString().slice(0, 10) : ""].map(cell).join(",");
    });
    return [head.map(cell).join(","), ...lines].join("\r\n") + "\r\n";
  }

  // ======================================================================================== risks
  async listRisks(orgId: string, a: Actor) {
    return this.tx(orgId, a, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT r.id, r.title, r.description, r.category, r.likelihood, r.impact, r.risk_score AS score, r.treatment, r.mitigation, r.owner_user_id AS owner,
             u.display_name AS "ownerName", r.status, r.activity_id AS "activityId", p.name AS "activityName", r.residual_likelihood AS "residualLikelihood",
             r.residual_impact AS "residualImpact", r.due_at AS "dueAt", r.review_at AS "reviewAt", r.source, r.source_ref AS "sourceRef", r.actions, r.updated_at AS "updatedAt",
             r.accepted_at AS "acceptedAt", r.acceptance_note AS "acceptanceNote", ab.display_name AS "acceptedByName"
      FROM privacy_risks r LEFT JOIN users u ON u.id = r.owner_user_id LEFT JOIN users ab ON ab.id = r.accepted_by LEFT JOIN processing_activities p ON p.id = r.activity_id
      WHERE r.organization_id = ${orgId}::uuid ORDER BY (r.status = 'CLOSED'), r.risk_score DESC, r.updated_at DESC LIMIT 500`);
  }

  private validateRisk(i: RiskInput) {
    if ((i.residualLikelihood == null) !== (i.residualImpact == null)) throw new BadRequestError("Give both remaining likelihood and impact, or neither.");
    if (i.residualLikelihood != null && i.residualImpact != null && i.residualLikelihood * i.residualImpact > i.likelihood * i.impact) {
      throw new BadRequestError("The remaining risk can't be higher than the risk before treatment.");
    }
    if (i.status === "ACCEPTED" && i.likelihood * i.impact >= 15 && !i.mitigation.trim()) throw new BadRequestError("Explain why a high risk is accepted.");
    const accept = acceptanceProblem(i.status, i.acceptanceNote);
    if (accept) throw new BadRequestError(accept);
  }

  async saveRisk(orgId: string, a: Actor, id: string | null, i: RiskInput, source: { kind: "MANUAL" | "SUGGESTED" | "DPIA"; ref?: string } = { kind: "MANUAL" }) {
    this.validateRisk(i);
    const actions = i.actions.slice(0, 30).map((x) => ({ title: x.title.trim().slice(0, 200), owner: x.owner ?? null, dueAt: x.dueAt ?? null, done: !!x.done })).filter((x) => x.title);
    const score = i.likelihood * i.impact;
    return this.tx(orgId, a, async (tx) => {
      await this.member(tx, orgId, i.owner);
      if (i.activityId) {
        const [p] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM processing_activities WHERE organization_id = ${orgId}::uuid AND id = ${i.activityId}::uuid`;
        if (!p) throw new BadRequestError("That data-list entry doesn't exist.");
      }
      const reviewAt = date(i.reviewAt) ?? new Date(Date.now() + (score >= 15 ? 90 : 180) * DAY);
      let row: Record<string, unknown> | undefined;
      let prev: { status: RiskStatus; acceptedBy: string | null; acceptedAt: Date | null; note: string | null } | null | undefined = null;
      if (id) {
        [prev] = await tx.$queryRaw<{ status: RiskStatus; acceptedBy: string | null; acceptedAt: Date | null; note: string | null }[]>`
          SELECT status, accepted_by::text AS "acceptedBy", accepted_at AS "acceptedAt", acceptance_note AS note FROM privacy_risks
          WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      }
      const acc = nextAcceptance(prev ?? null, { status: i.status, note: i.acceptanceNote }, a.userId, new Date());
      if (id) {
        [row] = await tx.$queryRaw<Record<string, unknown>[]>`
          UPDATE privacy_risks SET title = ${i.title}, description = ${i.description}, category = ${i.category}, likelihood = ${i.likelihood}, impact = ${i.impact},
            risk_score = ${score}, treatment = ${i.treatment}, mitigation = ${i.mitigation}, owner_user_id = ${i.owner}::uuid, status = ${i.status},
            activity_id = ${i.activityId}::uuid, residual_likelihood = ${i.residualLikelihood}, residual_impact = ${i.residualImpact}, due_at = ${date(i.dueAt)},
            review_at = ${reviewAt}, actions = ${JSON.stringify(actions)}::jsonb, updated_at = now(),
            accepted_by = ${acc.acceptedBy}::uuid, accepted_at = ${acc.acceptedAt}, acceptance_note = ${acc.note}
          WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid RETURNING *`;
        if (!row) throw new NotFoundError("Risk not found.");
      } else {
        [row] = await tx.$queryRaw<Record<string, unknown>[]>`
          INSERT INTO privacy_risks (organization_id, title, description, category, likelihood, impact, risk_score, treatment, mitigation, owner_user_id, status, created_by,
            activity_id, residual_likelihood, residual_impact, due_at, review_at, source, source_ref, actions, accepted_by, accepted_at, acceptance_note)
          VALUES (${orgId}::uuid, ${i.title}, ${i.description}, ${i.category}, ${i.likelihood}, ${i.impact}, ${score}, ${i.treatment}, ${i.mitigation}, ${i.owner}::uuid,
            ${i.status}, ${a.userId}::uuid, ${i.activityId}::uuid, ${i.residualLikelihood}, ${i.residualImpact}, ${date(i.dueAt)}, ${reviewAt}, ${source.kind},
            ${source.ref ?? null}, ${JSON.stringify(actions)}::jsonb, ${acc.acceptedBy}::uuid, ${acc.acceptedAt}, ${acc.note})
          RETURNING *`;
      }
      await this.event(tx, orgId, a, "risk", row!.id as string, id ? "UPDATED" : "CREATED", { score, level: level(score), status: i.status, source: source.kind, acceptedBy: acc.acceptedBy });
      return row!;
    });
  }

  /** Risks ANTIMORA can see from its own data, not yet in the register. */
  async riskSuggestions(orgId: string, a: Actor) {
    const posture = await this.sources.posture(orgId, a.userId).catch(() => ({ checks: [] as Check[] }));
    const sdf = await this.isSdf(orgId, a);
    return this.tx(orgId, a, async (tx) => {
      const open = new Set((await tx.$queryRaw<{ ref: string }[]>`SELECT source_ref AS ref FROM privacy_risks WHERE organization_id = ${orgId}::uuid AND source_ref IS NOT NULL AND status <> 'CLOSED'`).map((r) => r.ref));
      type S = { ref: string; title: string; description: string; category: (typeof RISK_CATEGORIES)[number]; likelihood: number; impact: number; mitigation: string; activityId: string | null; why: string };
      const out: S[] = [];
      const fromCheck: Record<string, Omit<S, "ref" | "why" | "activityId">> = {
        COOKIE_PRECONSENT: { title: "Tracking before consent", description: "Analytics or advertising cookies are set before visitors agree.", category: "UNLAWFUL_PROCESSING", likelihood: 4, impact: 3, mitigation: "Block the tags until consent (one-line snippet first in <head>, or type=\"text/plain\" on the tag) and re-scan." },
        DSR_DEADLINES: { title: "Late answers to privacy requests", description: "Requests are answered after the deadline.", category: "UNLAWFUL_PROCESSING", likelihood: 3, impact: 3, mitigation: "Assign an owner to each request and watch the due dates." },
        BREACHES: { title: "Breach reporting deadlines missed", description: "A personal data breach was not reported on time.", category: "DATA_BREACH", likelihood: 3, impact: 5, mitigation: "Follow the breach checklist; report to the Board and the people affected." },
        TRANSFERS: { title: "Untreated cross-border transfer", description: "Personal data leaves India without a reviewed transfer.", category: "CROSS_BORDER_TRANSFER", likelihood: 2, impact: 4, mitigation: "Review destinations against government restrictions; contracts with vendors." },
        RETENTION: { title: "Data kept without a retention period", description: "Some entries have no retention period, so data may be kept too long.", category: "RETENTION", likelihood: 3, impact: 3, mitigation: "Set retention periods and erasure rules." },
      };
      for (const c of posture.checks) {
        const t = fromCheck[c.code];
        if (t && (c.status === "FAIL" || (c.status === "WARN" && c.code !== "DSR_DEADLINES"))) out.push({ ...t, ref: `check:${c.code}`, activityId: null, why: c.summary });
      }
      const acts = await tx.$queryRaw<{ id: string; name: string; flags: Flags; vendors: Vendor[]; retention: string | null; dpia: string | null }[]>`
        SELECT p.id, p.name, p.flags, p.vendors, p.retention,
               (SELECT d.status FROM dpia_assessments d WHERE d.organization_id = p.organization_id AND d.activity_id = p.id ORDER BY d.updated_at DESC LIMIT 1) AS dpia
        FROM processing_activities p WHERE p.organization_id = ${orgId}::uuid AND p.status <> 'ARCHIVED'`;
      for (const p of acts) {
        const noContract = (p.vendors ?? []).filter((v) => !v.contract).map((v) => v.name);
        if (noContract.length) out.push({ ref: `activity:${p.id}:contracts`, activityId: p.id, title: `Vendors without a contract: ${p.name}`, category: "THIRD_PARTY", likelihood: 3, impact: 3,
          description: `${noContract.join(", ")} process personal data for "${p.name}" without a recorded contract.`, mitigation: "Sign data processing agreements with security and erasure terms (s.8(2)).", why: "From your data list." });
        const need = screen(p.flags ?? {}, sdf);
        if (need.result === "REQUIRED" && p.dpia !== "APPROVED") out.push({ ref: `activity:${p.id}:dpia`, activityId: p.id, title: `High-risk processing without an approved DPIA: ${p.name}`, category: "UNLAWFUL_PROCESSING",
          likelihood: 3, impact: 4, description: `"${p.name}" shows high-risk signs: ${need.reasons.slice(0, 2).join(" ")}`, mitigation: "Run a DPIA and put its measures in place.", why: "From the DPIA screening." });
        if (p.flags?.children) out.push({ ref: `activity:${p.id}:children`, activityId: p.id, title: `Children's data: ${p.name}`, category: "UNLAWFUL_PROCESSING", likelihood: 2, impact: 5,
          description: "Processing children's data without verifiable parental consent, or tracking them, breaks section 9.", mitigation: "Parental consent before processing; ConsentOS.setChild(true) to keep tracking off.", why: "Marked as involving children." });
        if (!p.retention?.trim()) out.push({ ref: `activity:${p.id}:retention`, activityId: p.id, title: `No retention period: ${p.name}`, category: "RETENTION", likelihood: 3, impact: 2,
          description: `"${p.name}" has no retention period.`, mitigation: "Set a retention period and an erasure rule.", why: "From your data list." });
      }
      const breaches = await tx.$queryRaw<{ id: string; reference: string; title: string; severity: string }[]>`
        SELECT id, reference, title, severity FROM breach_incidents WHERE organization_id = ${orgId}::uuid AND stage NOT IN ('CLOSED', 'NOT_REPORTABLE')`.catch(() => []);
      for (const b of breaches) out.push({ ref: `breach:${b.id}`, activityId: null, title: `Recurrence of ${b.reference}: ${b.title}`, category: "DATA_BREACH",
        likelihood: 3, impact: b.severity === "CRITICAL" || b.severity === "HIGH" ? 5 : 3, description: `An open breach (${b.reference}) shows a weakness that could happen again.`,
        mitigation: "Fix the root cause found in the breach review.", why: "From an open breach." });
      return out.filter((s) => !open.has(s.ref));
    });
  }

  async acceptRiskSuggestion(orgId: string, a: Actor, ref: string) {
    const s = (await this.riskSuggestions(orgId, a)).find((x) => x.ref === ref);
    if (!s) throw new NotFoundError("This suggestion was already added or no longer applies.");
    return this.saveRisk(orgId, a, null, { title: s.title.slice(0, 180), description: s.description, category: s.category, likelihood: s.likelihood, impact: s.impact,
      treatment: "MITIGATE", mitigation: s.mitigation, owner: null, status: "OPEN", activityId: s.activityId, residualLikelihood: null, residualImpact: null, dueAt: null, reviewAt: null,
      actions: [{ title: s.mitigation.slice(0, 200), owner: null, dueAt: null, done: false }] }, { kind: "SUGGESTED", ref });
  }

  // ======================================================================================== DPIAs
  async listDpias(orgId: string, a: Actor) {
    return this.tx(orgId, a, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT d.id, d.title, d.status, d.activity_id AS "activityId", p.name AS "activityName", d.screening, d.submitted_at AS "submittedAt",
             d.approved_at AS "approvedAt", d.review_due_at AS "reviewDueAt", u.display_name AS "author", d.updated_at AS "updatedAt",
             jsonb_array_length(d.risks) AS risks
      FROM dpia_assessments d LEFT JOIN processing_activities p ON p.id = d.activity_id LEFT JOIN users u ON u.id = d.created_by
      WHERE d.organization_id = ${orgId}::uuid ORDER BY (d.status = 'CLOSED'), d.updated_at DESC LIMIT 200`);
  }

  async getDpia(orgId: string, a: Actor, id: string) {
    const sdf = await this.isSdf(orgId, a);
    return this.tx(orgId, a, async (tx) => {
      const [d] = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT d.*, p.name AS activity_name, s.display_name AS submitted_by_name, ap.display_name AS approved_by_name, c.display_name AS author_name
        FROM dpia_assessments d LEFT JOIN processing_activities p ON p.id = d.activity_id LEFT JOIN users s ON s.id = d.submitted_by
        LEFT JOIN users ap ON ap.id = d.approved_by LEFT JOIN users c ON c.id = d.created_by
        WHERE d.organization_id = ${orgId}::uuid AND d.id = ${id}::uuid`;
      if (!d) throw new NotFoundError("DPIA not found.");
      const history = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT e.action, e.event_data AS data, e.created_at AS at, u.display_name AS "by" FROM compliance_activity_events e LEFT JOIN users u ON u.id = e.actor_user_id
        WHERE e.organization_id = ${orgId}::uuid AND e.entity_type = 'dpia' AND e.entity_id = ${id}::uuid ORDER BY e.created_at DESC LIMIT 50`;
      return { dpia: d, screeningResult: screen((d.screening ?? {}) as Flags, sdf), history };
    });
  }

  async createDpia(orgId: string, a: Actor, input: { title: string; activityId: string | null }) {
    return this.tx(orgId, a, async (tx) => {
      let answers: Record<string, string> = {};
      let flags: Flags = {};
      if (input.activityId) {
        const [p] = await tx.$queryRaw<{ name: string; purpose: string; lawful_basis: string; data_subjects: string[]; personal_data: string[]; retention: string | null;
          vendors: Vendor[]; systems: string[]; transfers: string | null; flags: Flags }[]>`
          SELECT name, purpose, lawful_basis, data_subjects, personal_data, retention, vendors, systems, transfers, flags FROM processing_activities
          WHERE organization_id = ${orgId}::uuid AND id = ${input.activityId}::uuid`;
        if (!p) throw new BadRequestError("That data-list entry doesn't exist.");
        flags = p.flags ?? {};
        const foreign = (p.vendors ?? []).filter((v) => v.country && !/^(IN|India)$/i.test(v.country));
        answers = {
          nature: `${p.purpose}\nSystems: ${(p.systems ?? []).join(", ") || "–"}.`,
          scope: `People: ${(p.data_subjects ?? []).join(", ") || "–"}.\nData: ${(p.personal_data ?? []).join(", ") || "–"}.`,
          purpose: p.purpose, basis: p.lawful_basis.replace(/_/g, " ").toLowerCase(), retention: p.retention ?? "",
          processors: (p.vendors ?? []).map((v) => `${v.name} (${v.contract ? "contract in place" : "no contract yet"})`).join("; "),
          transfers: foreign.length ? foreign.map((v) => `${v.name}: ${v.country}`).join("; ") : p.transfers ?? "No data leaves India.",
        };
      }
      const [d] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO dpia_assessments (organization_id, title, activity_id, description, necessity, proportionality, risks, status, created_by, screening, answers, updated_by)
        VALUES (${orgId}::uuid, ${input.title}, ${input.activityId}::uuid, ${answers.nature || input.title}, '', '', '[]'::jsonb, 'DRAFT', ${a.userId}::uuid,
          ${JSON.stringify(flags)}::jsonb, ${JSON.stringify(answers)}::jsonb, ${a.userId}::uuid)
        RETURNING id`;
      await this.event(tx, orgId, a, "dpia", d!.id, "CREATED", { activityId: input.activityId });
      return { id: d!.id };
    });
  }

  async saveDpia(orgId: string, a: Actor, id: string, i: DpiaInput) {
    const answers = Object.fromEntries(Object.entries(i.answers).map(([k, v]) => [k.slice(0, 40), String(v ?? "").slice(0, 5000)]).slice(0, 40));
    const risks = i.risks.slice(0, 50).map((r) => ({
      description: r.description.trim().slice(0, 1000), likelihood: r.likelihood, impact: r.impact, mitigation: (r.mitigation ?? "").slice(0, 2000),
      residualLikelihood: r.residualLikelihood ?? null, residualImpact: r.residualImpact ?? null, owner: r.owner ?? null, riskId: r.riskId ?? null,
    })).filter((r) => r.description);
    for (const r of risks) {
      if (r.residualLikelihood && r.residualImpact && r.residualLikelihood * r.residualImpact > r.likelihood * r.impact) throw new BadRequestError("A remaining risk can't be higher than before the measures.");
    }
    const flags = Object.fromEntries(SCREENING.map((q) => [q.key, !!i.screening[q.key]]).filter(([, v]) => v));
    return this.tx(orgId, a, async (tx) => {
      const [d] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM dpia_assessments WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (!d) throw new NotFoundError("DPIA not found.");
      if (!["DRAFT", "REQUIRES_ACTION"].includes(d.status)) throw new ConflictError("Only a draft can be changed. Start a new review cycle to change an approved DPIA.");
      await tx.$executeRaw`
        UPDATE dpia_assessments SET title = ${i.title}, answers = ${JSON.stringify(answers)}::jsonb, risks = ${JSON.stringify(risks)}::jsonb, screening = ${JSON.stringify(flags)}::jsonb,
          description = ${(answers.nature || i.title).slice(0, 5000)}, necessity = ${[answers.basis, answers.minimise].filter(Boolean).join("\n\n").slice(0, 5000)},
          proportionality = ${[answers.retention, answers.notice, answers.rights].filter(Boolean).join("\n\n").slice(0, 5000)}, updated_by = ${a.userId}::uuid, updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      await this.event(tx, orgId, a, "dpia", id, "UPDATED", { risks: risks.length });
      return { saved: true };
    });
  }

  async submitDpia(orgId: string, a: Actor, id: string) {
    return this.tx(orgId, a, async (tx) => {
      const [d] = await tx.$queryRaw<{ status: string; answers: Record<string, string>; risks: DpiaRisk[] }[]>`
        SELECT status, answers, risks FROM dpia_assessments WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (!d) throw new NotFoundError("DPIA not found.");
      if (!["DRAFT", "REQUIRES_ACTION"].includes(d.status)) throw new ConflictError("This DPIA is not a draft.");
      const missing = ["nature", "purpose", "minimise", "conclusion"].filter((k) => !d.answers?.[k]?.trim());
      if (missing.length) throw new BadRequestError("Answer the description, purpose, data minimisation and conclusion before sending for approval.");
      if (!d.risks?.length) throw new BadRequestError("List at least one risk to people, with what you do about it.");
      await tx.$executeRaw`UPDATE dpia_assessments SET status = 'IN_REVIEW', submitted_by = ${a.userId}::uuid, submitted_at = now(), updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      await this.event(tx, orgId, a, "dpia", id, "SUBMITTED");
      return { status: "IN_REVIEW" };
    });
  }

  async decideDpia(orgId: string, a: Actor, id: string, approve: boolean, comment: string) {
    return this.tx(orgId, a, async (tx) => {
      const [d] = await tx.$queryRaw<{ status: string; submitted_by: string | null; created_by: string }[]>`
        SELECT status, submitted_by, created_by FROM dpia_assessments WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (!d) throw new NotFoundError("DPIA not found.");
      if (d.status !== "IN_REVIEW") throw new ConflictError("Only a DPIA sent for approval can be approved or returned.");
      if (comment.trim().length < 3) throw new BadRequestError("Add a short comment.");
      if (d.submitted_by === a.userId || d.created_by === a.userId) {
        const [m] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM memberships WHERE organization_id = ${orgId}::uuid AND status = 'active'`;
        if ((m?.n ?? 0) > 1) throw new ForbiddenError("Someone other than the author must approve this DPIA (two-person rule).");
      }
      if (approve) {
        await tx.$executeRaw`UPDATE dpia_assessments SET status = 'APPROVED', approved_by = ${a.userId}::uuid, approved_at = now(), review_due_at = now() + interval '365 days',
          decision_comment = ${comment.trim()}, updated_at = now() WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      } else {
        await tx.$executeRaw`UPDATE dpia_assessments SET status = 'REQUIRES_ACTION', decision_comment = ${comment.trim()}, updated_at = now()
          WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      }
      await this.event(tx, orgId, a, "dpia", id, approve ? "APPROVED" : "RETURNED", { comment: comment.trim().slice(0, 500) });
      return { status: approve ? "APPROVED" : "REQUIRES_ACTION" };
    });
  }

  /** Yearly review (or a change): the approved DPIA becomes a draft again; its approval stays in the history. */
  async reopenDpia(orgId: string, a: Actor, id: string) {
    return this.tx(orgId, a, async (tx) => {
      const n = await tx.$executeRaw`UPDATE dpia_assessments SET status = 'DRAFT', submitted_at = NULL, submitted_by = NULL, updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid AND status IN ('APPROVED', 'CLOSED')`;
      if (!n) throw new ConflictError("Only an approved or closed DPIA can be reopened.");
      await this.event(tx, orgId, a, "dpia", id, "REOPENED");
      return { status: "DRAFT" };
    });
  }

  /** Copies a DPIA risk into the register (linked both ways). */
  async dpiaRiskToRegister(orgId: string, a: Actor, id: string, index: number) {
    const { dpia } = await this.getDpia(orgId, a, id);
    const risks = (dpia.risks ?? []) as DpiaRisk[];
    const r = risks[index];
    if (!r) throw new NotFoundError("Risk not found.");
    if (r.riskId) throw new ConflictError("Already in the risk register.");
    const row = await this.saveRisk(orgId, a, null, {
      title: r.description.slice(0, 180), description: `From DPIA "${String(dpia.title)}": ${r.description}`.slice(0, 3000), category: "OTHER", likelihood: r.likelihood, impact: r.impact,
      treatment: "MITIGATE", mitigation: r.mitigation, owner: null, status: "IN_TREATMENT", activityId: (dpia.activity_id as string | null) ?? null,
      residualLikelihood: r.residualLikelihood ?? null, residualImpact: r.residualImpact ?? null, dueAt: null, reviewAt: null, actions: [],
    }, { kind: "DPIA", ref: `dpia:${id}:${index}` });
    risks[index] = { ...r, riskId: row.id as string };
    await this.tx(orgId, a, (tx) => tx.$executeRaw`UPDATE dpia_assessments SET risks = ${JSON.stringify(risks)}::jsonb WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`);
    return { riskId: row.id };
  }

  // ======================================================================================== law checklist
  async listAssessments(orgId: string, a: Actor) {
    return this.tx(orgId, a, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT c.id, c.name, c.framework, c.scope, c.status, c.due_at AS "dueAt", c.approved_at AS "approvedAt", c.updated_at AS "updatedAt",
             (SELECT s.score FROM records_assessment_snapshots s WHERE s.assessment_id = c.id ORDER BY s.taken_at DESC LIMIT 1) AS score
      FROM compliance_assessments c WHERE c.organization_id = ${orgId}::uuid ORDER BY c.updated_at DESC LIMIT 100`);
  }

  async createAssessment(orgId: string, a: Actor, i: { name: string; framework: "DPDP_INDIA" | "GDPR" | "ISO_27701"; scope: string; dueAt: string | null }) {
    return this.tx(orgId, a, async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO compliance_assessments (organization_id, name, framework, scope, due_at, status, created_by)
        VALUES (${orgId}::uuid, ${i.name}, ${i.framework}, ${i.scope}, ${date(i.dueAt)}, 'IN_PROGRESS', ${a.userId}::uuid) RETURNING id`;
      await this.event(tx, orgId, a, "assessment", row!.id, "CREATED", { framework: i.framework });
      return { id: row!.id };
    });
  }

  private async controls(tx: TenantTx, orgId: string, assessmentId: string) {
    const [as] = await tx.$queryRaw<{ id: string; name: string; framework: string; scope: string; status: string; due_at: Date | null }[]>`
      SELECT id, name, framework, scope, status, due_at FROM compliance_assessments WHERE organization_id = ${orgId}::uuid AND id = ${assessmentId}::uuid`;
    if (!as) throw new NotFoundError("Checklist not found.");
    // For DPDP, the fuller library replaces the five starter prompts (those stay available on older checklists that used them).
    const rows = await tx.$queryRaw<{ code: string; domain: string; title: string; guidance: string; reference: string; plainTitle: string; howToShow: string; autoChecks: string[];
      appliesWhen: string | null; status: ControlStatus | null; notes: string | null; owner: string | null; ownerName: string | null; dueAt: Date | null; updatedAt: Date | null }[]>`
      SELECT f.control_code AS code, f.domain, f.title, f.guidance, f.reference, f.plain_title AS "plainTitle", f.how_to_show AS "howToShow", f.auto_checks AS "autoChecks",
             f.applies_when AS "appliesWhen", c.status, c.notes, c.owner_user_id AS owner, u.display_name AS "ownerName", c.due_at AS "dueAt", c.updated_at AS "updatedAt"
      FROM privacy_framework_controls f
      LEFT JOIN compliance_assessment_controls c ON c.organization_id = ${orgId}::uuid AND c.assessment_id = ${assessmentId}::uuid AND c.control_code = f.control_code
      LEFT JOIN users u ON u.id = c.owner_user_id
      WHERE f.framework = ${as.framework} AND (f.framework <> 'DPDP_INDIA' OR NOT f.is_starter OR c.status IS NOT NULL)
      ORDER BY f.sort_order, f.control_code`;
    return { assessment: as, rows };
  }

  private score(rows: { status: ControlStatus | null }[]) {
    const counts: Record<ControlStatus, number> = { NOT_ASSESSED: 0, NOT_APPLICABLE: 0, NOT_IMPLEMENTED: 0, PARTIALLY_IMPLEMENTED: 0, IMPLEMENTED: 0 };
    for (const r of rows) counts[r.status ?? "NOT_ASSESSED"]++;
    const applicable = rows.length - counts.NOT_APPLICABLE;
    return { counts, score: applicable ? Math.round(((counts.IMPLEMENTED + counts.PARTIALLY_IMPLEMENTED * 0.5) / applicable) * 100) : null };
  }

  private async snapshot(tx: TenantTx, orgId: string, assessmentId: string, reason: string) {
    const { rows } = await this.controls(tx, orgId, assessmentId);
    const s = this.score(rows);
    // One point per hour for ordinary saves keeps the trend readable.
    if (reason === "SAVE") {
      await tx.$executeRaw`DELETE FROM records_assessment_snapshots WHERE organization_id = ${orgId}::uuid AND assessment_id = ${assessmentId}::uuid
        AND reason = 'SAVE' AND taken_at > now() - interval '1 hour'`;
    }
    await tx.$executeRaw`INSERT INTO records_assessment_snapshots (organization_id, assessment_id, score, counts, reason)
      VALUES (${orgId}::uuid, ${assessmentId}::uuid, ${s.score}, ${JSON.stringify(s.counts)}::jsonb, ${reason})`;
    return s;
  }

  async checklist(orgId: string, a: Actor, assessmentId: string) {
    return this.tx(orgId, a, async (tx) => {
      const { assessment, rows } = await this.controls(tx, orgId, assessmentId);
      const files = await tx.$queryRaw<{ id: string; controlCode: string; fileName: string; size: number; sha256: string; createdAt: Date; by: string | null }[]>`
        SELECT e.id, e.control_code AS "controlCode", e.file_name AS "fileName", e.size_bytes AS size, e.sha256, e.created_at AS "createdAt", u.display_name AS "by"
        FROM records_evidence_files e LEFT JOIN users u ON u.id = e.uploaded_by
        WHERE e.organization_id = ${orgId}::uuid AND e.entity_type = 'CONTROL' AND e.entity_id = ${assessmentId}::uuid ORDER BY e.created_at`;
      const tasks = await tx.$queryRaw<{ id: string; title: string; status: string; dueAt: Date | null; ownerName: string | null }[]>`
        SELECT f.id, f.title, f.status, f.due_at AS "dueAt", u.display_name AS "ownerName" FROM compliance_findings f LEFT JOIN users u ON u.id = f.owner_user_id
        WHERE f.organization_id = ${orgId}::uuid AND f.assessment_id = ${assessmentId}::uuid ORDER BY f.created_at`;
      const trend = await tx.$queryRaw<{ score: number | null; takenAt: Date; reason: string }[]>`
        SELECT score, taken_at AS "takenAt", reason FROM records_assessment_snapshots WHERE organization_id = ${orgId}::uuid AND assessment_id = ${assessmentId}::uuid
        ORDER BY taken_at DESC LIMIT 60`;
      const codeOf = (t: string) => /^([A-Z0-9-]+):/.exec(t)?.[1] ?? "";
      return {
        assessment, ...this.score(rows), trend: trend.reverse(),
        controls: rows.map((r) => ({ ...r, status: r.status ?? "NOT_ASSESSED", auto: (r.notes ?? "").startsWith("[auto]"),
          files: files.filter((f) => f.controlCode === r.code), tasks: tasks.filter((t) => codeOf(t.title) === r.code) })),
      };
    });
  }

  async setControl(orgId: string, a: Actor, assessmentId: string, code: string, i: { status: ControlStatus; notes: string; owner: string | null; dueAt: string | null }) {
    return this.tx(orgId, a, async (tx) => {
      const { assessment, rows } = await this.controls(tx, orgId, assessmentId);
      if (assessment.status === "COMPLETED") throw new ConflictError("This checklist is completed. Start a new one to change it.");
      if (!rows.some((r) => r.code === code)) throw new NotFoundError("Control not found.");
      await this.member(tx, orgId, i.owner);
      await tx.$executeRaw`
        INSERT INTO compliance_assessment_controls (organization_id, assessment_id, control_code, status, notes, owner_user_id, due_at, updated_by)
        VALUES (${orgId}::uuid, ${assessmentId}::uuid, ${code}, ${i.status}, ${i.notes.replace(/^\[auto\]\s*/, "")}, ${i.owner}::uuid, ${date(i.dueAt)}, ${a.userId}::uuid)
        ON CONFLICT (organization_id, assessment_id, control_code) DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes, owner_user_id = EXCLUDED.owner_user_id,
          due_at = EXCLUDED.due_at, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      await this.event(tx, orgId, a, "assessment", assessmentId, "CONTROL_SET", { code, status: i.status });
      return this.snapshot(tx, orgId, assessmentId, "SAVE");
    });
  }

  /**
   * Fills the checklist from live ANTIMORA data (compliance score checks, DPDP readiness and the data list).
   * Never overwrites a control a person assessed (status set and notes not starting with "[auto]").
   * Items that only a person can confirm stay "not assessed" until confirmed on the DPDP readiness page.
   */
  async autoEvaluate(orgId: string, a: Actor, assessmentId: string) {
    const posture = await this.sources.posture(orgId, a.userId).catch(() => ({ checks: [] as Check[] }));
    let ready: Awaited<ReturnType<NonNullable<Sources["readiness"]>>> | null = null;
    try { ready = (await this.sources.readiness?.(orgId, a.userId)) ?? null; } catch { ready = null; }
    return this.tx(orgId, a, async (tx) => {
      const { assessment, rows } = await this.controls(tx, orgId, assessmentId);
      if (assessment.status === "COMPLETED") throw new ConflictError("This checklist is completed.");
      const internal: Check[] = [];
      const [v] = await tx.$queryRaw<{ total: number; missing: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE (x->>'contract')::boolean IS NOT TRUE)::int AS missing
        FROM processing_activities p, jsonb_array_elements(p.vendors) x WHERE p.organization_id = ${orgId}::uuid AND p.status <> 'ARCHIVED'`;
      internal.push({ code: "VENDOR_CONTRACTS", title: "Vendor contracts in the data list", summary: v!.total ? `${v!.missing} of ${v!.total} vendors without a recorded contract.` : "No vendors in the data list yet.",
        status: !v!.total ? "NOT_APPLICABLE" : v!.missing ? "FAIL" : "PASS" });
      const [dp] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM dpia_assessments WHERE organization_id = ${orgId}::uuid AND status = 'APPROVED' AND approved_at > now() - interval '365 days'`;
      internal.push({ code: "DPIA_12M", title: "DPIA approved in the last 12 months", summary: dp!.n ? `${dp!.n} approved in the last 12 months.` : "No DPIA approved in the last 12 months.", status: dp!.n ? "PASS" : "FAIL" });
      const find = (ref: string): Check | undefined => {
        const [src, code] = ref.split(":") as [string, string];
        return src === "P" ? posture.checks.find((c) => c.code === code) : src === "R" ? ready?.checks.find((c) => c.code === code) : internal.find((c) => c.code === code);
      };
      const s = ready?.settings;
      const applies = (w: string | null) => !w || !s ? true
        : w === "SDF" ? s.isSdf : w === "CHILDREN" ? s.children !== "NO" : w === "DISABILITY" ? s.disabilityGuardians : w === "THIRD_SCHEDULE" ? s.thirdSchedule !== "NONE" : true;
      const when = new Date().toISOString().slice(0, 16).replace("T", " ");
      const updated: string[] = [], skipped: { code: string; reason: string }[] = [];
      for (const r of rows) {
        if (r.status && r.status !== "NOT_ASSESSED" && !(r.notes ?? "").startsWith("[auto]")) { skipped.push({ code: r.code, reason: "Assessed by a person; left unchanged" }); continue; }
        let status: ControlStatus | null = null, notes = "";
        if (!applies(r.appliesWhen)) { status = "NOT_APPLICABLE"; notes = `[auto] ${when} UTC: does not apply to your organization (your DPDP profile).`; }
        else {
          const linked = r.autoChecks.map(find).filter((c): c is Check => !!c && c.status !== "NOT_APPLICABLE");
          const unconfirmed = linked.filter((c) => c.manual && c.status !== "PASS");
          const measured = linked.filter((c) => !(c.manual && c.status !== "PASS"));
          if (!linked.length) { skipped.push({ code: r.code, reason: "No automatic check; assess by hand" }); continue; }
          if (!measured.length) { skipped.push({ code: r.code, reason: "Confirm it on the DPDP readiness page" }); continue; }
          status = measured.some((c) => c.status === "FAIL") ? "NOT_IMPLEMENTED" : measured.some((c) => c.status === "WARN") || unconfirmed.length ? "PARTIALLY_IMPLEMENTED" : "IMPLEMENTED";
          notes = [`[auto] ${when} UTC:`, ...measured.map((c) => `- ${c.title}: ${c.summary}`), ...unconfirmed.map((c) => `- Still to confirm: ${c.title}`)].join("\n").slice(0, 3000);
        }
        await tx.$executeRaw`
          INSERT INTO compliance_assessment_controls (organization_id, assessment_id, control_code, status, notes, updated_by)
          VALUES (${orgId}::uuid, ${assessmentId}::uuid, ${r.code}, ${status}, ${notes}, ${a.userId}::uuid)
          ON CONFLICT (organization_id, assessment_id, control_code) DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()`;
        updated.push(r.code);
      }
      const evidenceHash = createHash("sha256").update(JSON.stringify({ posture: posture.checks, readiness: ready?.checks ?? [], internal, at: when })).digest("hex");
      await tx.$executeRaw`
        INSERT INTO compliance_evidence (organization_id, title, description, evidence_type, sha256, captured_at, entity_type, entity_id, uploaded_by)
        VALUES (${orgId}::uuid, ${`Automatic checklist evaluation ${when} UTC`}, ${`${updated.length} controls updated from live ANTIMORA data.`}, 'SYSTEM_RECORD',
          ${evidenceHash}, now(), 'ASSESSMENT', ${assessmentId}::uuid, ${a.userId}::uuid)`;
      await this.event(tx, orgId, a, "assessment", assessmentId, "AUTO_EVALUATED", { updated: updated.length, skipped: skipped.length });
      const score = await this.snapshot(tx, orgId, assessmentId, "AUTO");
      return { updated, skipped, ...score };
    });
  }

  /** Turns a gap into a task (a finding with an owner and a due date). */
  async createTask(orgId: string, a: Actor, assessmentId: string, code: string, i: { owner: string | null; dueAt: string | null; severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" }) {
    return this.tx(orgId, a, async (tx) => {
      const { rows } = await this.controls(tx, orgId, assessmentId);
      const c = rows.find((r) => r.code === code);
      if (!c) throw new NotFoundError("Control not found.");
      await this.member(tx, orgId, i.owner);
      const [dup] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM compliance_findings WHERE organization_id = ${orgId}::uuid AND assessment_id = ${assessmentId}::uuid
        AND title LIKE ${`${code}:%`} AND status IN ('OPEN', 'IN_PROGRESS')`;
      if (dup) throw new ConflictError("There is already an open task for this item.");
      const [f] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO compliance_findings (organization_id, assessment_id, title, description, severity, recommendation, owner_user_id, due_at, status, created_by)
        VALUES (${orgId}::uuid, ${assessmentId}::uuid, ${`${code}: ${c.plainTitle || c.title}`.slice(0, 180)}, ${`${c.title} (${c.reference}). ${c.guidance}`.slice(0, 3000)},
          ${i.severity}, ${`How to show it: ${c.howToShow}`.slice(0, 3000)}, ${i.owner}::uuid, ${date(i.dueAt)}, 'OPEN', ${a.userId}::uuid) RETURNING id`;
      await this.event(tx, orgId, a, "finding", f!.id, "CREATED", { code });
      return { id: f!.id };
    });
  }

  async setTaskStatus(orgId: string, a: Actor, taskId: string, status: "OPEN" | "IN_PROGRESS" | "REMEDIATED" | "ACCEPTED") {
    return this.tx(orgId, a, async (tx) => {
      const n = await tx.$executeRaw`UPDATE compliance_findings SET status = ${status}, updated_at = now() WHERE organization_id = ${orgId}::uuid AND id = ${taskId}::uuid`;
      if (!n) throw new NotFoundError("Task not found.");
      await this.event(tx, orgId, a, "finding", taskId, "UPDATED", { status });
      return { status };
    });
  }

  // ======================================================================================== evidence files
  async addFile(orgId: string, a: Actor, i: { entityType: "CONTROL" | "DPIA" | "RISK" | "ACTIVITY"; entityId: string; controlCode: string | null; file: { name: string; type: string; data: Buffer }; description: string }) {
    if (!i.file.data.length) throw new BadRequestError("The file is empty.");
    if (i.file.data.length > MAX_FILE) throw new BadRequestError("Files can be at most 10 MB.");
    const sha = createHash("sha256").update(i.file.data).digest("hex");
    const table = { CONTROL: "compliance_assessments", DPIA: "dpia_assessments", RISK: "privacy_risks", ACTIVITY: "processing_activities" }[i.entityType];
    return this.tx(orgId, a, async (tx) => {
      const found = await tx.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM ${table} WHERE organization_id = $1::uuid AND id = $2::uuid`, orgId, i.entityId);
      if (!found.length) throw new NotFoundError("Not found.");
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO records_evidence_files (organization_id, entity_type, entity_id, control_code, file_name, content_type, size_bytes, sha256, content, description, uploaded_by)
        VALUES (${orgId}::uuid, ${i.entityType}, ${i.entityId}::uuid, ${i.controlCode}, ${i.file.name.replace(/[\\/\r\n\0]/g, "_").slice(0, 255) || "evidence"},
          ${(i.file.type || "application/octet-stream").slice(0, 120)}, ${i.file.data.length}, ${sha}, ${i.file.data}, ${i.description.slice(0, 1000)}, ${a.userId}::uuid)
        RETURNING id`;
      await this.event(tx, orgId, a, i.entityType.toLowerCase(), i.entityId, "FILE_ADDED", { fileId: row!.id, sha256: sha, control: i.controlCode });
      if (i.entityType === "CONTROL") await this.snapshot(tx, orgId, i.entityId, "SAVE");
      return { id: row!.id, sha256: sha };
    });
  }

  async listFiles(orgId: string, a: Actor, entityType: string, entityId: string) {
    return this.tx(orgId, a, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT e.id, e.control_code AS "controlCode", e.file_name AS "fileName", e.size_bytes AS size, e.sha256, e.description, e.created_at AS "createdAt", u.display_name AS "by"
      FROM records_evidence_files e LEFT JOIN users u ON u.id = e.uploaded_by
      WHERE e.organization_id = ${orgId}::uuid AND e.entity_type = ${entityType} AND e.entity_id = ${entityId}::uuid ORDER BY e.created_at`);
  }

  async getFile(orgId: string, a: Actor, fileId: string) {
    return this.tx(orgId, a, async (tx) => {
      const [f] = await tx.$queryRaw<{ file_name: string; content_type: string; sha256: string; content: Buffer; entity_type: string; entity_id: string }[]>`
        SELECT file_name, content_type, sha256, content, entity_type, entity_id FROM records_evidence_files WHERE organization_id = ${orgId}::uuid AND id = ${fileId}::uuid`;
      if (!f) throw new NotFoundError();
      const buf = Buffer.from(f.content);
      if (createHash("sha256").update(buf).digest("hex") !== f.sha256) throw new ConflictError("The stored file no longer matches its fingerprint.");
      await this.event(tx, orgId, a, f.entity_type.toLowerCase(), f.entity_id, "FILE_DOWNLOADED", { fileId });
      return { fileName: f.file_name, content: buf };
    });
  }

  async deleteFile(orgId: string, a: Actor, fileId: string) {
    return this.tx(orgId, a, async (tx) => {
      const [f] = await tx.$queryRaw<{ entity_type: string; entity_id: string; sha256: string; file_name: string }[]>`
        DELETE FROM records_evidence_files WHERE organization_id = ${orgId}::uuid AND id = ${fileId}::uuid RETURNING entity_type, entity_id, sha256, file_name`;
      if (!f) throw new NotFoundError();
      await this.event(tx, orgId, a, f.entity_type.toLowerCase(), f.entity_id, "FILE_DELETED", { fileId, sha256: f.sha256, fileName: f.file_name });
      return { deleted: true };
    });
  }
}
