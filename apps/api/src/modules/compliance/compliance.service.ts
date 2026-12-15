import { randomUUID } from "node:crypto";
import { withTenant, type Db } from "../../database/index.js";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { calculatePrivacyRiskScore } from "./compliance.primitives.js";

type JsonRecord = Record<string, unknown>;

export class ComplianceService {
  constructor(private readonly db: Db) {}

  async list(orgId: string, userId: string, kind: "activities"|"dpias"|"risks"|"assessments", limit = 50) {
    const tables = {
      activities: "processing_activities",
      dpias: "dpia_assessments",
      risks: "privacy_risks",
      assessments: "compliance_assessments",
    } as const;
    const table = tables[kind];
    return withTenant(this.db, { organizationId: orgId, userId }, (tx) =>
      tx.$queryRawUnsafe(`SELECT * FROM ${table} WHERE organization_id = $1::uuid ORDER BY updated_at DESC LIMIT $2`, orgId, limit)
    );
  }

  async create(orgId: string, userId: string, kind: "activities"|"dpias"|"risks"|"assessments", input: JsonRecord) {
    const id = randomUUID();
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      let rows: JsonRecord[];
      if (kind === "activities") {
        rows = await tx.$queryRaw<JsonRecord[]>`
          INSERT INTO processing_activities
            (id, organization_id, name, purpose, lawful_basis, data_subjects, personal_data, recipients, transfers, retention, security_measures, owner_user_id, status, created_by)
          VALUES (${id}::uuid, ${orgId}::uuid, ${String(input.name)}, ${String(input.purpose)}, ${String(input.lawfulBasis)},
            ${JSON.stringify(input.dataSubjects ?? [])}::jsonb, ${JSON.stringify(input.personalData ?? [])}::jsonb,
            ${JSON.stringify(input.recipients ?? [])}::jsonb, ${input.transfers ?? null}, ${input.retention ?? null},
            ${JSON.stringify(input.securityMeasures ?? [])}::jsonb, ${input.owner ?? null}::uuid,
            ${String(input.status ?? "DRAFT")}, ${userId}::uuid)
          RETURNING *`;
      } else if (kind === "dpias") {
        rows = await tx.$queryRaw<JsonRecord[]>`
          INSERT INTO dpia_assessments
            (id, organization_id, title, activity_id, description, necessity, proportionality, risks, status, created_by)
          VALUES (${id}::uuid, ${orgId}::uuid, ${String(input.title)}, ${input.activityId ?? null}::uuid,
            ${String(input.description)}, ${String(input.necessity ?? "")}, ${String(input.proportionality ?? "")},
            ${JSON.stringify(input.risks ?? [])}::jsonb, ${String(input.status ?? "DRAFT")}, ${userId}::uuid)
          RETURNING *`;
      } else if (kind === "risks") {
        const score = calculatePrivacyRiskScore(Number(input.likelihood), Number(input.impact));
        rows = await tx.$queryRaw<JsonRecord[]>`
          INSERT INTO privacy_risks
            (id, organization_id, title, description, category, likelihood, impact, risk_score, treatment, mitigation, owner_user_id, status, created_by)
          VALUES (${id}::uuid, ${orgId}::uuid, ${String(input.title)}, ${String(input.description)}, ${String(input.category)},
            ${Number(input.likelihood)}, ${Number(input.impact)}, ${score}, ${String(input.treatment ?? "MITIGATE")},
            ${String(input.mitigation ?? "")}, ${input.owner ?? null}::uuid, ${String(input.status ?? "OPEN")}, ${userId}::uuid)
          RETURNING *`;
      } else {
        rows = await tx.$queryRaw<JsonRecord[]>`
          INSERT INTO compliance_assessments
            (id, organization_id, name, framework, scope, due_at, status, created_by)
          VALUES (${id}::uuid, ${orgId}::uuid, ${String(input.name)}, ${String(input.framework)}, ${String(input.scope)},
            ${input.dueAt ? new Date(String(input.dueAt)) : null}, ${String(input.status ?? "DRAFT")}, ${userId}::uuid)
          RETURNING *`;
      }
      await tx.$executeRaw`
        INSERT INTO compliance_activity_events (organization_id, entity_type, entity_id, actor_user_id, action, event_data)
        VALUES (${orgId}::uuid, ${kind}, ${id}::uuid, ${userId}::uuid, 'CREATED', ${JSON.stringify({ fields: Object.keys(input) })}::jsonb)`;
      return rows[0];
    });
  }

  async addFinding(orgId: string, userId: string, assessmentId: string, input: JsonRecord) {
    const id = randomUUID();
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const exists = await tx.$queryRaw<{id:string}[]>`
        SELECT id FROM compliance_assessments WHERE organization_id=${orgId}::uuid AND id=${assessmentId}::uuid`;
      if (!exists.length) throw new NotFoundError("Compliance assessment not found.");
      const rows = await tx.$queryRaw<JsonRecord[]>`
        INSERT INTO compliance_findings
          (id, organization_id, assessment_id, title, description, severity, recommendation, owner_user_id, due_at, status, created_by)
        VALUES (${id}::uuid, ${orgId}::uuid, ${assessmentId}::uuid, ${String(input.title)}, ${String(input.description)},
          ${String(input.severity)}, ${String(input.recommendation ?? "")}, ${input.owner ?? null}::uuid,
          ${input.dueAt ? new Date(String(input.dueAt)) : null}, ${String(input.status ?? "OPEN")}, ${userId}::uuid)
        RETURNING *`;
      await tx.$executeRaw`
        INSERT INTO compliance_activity_events (organization_id, entity_type, entity_id, actor_user_id, action, event_data)
        VALUES (${orgId}::uuid, 'finding', ${id}::uuid, ${userId}::uuid, 'CREATED', '{}'::jsonb)`;
      return rows[0];
    });
  }

  async updateFinding(orgId: string, userId: string, findingId: string, patch: JsonRecord) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const current = await tx.$queryRaw<{id:string}[]>`
        SELECT id FROM compliance_findings WHERE organization_id=${orgId}::uuid AND id=${findingId}::uuid`;
      if (!current.length) throw new NotFoundError("Finding not found.");
      const rows = await tx.$queryRaw<JsonRecord[]>`
        UPDATE compliance_findings SET
          title=COALESCE(${patch.title ?? null},title),
          description=COALESCE(${patch.description ?? null},description),
          severity=COALESCE(${patch.severity ?? null},severity),
          status=COALESCE(${patch.status ?? null},status),
          recommendation=COALESCE(${patch.recommendation ?? null},recommendation),
          owner_user_id=CASE WHEN ${patch.owner === undefined} THEN owner_user_id ELSE ${patch.owner ?? null}::uuid END,
          due_at=CASE WHEN ${patch.dueAt === undefined} THEN due_at ELSE ${patch.dueAt ? new Date(String(patch.dueAt)) : null} END,
          updated_at=now()
        WHERE organization_id=${orgId}::uuid AND id=${findingId}::uuid RETURNING *`;
      await tx.$executeRaw`
        INSERT INTO compliance_activity_events (organization_id, entity_type, entity_id, actor_user_id, action, event_data)
        VALUES (${orgId}::uuid, 'finding', ${findingId}::uuid, ${userId}::uuid, 'UPDATED', ${JSON.stringify({ fields: Object.keys(patch) })}::jsonb)`;
      return rows[0];
    });
  }

