import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DsrPermissions as P } from '../../src/modules/privacy/dsr-workflow/domain/permissions';
import type { Actor } from '../../src/modules/privacy/dsr-workflow/domain/types';
import { configureDsrWorkflow, noopStaffNotifier, unconfiguredSubjectNotifier } from '../../src/modules/privacy/dsr-workflow/infra/integration';
import type { EvidenceStorage } from '../../src/modules/privacy/dsr-workflow/infra/storage';
import * as approvals from '../../src/modules/privacy/dsr-workflow/services/approval.service';
import * as comms from '../../src/modules/privacy/dsr-workflow/services/communication.service';
import * as evidence from '../../src/modules/privacy/dsr-workflow/services/evidence.service';
import * as fulfillment from '../../src/modules/privacy/dsr-workflow/services/fulfillment.service';
import * as sla from '../../src/modules/privacy/dsr-workflow/services/slaPolicy.service';
import * as tasks from '../../src/modules/privacy/dsr-workflow/services/task.service';
import * as workflow from '../../src/modules/privacy/dsr-workflow/services/workflow.service';
import * as audit from '../../src/modules/privacy/dsr-workflow/services/audit.service';
import { testDatabaseUrl } from './testDbGuard';

/**
 * End-to-end through the real services and Prisma, against a dedicated test
 * database with the migration applied, connected as the NON-superuser app role.
 *
 *   DSR_TEST_DATABASE_URL=postgresql://consentos_app:...@localhost/consentos_dsr_test npx vitest run tests/integration
 *
 * ADAPT: getRequest / isIdentityVerified below target the stub DataSubjectRequest
 * model. Point them at your real tables (same adapter you use in production).
 */
const url = testDatabaseUrl();
const d = url ? describe : describe.skip;

