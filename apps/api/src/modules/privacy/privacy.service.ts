import { randomUUID } from "node:crypto";
import { Prisma, withTenant, type Db } from "../../database/index.js";
import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";

import {
  canTransitionPrivacyRequest,
  canProceedAfterIdentityVerification,
  isLatestIdentityVerificationValid,
} from "./privacy.workflow.js";

export class PrivacyService {
  constructor(private readonly db: Db) {}

  async create(orgId: string, userId: string, input: {type:string;subjectName:string;subjectEmail:string;description:string;jurisdiction?:string;dueAt?:string;identityVerificationRequired?:boolean}) {
    const id = randomUUID();
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const rows = await tx.$queryRaw<Record<string, unknown>[]>`
        INSERT INTO privacy_requests (id, organization_id, request_type, status, subject_name, subject_email, description, jurisdiction, due_at, created_by, identity_verification_required)
        VALUES (${id}::uuid, ${orgId}::uuid, ${input.type}::privacy_request_type, 'SUBMITTED', ${input.subjectName}, ${input.subjectEmail.toLowerCase()}, ${input.description}, ${input.jurisdiction ?? null}, ${input.dueAt ? new Date(input.dueAt) : null}, ${userId}::uuid, ${input.identityVerificationRequired ?? false})
        RETURNING id, request_type AS type, status, subject_name AS "subjectName", subject_email AS "subjectEmail", description, jurisdiction, due_at AS "dueAt", created_at AS "createdAt", identity_verification_required AS "identityVerificationRequired"`;
      await tx.$executeRaw`INSERT INTO privacy_request_events (organization_id, request_id, actor_user_id, event_type, event_data) VALUES (${orgId}::uuid, ${id}::uuid, ${userId}::uuid, 'REQUEST_CREATED', ${JSON.stringify({ type: input.type })}::jsonb)`;
      await this.enqueueWebhook(tx, orgId, 'privacy_request.created', { requestId: id, type: input.type, status: 'SUBMITTED' });
      return rows[0];
    });
  }

  list(orgId: string, userId: string, filters: {status?:string;type?:string;limit?:number;offset?:number}) {
    return withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw`
      SELECT id, request_type AS type, status, subject_name AS "subjectName", subject_email AS "subjectEmail",
        jurisdiction, due_at AS "dueAt", assigned_to AS "assignedTo", created_at AS "createdAt", updated_at AS "updatedAt", identity_verification_required AS "identityVerificationRequired"
      FROM privacy_requests WHERE organization_id=${orgId}::uuid
        AND (${filters.status ?? null}::privacy_request_status IS NULL OR status=${filters.status ?? null}::privacy_request_status)
        AND (${filters.type ?? null}::privacy_request_type IS NULL OR request_type=${filters.type ?? null}::privacy_request_type)
      ORDER BY created_at DESC LIMIT ${Math.min(filters.limit ?? 50, 100)} OFFSET ${Math.max(filters.offset ?? 0, 0)}`);
  }

  async get(orgId: string, userId: string, requestId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const rows = await tx.$queryRaw<Record<string, unknown>[]>`SELECT id, request_type AS type, status, subject_name AS "subjectName", subject_email AS "subjectEmail", description, jurisdiction, due_at AS "dueAt", assigned_to AS "assignedTo", resolution_note AS "resolutionNote", created_at AS "createdAt", updated_at AS "updatedAt", identity_verification_required AS "identityVerificationRequired" FROM privacy_requests WHERE organization_id=${orgId}::uuid AND id=${requestId}::uuid`;
      if (!rows.length) throw new NotFoundError("Privacy request not found.");
      const events = await tx.$queryRaw`SELECT id, event_type AS type, event_data AS data, created_at AS "createdAt" FROM privacy_request_events WHERE organization_id=${orgId}::uuid AND request_id=${requestId}::uuid ORDER BY created_at ASC`;
      const comments = await tx.$queryRaw`SELECT id, body, visibility, created_at AS "createdAt" FROM privacy_request_comments WHERE organization_id=${orgId}::uuid AND request_id=${requestId}::uuid ORDER BY created_at ASC`;
      return { ...rows[0], events, comments };
    });
  }

  async update(orgId: string, userId: string, requestId: string, patch: {status?:string;assignedTo?:string|null;resolutionNote?:string|null;dueAt?:string|null}) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const current = await tx.$queryRaw<{status:string; identity_verification_required:boolean}[]>`
        SELECT status, identity_verification_required
        FROM privacy_requests
        WHERE organization_id=${orgId}::uuid AND id=${requestId}::uuid
        FOR UPDATE
      `;
      if (!current.length) throw new NotFoundError("Privacy request not found.");
      if (patch.status && patch.status !== current[0]!.status && !canTransitionPrivacyRequest(current[0]!.status, patch.status)) {
        throw new ConflictError("This privacy request status transition is not permitted.");
      }

      const verificationGatedStatuses = [
        "UNDER_REVIEW",
        "IN_PROGRESS",
        "APPROVAL_PENDING",
        "COMPLETED",
      ];

      if (
        current[0]!.identity_verification_required &&
        patch.status &&
        verificationGatedStatuses.includes(patch.status)
      ) {
        const latestAttempt = await tx.$queryRaw<{
          decision: string | null;
          expiresAt: Date | null;
        }[]>`
          SELECT
            d.decision,
            a.expires_at AS "expiresAt"
          FROM privacy_identity_verification_attempts a
          LEFT JOIN privacy_identity_verification_decisions d
            ON d.organization_id = a.organization_id
            AND d.verification_id = a.id
          WHERE a.organization_id = ${orgId}::uuid
            AND a.request_id = ${requestId}::uuid
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT 1
        `;

        const latestAttemptValid = isLatestIdentityVerificationValid(
          latestAttempt[0] ?? null,
        );

        if (!canProceedAfterIdentityVerification(
          true,
          latestAttemptValid,
        )) {
          throw new ConflictError(
            "Identity verification must be approved before this request can enter processing.",
          );
        }
      }

      if (patch.assignedTo) {
        const member = await tx.$queryRaw<{id:string}[]>`SELECT id FROM memberships WHERE organization_id=${orgId}::uuid AND user_id=${patch.assignedTo}::uuid AND status='active'`;
        if (!member.length) throw new BadRequestError("Assignee must be an active member of this organization.");
      }
      const updated = await tx.$queryRaw<Record<string, unknown>[]>`UPDATE privacy_requests SET
        status=COALESCE(${patch.status ?? null}::privacy_request_status,status),
        assigned_to=CASE WHEN ${patch.assignedTo === undefined} THEN assigned_to ELSE ${patch.assignedTo ?? null}::uuid END,
        resolution_note=CASE WHEN ${patch.resolutionNote === undefined} THEN resolution_note ELSE ${patch.resolutionNote ?? null} END,
        due_at=CASE WHEN ${patch.dueAt === undefined} THEN due_at ELSE ${patch.dueAt ? new Date(patch.dueAt) : null} END,
        completed_at=CASE WHEN ${patch.status === "COMPLETED" || patch.status === "REJECTED" || patch.status === "CANCELLED" ? true : false} THEN now() ELSE completed_at END,
        updated_at=now()
        WHERE organization_id=${orgId}::uuid AND id=${requestId}::uuid
        RETURNING id, status, assigned_to AS "assignedTo", due_at AS "dueAt", updated_at AS "updatedAt"`;
      await tx.$executeRaw`INSERT INTO privacy_request_events (organization_id, request_id, actor_user_id, event_type, event_data) VALUES (${orgId}::uuid, ${requestId}::uuid, ${userId}::uuid, 'REQUEST_UPDATED', ${JSON.stringify({ fields: Object.keys(patch), status: patch.status ?? null })}::jsonb)`;
      await this.enqueueWebhook(tx, orgId, 'privacy_request.updated', { requestId, status: patch.status ?? current[0]!.status });
      return updated[0];
    });
  }

  async createVerification(
    orgId: string,
    userId: string,
    requestId: string,
    input: { method: string; evidenceReference?: string; expiresAt?: string },
  ) {
    if (input.expiresAt && new Date(input.expiresAt).getTime() <= Date.now()) {
      throw new BadRequestError("Verification expiry must be in the future.");
    }

    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const request = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM privacy_requests
        WHERE organization_id = ${orgId}::uuid
          AND id = ${requestId}::uuid
        FOR UPDATE
      `;
      if (!request.length) throw new NotFoundError("Privacy request not found.");

      const member = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM memberships
        WHERE organization_id = ${orgId}::uuid
          AND user_id = ${userId}::uuid
          AND status = 'active'
      `;
      if (!member.length) throw new BadRequestError("An active organization membership is required.");

      const rows = await tx.$queryRaw<Record<string, unknown>[]>`
        INSERT INTO privacy_identity_verification_attempts
          (organization_id, request_id, method, evidence_reference, submitted_by, expires_at, created_at)
        VALUES (
          ${orgId}::uuid,
          ${requestId}::uuid,
          ${input.method},
          ${input.evidenceReference ?? null},
          ${userId}::uuid,
          ${input.expiresAt ? new Date(input.expiresAt) : null},
          clock_timestamp()
        )
        RETURNING id, method, evidence_reference AS "evidenceReference",
          submitted_by AS "submittedBy", expires_at AS "expiresAt",
          created_at AS "createdAt"
      `;

      await tx.$executeRaw`
        INSERT INTO privacy_request_events
          (organization_id, request_id, actor_user_id, event_type, event_data)
        VALUES (
          ${orgId}::uuid, ${requestId}::uuid, ${userId}::uuid,
          'IDENTITY_VERIFICATION_SUBMITTED',
          ${JSON.stringify({ verificationId: rows[0]!.id, method: input.method })}::jsonb
        )
      `;

      return rows[0];
    });
  }

  async listVerifications(orgId: string, userId: string, requestId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const request = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM privacy_requests
        WHERE organization_id = ${orgId}::uuid
          AND id = ${requestId}::uuid
      `;
      if (!request.length) throw new NotFoundError("Privacy request not found.");

      return tx.$queryRaw`
        SELECT
          a.id,
          a.method,
          a.evidence_reference AS "evidenceReference",
          a.submitted_by AS "submittedBy",
          a.expires_at AS "expiresAt",
          a.created_at AS "createdAt",
          d.id AS "decisionId",
          d.decision,
          d.reviewer_user_id AS "reviewerUserId",
          d.reviewer_note AS "reviewerNote",
          d.decided_at AS "decidedAt"
        FROM privacy_identity_verification_attempts a
        LEFT JOIN privacy_identity_verification_decisions d
          ON d.organization_id = a.organization_id
          AND d.verification_id = a.id
        WHERE a.organization_id = ${orgId}::uuid
          AND a.request_id = ${requestId}::uuid
        ORDER BY a.created_at DESC
      `;
    });
  }

  async reviewVerification(
    orgId: string,
    userId: string,
    requestId: string,
    verificationId: string,
    input: { decision: string; reviewerNote: string },
  ) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const request = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM privacy_requests
        WHERE organization_id = ${orgId}::uuid
          AND id = ${requestId}::uuid
        FOR UPDATE
      `;
      if (!request.length) throw new NotFoundError("Privacy request not found.");

      const attempt = await tx.$queryRaw<{ id: string; expired: boolean; submitted_by: string }[]>`
        SELECT
          id,
          submitted_by,
          (expires_at IS NOT NULL AND expires_at <= now()) AS expired
        FROM privacy_identity_verification_attempts
        WHERE organization_id = ${orgId}::uuid
          AND request_id = ${requestId}::uuid
          AND id = ${verificationId}::uuid
      `;
      // No row lock here: attempts are immutable and the app role (correctly) has no UPDATE privilege,
      // which PostgreSQL requires for FOR UPDATE/SHARE. Concurrent reviews are serialised by the
      // privacy_requests FOR UPDATE lock above and by UNIQUE (organization_id, verification_id).
      if (!attempt.length) throw new NotFoundError("Verification attempt not found.");
      if (attempt[0]!.expired) throw new ConflictError("This verification attempt has expired.");

      const member = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM memberships
        WHERE organization_id = ${orgId}::uuid
          AND user_id = ${userId}::uuid
          AND status = 'active'
      `;
      if (!member.length) throw new BadRequestError("An active organization membership is required.");
      if (attempt[0]!.submitted_by === userId) {
        throw new BadRequestError("The verification submitter cannot review their own attempt.");
      }

      const existing = await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM privacy_identity_verification_decisions
        WHERE organization_id = ${orgId}::uuid
          AND verification_id = ${verificationId}::uuid
      `;
      if (existing.length) throw new ConflictError("This verification attempt has already been reviewed.");

      const rows = await tx.$queryRaw<Record<string, unknown>[]>`
        INSERT INTO privacy_identity_verification_decisions
          (organization_id, verification_id, decision, reviewer_user_id, reviewer_note)
        VALUES (
          ${orgId}::uuid,
          ${verificationId}::uuid,
          ${input.decision},
          ${userId}::uuid,
          ${input.reviewerNote}
        )
        RETURNING id, verification_id AS "verificationId", decision,
          reviewer_user_id AS "reviewerUserId", reviewer_note AS "reviewerNote",
          decided_at AS "decidedAt"
      `;

      await tx.$executeRaw`
        INSERT INTO privacy_request_events
          (organization_id, request_id, actor_user_id, event_type, event_data)
        VALUES (
          ${orgId}::uuid, ${requestId}::uuid, ${userId}::uuid,
          'IDENTITY_VERIFICATION_REVIEWED',
          ${JSON.stringify({
            verificationId,
            decision: input.decision,
          })}::jsonb
        )
      `;

      return rows[0];
    });
  }

  private async enqueueWebhook(tx: import("../../database/index.js").TenantTx, orgId: string, eventType: string, payload: Record<string, unknown>) {
    const endpoints = await tx.webhookEndpoint.findMany({ where: { organizationId: orgId, isActive: true, events: { has: eventType } }, select: { id: true } });
    if (endpoints.length) await tx.webhookDelivery.createMany({ data: endpoints.map(endpoint => ({ organizationId: orgId, endpointId: endpoint.id, eventType, payload: payload as Prisma.InputJsonValue })) });
  }

  async addComment(orgId: string, userId: string, requestId: string, body: string, visibility: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const exists = await tx.$queryRaw<{id:string}[]>`SELECT id FROM privacy_requests WHERE organization_id=${orgId}::uuid AND id=${requestId}::uuid`;
      if (!exists.length) throw new NotFoundError("Privacy request not found.");
      const rows = await tx.$queryRaw<Record<string, unknown>[]>`INSERT INTO privacy_request_comments (organization_id, request_id, author_user_id, body, visibility) VALUES (${orgId}::uuid, ${requestId}::uuid, ${userId}::uuid, ${body}, ${visibility}::privacy_comment_visibility) RETURNING id, body, visibility, created_at AS "createdAt"`;
      await tx.$executeRaw`INSERT INTO privacy_request_events (organization_id, request_id, actor_user_id, event_type, event_data) VALUES (${orgId}::uuid, ${requestId}::uuid, ${userId}::uuid, 'COMMENT_ADDED', ${JSON.stringify({ visibility })}::jsonb)`;
      return rows[0];
    });
  }
}