async listFrameworkControls(orgId: string, userId: string, framework?: string) {
  return withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw`
    SELECT control_code AS "controlCode", framework, domain, title, guidance, is_starter
    FROM privacy_framework_controls
    WHERE framework = COALESCE(${framework ?? null}, framework)
    ORDER BY framework, domain, control_code`);
}

async mapControl(orgId: string, userId: string, assessmentId: string, input: JsonRecord) {
  return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
    const assessment = await tx.$queryRaw<{id:string;framework:string}[]>`
      SELECT id, framework FROM compliance_assessments
      WHERE organization_id=${orgId}::uuid AND id=${assessmentId}::uuid`;
    if (!assessment.length) throw new NotFoundError("Compliance assessment not found.");
    const control = await tx.$queryRaw<{control_code:string}[]>`
      SELECT control_code FROM privacy_framework_controls
      WHERE framework=${assessment[0]!.framework} AND control_code=${String(input.controlCode)}`;
    if (!control.length) throw new NotFoundError("Framework control not found for this assessment.");
    const rows = await tx.$queryRaw<JsonRecord[]>`
      INSERT INTO compliance_assessment_controls
        (organization_id, assessment_id, control_code, status, notes, owner_user_id, due_at, updated_by)
      VALUES (${orgId}::uuid, ${assessmentId}::uuid, ${String(input.controlCode)}, ${String(input.status ?? "NOT_ASSESSED")},
        ${String(input.notes ?? "")}, ${input.owner ?? null}::uuid,
        ${input.dueAt ? new Date(String(input.dueAt)) : null}, ${userId}::uuid)
      ON CONFLICT (organization_id, assessment_id, control_code)
      DO UPDATE SET status=EXCLUDED.status, notes=EXCLUDED.notes, owner_user_id=EXCLUDED.owner_user_id,
        due_at=EXCLUDED.due_at, updated_by=EXCLUDED.updated_by, updated_at=now()
      RETURNING *`;
    await tx.$executeRaw`
      INSERT INTO compliance_activity_events (organization_id, entity_type, entity_id, actor_user_id, action, event_data)
      VALUES (${orgId}::uuid, 'assessment_control', ${assessmentId}::uuid, ${userId}::uuid, 'MAPPED',
        ${JSON.stringify({ controlCode: input.controlCode, status: input.status ?? "NOT_ASSESSED" })}::jsonb)`;
    return rows[0];
  });
}