d('DSR workflow end-to-end (real services + Prisma)', () => {
  let prisma: PrismaClient;
  const files = new Map<string, Buffer>();
  const memStorage: EvidenceStorage = {
    put: async (k, b) => void files.set(k, b),
    get: async (k) => files.get(k)!,
    remove: async (k) => void files.delete(k),
  };
  const orgA = randomUUID();
  const orgB = randomUUID();
  const reqA = randomUUID();
  const verified = new Set<string>([reqA]);
  const all = new Set<string>(Object.values(P));
  const mk = (org: string, perms: Set<string> = all): Actor => ({ id: randomUUID(), organizationId: org, permissions: perms });
  const manager = mk(orgA);
  const preparer = mk(orgA);
  const reviewer = mk(orgA);
  const approver = mk(orgA);
  const outsider = mk(orgB);
  const readOnly = mk(orgA, new Set([P.READ]));
  const members = new Map([manager, preparer, reviewer, approver, readOnly, outsider].map((a) => [a.id, a]));

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: url! } } });
    configureDsrWorkflow({
      prisma,
      resolveActor: () => null,
      getRequest: async (tx, organizationId, id) => {
        const r = await tx.dataSubjectRequest.findFirst({ where: { id, organizationId } });
        return r && { id: r.id, organizationId: r.organizationId, type: r.type as 'ACCESS', receivedAt: r.receivedAt, jurisdiction: r.jurisdiction };
      },
      isIdentityVerified: async (_tx, _org, id) => verified.has(id),
      getUserPermissions: async (_tx, org, userId) => {
        const m = members.get(userId);
        return m && m.organizationId === org ? m.permissions : null;
      },
      listActiveOrganizationIds: async () => [orgA, orgB],
      subjectNotifier: unconfiguredSubjectNotifier,
      staffNotifier: noopStaffNotifier,
      storage: memStorage,
    });
    await prisma.organization.createMany({ data: [{ id: orgA }, { id: orgB }] });
    await prisma.dataSubjectRequest.create({ data: { id: reqA, organizationId: orgA, type: 'ACCESS', receivedAt: new Date() } });
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('refuses to start without an SLA policy (no hardcoded deadline)', async () => {
    await expect(workflow.initializeWorkflow(manager, reqA)).rejects.toThrow(/No active SLA policy/);
  });

  it('runs the full ACCESS lifecycle with separation of duties', async () => {
    await sla.upsertPolicy(manager, {
      requestType: 'ACCESS', name: 'Access 30d', responseDays: 30, dayType: 'CALENDAR', atRiskThresholdPct: 80,
      allowClockPause: true, maxExtensions: 1, maxExtensionDays: 30, reminderOffsetDays: [7, 1], holidays: [], requireSeparationOfDuties: true,
    });
    const wf = await workflow.initializeWorkflow(manager, reqA);
    expect(wf.stage).toBe('INTAKE_VERIFIED');

    // Invalid transition is rejected
    await expect(workflow.transitionStage(manager, reqA, 'RESPONDED', {})).rejects.toThrow(/Cannot move/);

    await workflow.transitionStage(manager, reqA, 'DISCOVERY', {});
    const task = await tasks.createTask(manager, reqA, { type: 'DISCOVERY', title: 'Search CRM', systemName: 'CRM', assigneeId: preparer.id });
    await expect(workflow.transitionStage(manager, reqA, 'FULFILLMENT', {})).rejects.toThrow(/discovery task/);
    await expect(tasks.updateTask(preparer, task.id, { status: 'COMPLETED' })).rejects.toThrow(/Record the search/);
    await tasks.recordDiscovery(preparer, reqA, { taskId: task.id, systemName: 'CRM', searchCriteriaSummary: 'verified email', result: 'DATA_FOUND', recordCountEstimate: 12 });
    await tasks.updateTask(preparer, task.id, { status: 'COMPLETED' });
    await workflow.transitionStage(manager, reqA, 'FULFILLMENT', {});

    // Preparer completes checklist + uploads the export
    const f0 = await fulfillment.getFulfillment(preparer, reqA);
    for (const i of f0.checklist as unknown as Array<{ key: string; required: boolean }>)
      if (i.required && i.key !== 'export_prepared') await fulfillment.updateChecklistItem(preparer, reqA, i.key, { done: true });
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(32)]);
    const exportFile = await evidence.uploadEvidence(preparer, reqA, { category: 'EXPORT', fileName: 'access.pdf', mimeType: 'application/pdf', data: pdf, isSubjectDeliverable: true });
    await fulfillment.submitForReview(preparer, reqA, 'Compiled CRM records and redacted third parties.');

    // Preparer cannot self-review; reviewer verifies
    await expect(fulfillment.reviewFulfillment(preparer, reqA, { verified: true, note: 'looks fine' })).rejects.toThrow(/different person/);
    await fulfillment.reviewFulfillment(reviewer, reqA, { verified: true, note: 'Checked redactions' });

    // Final approval: submitter, preparer and reviewer are all blocked
    const final = await approvals.requestApproval(manager, reqA, { stage: 'FINAL_RESPONSE' });
    for (const who of [manager, preparer, reviewer])
      await expect(approvals.decideApproval(who, final.id, { decision: 'APPROVE' })).rejects.toThrow(/cannot approve|prepared or verified/);
    await expect(approvals.decideApproval(readOnly, final.id, { decision: 'APPROVE' })).rejects.toThrow(/permission/);
    await expect(approvals.decideApproval(approver, final.id, { decision: 'REJECT' })).rejects.toThrow(/justification/);
    await approvals.decideApproval(approver, final.id, { decision: 'APPROVE' });

    // Export cannot be released before EXPORT_RELEASE approval
    await expect(evidence.createExportGrant(manager, exportFile.id, { ttlHours: 24, maxDownloads: 1 })).rejects.toThrow(/not been approved/);
    const rel = await approvals.requestApproval(manager, reqA, { stage: 'EXPORT_RELEASE', subjectEntityId: exportFile.id });
    await expect(approvals.decideApproval(preparer, rel.id, { decision: 'APPROVE' })).rejects.toThrow();
    await approvals.decideApproval(approver, rel.id, { decision: 'APPROVE' });
    const grant = await evidence.createExportGrant(manager, exportFile.id, { ttlHours: 24, maxDownloads: 1 });
    expect((await evidence.redeemExportGrant(grant.token)).data.equals(pdf)).toBe(true);
    await expect(evidence.redeemExportGrant(grant.token)).rejects.toThrow(/not found/); // max downloads reached

    // Completion notice stops the clock and marks RESPONDED
    await comms.addInternalNote(manager, reqA, 'COMMENT', 'INTERNAL: do not show requester');
    await comms.sendSubjectMessage(manager, reqA, 'COMPLETION_NOTICE', 'Your access request is complete.');
    const ws = await workflow.getWorkspace(manager, reqA);
    expect(ws.workflow.stage).toBe('RESPONDED');
    expect(ws.sla.status).toBe('MET');

    // Subject view never contains internal notes or reviewer notes
    const subjectView = await comms.listMessagesForSubject(orgA, reqA);
    expect(JSON.stringify(subjectView)).not.toMatch(/INTERNAL: do not show|Checked redactions/);
    expect(subjectView.some((m) => m.kind === 'COMPLETION_NOTICE')).toBe(true);

    // Audit chain is intact
    expect((await audit.verifyOrganizationAuditChain(manager)).valid).toBe(true);
  });

  it('isolates tenants at the service layer (404, not 403)', async () => {
    await expect(workflow.getWorkspace(outsider, reqA)).rejects.toThrow(/not found/);
    await expect(tasks.createTask(outsider, reqA, { type: 'OTHER', title: 'sneaky' })).rejects.toThrow(/not found/);
    const evs = await evidence.listEvidence(manager, reqA);
    await expect(evidence.downloadEvidence(outsider, evs[0].id)).rejects.toThrow(/not found/);
    await expect(comms.listMessagesForSubject(orgB, reqA)).resolves.toEqual([]);
  });

  it('enforces RBAC for users without permissions', async () => {
    await expect(tasks.createTask(readOnly, reqA, { type: 'OTHER', title: 'x' })).rejects.toThrow(/permission/);
    await expect(evidence.listEvidence(readOnly, reqA)).rejects.toThrow(/permission/);
  });
});
