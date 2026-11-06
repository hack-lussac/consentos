/**
 * DSR Fulfillment & Approval Workflow — public surface of the module.
 * Wired in src/routes/api.ts (staff router + public portal/export routers) and in
 * src/modules/privacy/dsr-sla-worker-main.ts (SLA sweep). See docs/dsr/ARCHITECTURE.md.
 */
export * from './domain/types.js';
export { DsrPermissions } from './domain/permissions.js';
export { configureDsrWorkflow, unconfiguredSubjectNotifier, noopStaffNotifier } from './infra/integration.js';
export type { DsrIntegration, SubjectNotifier, StaffNotifier } from './infra/integration.js';
export { EncryptedLocalStorage } from './infra/storage.js';
export type { EvidenceStorage } from './infra/storage.js';
export { buildDsrWorkflowRouter, buildSubjectPortalRouter, buildExportDownloadRouter } from './http/routes.js';
export { runSlaSweep, type SlaSweepSummary } from './jobs/slaSweep.job.js';
export { initializeWorkflow } from './services/workflow.service.js';