async listAssessmentControls(orgId: string, userId: string, assessmentId: string) {
  return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
    const exists = await tx.$queryRaw<{id:string}[]>`
      SELECT id FROM compliance_assessments WHERE organization_id=${orgId}::uuid AND id=${assessmentId}::uuid`;
    if (!exists.length) throw new NotFoundError("Compliance assessment not found.");
    return tx.$queryRaw`
      SELECT ac.control_code AS "controlCode", ac.status, ac.notes, ac.due_at AS "dueAt",
        fc.domain, fc.title, fc.guidance
      FROM compliance_assessment_controls ac
      JOIN privacy_framework_controls fc ON fc.framework = (
        SELECT framework FROM compliance_assessments WHERE organization_id=${orgId}::uuid AND id=${assessmentId}::uuid
      ) AND fc.control_code=ac.control_code
      WHERE ac.organization_id=${orgId}::uuid AND ac.assessment_id=${assessmentId}::uuid
      ORDER BY fc.domain, fc.control_code`;
  });
}

async addEvidence(orgId: string, userId: string, input: JsonRecord) {
  const id = randomUUID();
  return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
    if (input.entityType && input.entityId) {
      const table = ({ACTIVITY:"processing_activities",DPIA:"dpia_assessments",RISK:"privacy_risks",ASSESSMENT:"compliance_assessments",FINDING:"compliance_findings"} as Record<string,string>)[String(input.entityType)];
      const found = await tx.$queryRawUnsafe<{id:string}[]>(`SELECT id FROM ${table} WHERE organization_id=$1::uuid AND id=$2::uuid`, orgId, String(input.entityId));
      if (!found.length) throw new NotFoundError("Evidence target not found.");
    }
    const rows = await tx.$queryRaw<JsonRecord[]>`
      INSERT INTO compliance_evidence
        (id, organization_id, title, description, evidence_type, external_reference, sha256, captured_at, entity_type, entity_id, uploaded_by, expires_at)
      VALUES (${id}::uuid, ${orgId}::uuid, ${String(input.title)}, ${String(input.description ?? "")},
        ${String(input.evidenceType)}, ${input.externalReference ?? null}, ${input.sha256 ?? null},
        ${input.capturedAt ? new Date(String(input.capturedAt)) : null},
        ${input.entityType ?? null}, ${input.entityId ?? null}::uuid, ${userId}::uuid,
        ${input.expiresAt ? new Date(String(input.expiresAt)) : null})
      RETURNING *`;
    await tx.$executeRaw`
      INSERT INTO compliance_activity_events (organization_id, entity_type, entity_id, actor_user_id, action, event_data)
      VALUES (${orgId}::uuid, 'evidence', ${id}::uuid, ${userId}::uuid, 'REGISTERED',
        ${JSON.stringify({ evidenceType: input.evidenceType, linkedEntityType: input.entityType ?? null })}::jsonb)`;
    return rows[0];
  });
}

async listEvidence(orgId: string, userId: string, entityType?: string, entityId?: string) {
  return withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw`
    SELECT id, title, description, evidence_type AS "evidenceType", external_reference AS "externalReference",
      sha256, captured_at AS "capturedAt", entity_type AS "entityType", entity_id AS "entityId",
      uploaded_by AS "uploadedBy", created_at AS "createdAt", expires_at AS "expiresAt"
    FROM compliance_evidence
    WHERE organization_id=${orgId}::uuid
      AND (${entityType ?? null}::text IS NULL OR entity_type=${entityType ?? null})
      AND (${entityId ?? null}::uuid IS NULL OR entity_id=${entityId ?? null}::uuid)
    ORDER BY created_at DESC`);
}

