/**
 * DSR Fulfillment & Approval Workflow — public surface of the module.
 *
 * Wiring example (adapt names to your codebase):
 *
 *   import { prisma } from '../../../lib/prisma.js';
 *   import { authenticate } from '../../../middleware/auth.js';
 *   import {
 *     configureDsrWorkflow, buildDsrWorkflowRouter, buildSubjectPortalRouter,
 *     buildExportDownloadRouter, EncryptedLocalStorage, unconfiguredSubjectNotifier,
 *   } from './modules/privacy/dsr-workflow.js';
 *
 *   configureDsrWorkflow({
 *     prisma,
 *     resolveActor: (req) => req.user
 *       ? { id: req.user.id, organizationId: req.user.organizationId, permissions: new Set(req.user.permissions) }
 *       : null,
 *     getRequest: (tx, organizationId, id) =>
 *       tx.dataSubjectRequest.findFirst({
 *         where: { id, organizationId },
 *         select: { id: true, organizationId: true, type: true, receivedAt: true, jurisdiction: true },
 *       }),
 *     isIdentityVerified: async (tx, organizationId, requestId) =>
 *       (await tx.identityVerification.count({ where: { organizationId, requestId, status: 'VERIFIED' } })) > 0,
 *     getUserPermissions: (tx, orgId, userId) => existingRbac.permissionsFor(tx, orgId, userId),
 *     listActiveOrganizationIds: async () => (await prisma.organization.findMany({ select: { id: true } })).map((o) => o.id),
 *     subjectNotifier: unconfiguredSubjectNotifier,   // replace when email/portal delivery is wired + tested
 *     staffNotifier: existingNotificationAdapter,
 *     storage: new EncryptedLocalStorage(process.env.DSR_EVIDENCE_DIR!, process.env.DSR_EVIDENCE_KEY!, [process.cwd() + '/public']),
 *   });
 *
 *   app.use('/api/privacy', authenticate, buildDsrWorkflowRouter());
 *   app.use('/api/portal/dsr', subjectPortalAuth, buildSubjectPortalRouter((req) => req.subjectSession ?? null));
 *   app.use('/api/public/dsr-exports', rateLimit({ windowMs: 60_000, max: 20 }), buildExportDownloadRouter());
 *   scheduler.every('15m', () => runSlaSweep());
 */
export * from './domain/types.js';
export { DsrPermissions } from './domain/permissions.js';
export { configureDsrWorkflow, unconfiguredSubjectNotifier, noopStaffNotifier } from './infra/integration.js';
export type { DsrIntegration, SubjectNotifier, StaffNotifier } from './infra/integration.js';
export { EncryptedLocalStorage } from './infra/storage.js';
export type { EvidenceStorage } from './infra/storage.js';
export { buildDsrWorkflowRouter, buildSubjectPortalRouter, buildExportDownloadRouter } from './http/routes.js';
export { runSlaSweep } from './jobs/slaSweep.job.js';
export { initializeWorkflow } from './services/workflow.service.js';
