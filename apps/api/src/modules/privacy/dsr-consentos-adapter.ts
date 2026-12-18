import type { Logger } from 'pino';
import { withTenant, type Db } from '../../database/index.js';
import type { EmailSender } from '../notifications/index.js';
import type { DsrIntegration, DsrRequestContext } from './dsr-workflow/infra/integration.js';
import { noopStaffNotifier, unconfiguredSubjectNotifier } from './dsr-workflow/infra/integration.js';
import type { Actor, DsrRequestType } from './dsr-workflow/domain/types.js';
import type { EvidenceStorage } from './dsr-workflow/infra/storage.js';

const ALLOWED_DSR_TYPES = new Set<string>(['ACCESS', 'DATA_PORTABILITY', 'RECTIFICATION', 'ERASURE', 'RESTRICTION', 'OBJECTION', 'GRIEVANCE', 'NOMINATION']);

const STAFF_EVENT_LABEL: Record<string, string> = {
  'dsr.task.assigned': 'A DSR task was assigned to you',
  'dsr.approval.assigned': 'A DSR approval is waiting for your decision',
  'dsr.approval.requested': 'A DSR approval was requested',
  'dsr.approval.approved': 'Your DSR approval request was approved',
  'dsr.approval.rejected': 'Your DSR approval request was rejected',
  'dsr.subject.replied': 'The data subject replied to a request',
  'dsr.reminder.deadline_approaching': 'A DSR response deadline is approaching',
  'dsr.sla.escalation_level_1': 'A DSR is at risk of missing its deadline',
  'dsr.sla.escalation_level_2': 'A DSR is overdue',
  'dsr.sla.escalation_level_3': 'A DSR is more than 7 days overdue',
};

/**
 * DSR bridge onto ANTIMORA's database, RBAC, tenant context and email transport.
 * All notifier methods are invoked AFTER the business transaction has committed and look up
 * recipients in their own short, tenant-scoped, read-only transaction.
 */
export function createConsentOsDsrIntegration(args: {
  db: Db;
  storage: EvidenceStorage;
  email?: EmailSender;
  publicWebUrl?: string;
  logger?: Logger;
}): DsrIntegration {
  const { db, storage, email, logger } = args;
  const publicWebUrl = args.publicWebUrl?.replace(/\/+$/, '');

  const subjectContact = (organizationId: string, requestId: string) =>
    withTenant(db, { organizationId, userId: null }, async (tx) => {
      const rows = await tx.$queryRaw<Array<{ email: string; name: string; orgName: string }>>`
        SELECT pr.subject_email::text AS email, pr.subject_name AS name, o.name AS "orgName"
        FROM privacy_requests pr JOIN organizations o ON o.id = pr.organization_id
        WHERE pr.organization_id = ${organizationId}::uuid AND pr.id = ${requestId}::uuid LIMIT 1`;
      return rows[0] ?? null;
    });

  const deliver = async (organizationId: string, requestId: string, build: (c: { email: string; name: string; orgName: string }) => Parameters<EmailSender['send']>[0]) => {
    if (!email) return 'NOT_CONFIGURED' as const;
    const contact = await subjectContact(organizationId, requestId);
    if (!contact) return 'FAILED' as const;
    try {
      await email.send(build(contact));
      return 'SENT' as const;
    } catch (err) {
      logger?.warn({ organizationId, errorName: (err as Error)?.name }, 'DSR subject email delivery failed');
      return 'FAILED' as const;
    }
  };

  return {
    prisma: db,
    publicWebUrl,
    reportError(err, ctx) {
      logger?.error({ ...ctx, errorName: (err as Error)?.name, errorMessage: String((err as Error)?.message ?? '').slice(0, 300) }, 'DSR side effect failed');
    },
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
      // OTHER is a valid privacy-request type but is never silently coerced into one of these.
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
    async listRequestStakeholders(tx, organizationId, requestId) {
      const rows = await tx.$queryRaw<Array<{ user_id: string }>>`
        WITH direct AS (
          SELECT t.assignee_id AS user_id FROM dsr_tasks t
           WHERE t.organization_id = ${organizationId}::uuid AND t.request_id = ${requestId}::uuid
             AND t.assignee_id IS NOT NULL AND t.status IN ('OPEN','IN_PROGRESS','BLOCKED')
          UNION
          SELECT pr.assigned_to FROM privacy_requests pr
           WHERE pr.organization_id = ${organizationId}::uuid AND pr.id = ${requestId}::uuid AND pr.assigned_to IS NOT NULL
        ), active_direct AS (
          SELECT d.user_id FROM direct d JOIN memberships m
            ON m.organization_id = ${organizationId}::uuid AND m.user_id = d.user_id AND m.status = 'active'
        )
        SELECT user_id FROM active_direct
        UNION
        SELECT m.user_id FROM memberships m JOIN role_permissions rp ON rp.role_id = m.role_id
         WHERE m.organization_id = ${organizationId}::uuid AND m.status = 'active' AND rp.permission_key = 'dsr:manage'
           AND NOT EXISTS (SELECT 1 FROM active_direct)
        LIMIT 50`;
      return rows.map((r) => r.user_id);
    },
    async listActiveOrganizationIds(now = new Date()) {
      const rows = await db.$queryRaw<Array<{ organization_id: string }>>`SELECT organization_id FROM dsr_sweep_organization_ids(${now})`;
      return rows.map((r) => r.organization_id);
    },
    subjectNotifier: email
      ? {
          send: ({ organizationId, requestId, kind, body }) =>
            deliver(organizationId, requestId, (c) => ({ template: 'dsr_subject_notice', to: c.email, data: { name: c.name, orgName: c.orgName, kind, body } })),
          sendPortalInvite: ({ organizationId, requestId, link, expiresAt }) =>
            deliver(organizationId, requestId, (c) => ({ template: 'dsr_portal_invite', to: c.email, data: { name: c.name, orgName: c.orgName, link, expiresAt: expiresAt.toISOString() } })),
          sendPortalCode: ({ organizationId, requestId, code, expiresAt }) =>
            deliver(organizationId, requestId, (c) => ({ template: 'dsr_portal_code', to: c.email, data: { name: c.name, orgName: c.orgName, code, expiresAt: expiresAt.toISOString() } })),
        }
      : unconfiguredSubjectNotifier,
    staffNotifier: email
      ? {
          async notify({ organizationId, userIds, event, requestId }) {
            if (!userIds.length) return;
            const recipients = await withTenant(db, { organizationId, userId: null }, (tx) => tx.$queryRaw<Array<{ email: string; name: string; orgName: string }>>`
              SELECT u.email::text AS email, u.display_name AS name, o.name AS "orgName"
              FROM memberships m JOIN users u ON u.id = m.user_id JOIN organizations o ON o.id = m.organization_id
              WHERE m.organization_id = ${organizationId}::uuid AND m.status = 'active' AND m.user_id = ANY(${userIds}::uuid[])`);
            const link = publicWebUrl ? `${publicWebUrl}/o/${organizationId}/dsr?request=${requestId}` : '';
            for (const r of recipients) {
              try {
                await email.send({ template: 'dsr_staff_alert', to: r.email, data: { name: r.name, orgName: r.orgName, event: STAFF_EVENT_LABEL[event] ?? 'DSR update', requestId, link } });
              } catch (err) {
                logger?.warn({ organizationId, event, errorName: (err as Error)?.name }, 'DSR staff email delivery failed');
              }
            }
          },
        }
      : noopStaffNotifier,
    storage,
  };
}