async decideAssessment(orgId: string, userId: string, assessmentId: string, decision: string, comment: string) {
  return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
    const current = await tx.$queryRaw<{id:string;status:string}[]>`
      SELECT id,status FROM compliance_assessments
      WHERE organization_id=${orgId}::uuid AND id=${assessmentId}::uuid FOR UPDATE`;
    if (!current.length) throw new NotFoundError("Compliance assessment not found.");
    if (!["READY_FOR_REVIEW","IN_PROGRESS"].includes(current[0]!.status)) {
      throw new BadRequestError("Assessment must be in progress or ready for review before a decision.");
    }
    const status = decision === "APPROVE" ? "COMPLETED" : "IN_PROGRESS";
    const rows = await tx.$queryRaw<JsonRecord[]>`
      UPDATE compliance_assessments SET status=${status}, approved_by=${decision === "APPROVE" ? userId : null}::uuid,
        approved_at=${decision === "APPROVE" ? new Date() : null}::timestamptz, updated_at=now()
      WHERE organization_id=${orgId}::uuid AND id=${assessmentId}::uuid RETURNING *`;
    await tx.$executeRaw`
      INSERT INTO compliance_assessment_approvals (organization_id, assessment_id, decided_by, decision, comment)
      VALUES (${orgId}::uuid, ${assessmentId}::uuid, ${userId}::uuid, ${decision}, ${comment})`;
    await tx.$executeRaw`
      INSERT INTO compliance_activity_events (organization_id, entity_type, entity_id, actor_user_id, action, event_data)
      VALUES (${orgId}::uuid, 'assessment', ${assessmentId}::uuid, ${userId}::uuid, ${decision},
        ${JSON.stringify({ comment })}::jsonb)`;
    return rows[0];
  });
}

async dueItems(orgId: string, userId: string) {
  return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => tx.$queryRaw`
    SELECT 'FINDING' AS type, id, title, due_at AS "dueAt", status
    FROM compliance_findings WHERE organization_id=${orgId}::uuid
      AND status IN ('OPEN','IN_PROGRESS') AND due_at IS NOT NULL
    UNION ALL
    SELECT 'ASSESSMENT' AS type, id, name AS title, due_at AS "dueAt", status
    FROM compliance_assessments WHERE organization_id=${orgId}::uuid
      AND status <> 'COMPLETED' AND due_at IS NOT NULL
    UNION ALL
    SELECT 'CONTROL' AS type, ac.assessment_id AS id, fc.title AS title, ac.due_at AS "dueAt", ac.status
    FROM compliance_assessment_controls ac
    JOIN compliance_assessments ca ON ca.organization_id=ac.organization_id AND ca.id=ac.assessment_id
    JOIN privacy_framework_controls fc ON fc.framework=ca.framework AND fc.control_code=ac.control_code
    WHERE ac.organization_id=${orgId}::uuid AND ac.due_at IS NOT NULL
      AND ac.status NOT IN ('IMPLEMENTED','NOT_APPLICABLE')
    ORDER BY "dueAt" ASC`);
}

async exportSummary(orgId: string, userId: string) {
  return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
    const [activities, dpias, risks, assessments, findings, evidence, controls, approvals] = await Promise.all([
      tx.$queryRaw`SELECT * FROM processing_activities WHERE organization_id=${orgId}::uuid ORDER BY created_at`,
      tx.$queryRaw`SELECT * FROM dpia_assessments WHERE organization_id=${orgId}::uuid ORDER BY created_at`,
      tx.$queryRaw`SELECT * FROM privacy_risks WHERE organization_id=${orgId}::uuid ORDER BY created_at`,
      tx.$queryRaw`SELECT * FROM compliance_assessments WHERE organization_id=${orgId}::uuid ORDER BY created_at`,
      tx.$queryRaw`SELECT * FROM compliance_findings WHERE organization_id=${orgId}::uuid ORDER BY created_at`,
      tx.$queryRaw`SELECT * FROM compliance_evidence WHERE organization_id=${orgId}::uuid ORDER BY created_at`,
      tx.$queryRaw`SELECT * FROM compliance_assessment_controls WHERE organization_id=${orgId}::uuid ORDER BY updated_at`,
      tx.$queryRaw`SELECT * FROM compliance_assessment_approvals WHERE organization_id=${orgId}::uuid ORDER BY created_at`,
    ]);
    return { generatedAt: new Date().toISOString(), organizationId: orgId, activities, dpias, risks, assessments, findings, evidence, controls, approvals };
  });
}
}
