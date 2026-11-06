import type { Db } from '../../database/index.js';
import type { DsrIntegration, DsrRequestContext } from './dsr-workflow/infra/integration.js';
import type { Actor, DsrRequestType } from './dsr-workflow/domain/types.js';
import { unconfiguredSubjectNotifier, noopStaffNotifier } from './dsr-workflow/infra/integration.js';
import type { EvidenceStorage } from './dsr-workflow/infra/storage.js';

const ALLOWED_DSR_TYPES = new Set<string>(['ACCESS', 'DATA_PORTABILITY', 'RECTIFICATION', 'ERASURE', 'RESTRICTION', 'OBJECTION', 'GRIEVANCE']);

/**
 * Build the DSR bridge using ConsentOS's authenticated request and permission resolver.
 * Pass an encrypted private storage implementation. This adapter intentionally does not
 * invent an evidence key or local storage location.
 */
export function createConsentOsDsrIntegration(args: {
  db: Db;
  storage: EvidenceStorage;
}): DsrIntegration {
  const { db, storage } = args;
  return {
    prisma: db,
    resolveActor(req: DsrRequestContext): Actor | null {
      const auth = req.auth;
      const org = req.org;
      if (!auth?.userId || !org?.orgId) return null;
      return { id: auth.userId, organizationId: org.orgId, permissions: org.permissions };
    },
    async getRequest(tx, organizationId, requestId) {
      const rows = await tx.$queryRaw<Array<{ id: string; organizationId: string; requestType: string; createdAt: Date; jurisdiction: string | null }>>`
        SELECT id, organization_id AS "organizationId", request_type::text AS "requestType",
               created_at AS "createdAt", jurisdiction
        FROM privacy_requests
        WHERE organization_id = ${organizationId}::uuid AND id = ${requestId}::uuid
        LIMIT 1`;
      const row = rows[0];
      if (!row || !ALLOWED_DSR_TYPES.has(row.requestType)) return null;
      return { id: row.id, organizationId: row.organizationId, type: row.requestType as DsrRequestType, receivedAt: row.createdAt, jurisdiction: row.jurisdiction };
    },
    async isIdentityVerified(tx, organizationId, requestId) {
      const rows = await tx.$queryRaw<Array<{ decision: string | null; expiresAt: Date | null }>>`
        SELECT d.decision, a.expires_at AS "expiresAt"
        FROM privacy_identity_verification_attempts a
        LEFT JOIN privacy_identity_verification_decisions d
          ON d.organization_id = a.organization_id AND d.verification_id = a.id
        WHERE a.organization_id = ${organizationId}::uuid AND a.request_id = ${requestId}::uuid
        ORDER BY a.created_at DESC, a.id DESC LIMIT 1`;
      const latest = rows[0];
      return !!latest && latest.decision === 'VERIFIED' && (!latest.expiresAt || latest.expiresAt > new Date());
    },
    async getUserPermissions(tx, organizationId, userId) {
      const membership = await tx.membership.findFirst({
        where: { organizationId, userId, status: 'active' },
        select: { role: { select: { permissions: { select: { permissionKey: true } } } } },
      });
      return membership ? new Set(membership.role.permissions.map((p) => p.permissionKey)) : null;
    },
    // Background sweep is deliberately not wired by this adapter. A privileged system-job
    // runner must enumerate tenant IDs through an explicitly reviewed system access path.
    async listActiveOrganizationIds() { return []; },
    subjectNotifier: unconfiguredSubjectNotifier,
    staffNotifier: noopStaffNotifier,
    storage,
  };
}
