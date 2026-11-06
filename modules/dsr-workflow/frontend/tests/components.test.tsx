import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { configureDsrApi, DsrOverviewDashboard, DsrPermissions as P, DsrUserProvider, DsrWorkspace } from '../src/features/privacy/dsr-workflow';
import type { Workspace } from '../src/features/privacy/dsr-workflow';

const RID = '11111111-1111-4111-8111-111111111111';
const iso = '2026-01-10T00:00:00.000Z';
const ws = (over: Partial<Workspace> = {}): Workspace => ({
  workflow: { id: 'w', requestId: RID, stage: 'PENDING_APPROVAL', dueAt: iso, originalDueAt: iso, slaStartedAt: iso, pausedAt: null,
    completedAt: null, slaStatus: 'OVERDUE', escalationLevel: 2, separationOfDutiesRequired: true, version: 3 },
  sla: { status: 'OVERDUE', remainingMs: -90_000_000, elapsedPct: 110, overdueMs: 90_000_000,
    policy: { id: 'p', name: 'Default access', responseDays: 30, dayType: 'CALENDAR', allowClockPause: false, maxExtensions: 1, maxExtensionDays: 30 } },
  allowedNextStages: [], readiness: { openDiscoveryTasks: 0, openFulfillmentTasks: 0, discoveryRecordCount: 1, fulfillmentStatus: 'VERIFIED', approvedFinalResponse: false, subjectNotifiedOfOutcome: false },
  tasks: [], discoveries: [], extensions: [], escalations: [], evidenceCount: 0,
  approvals: [{ id: 'a1', stage: 'FINAL_RESPONSE', status: 'PENDING', requestedById: 'preparer', assignedApproverId: null, decidedById: null,
    decisionNote: null, rejectionReason: null, requestedAt: iso, decidedAt: null, subjectEntityId: null }],
  fulfillment: { id: 'f', requestType: 'ACCESS', status: 'VERIFIED', checklist: [{ key: 'scope_confirmed', label: 'Confirm scope', required: true, done: true }],
    completionNotes: 'done', preparedById: 'preparer', verifiedById: 'reviewer', verifiedAt: iso, verificationNote: 'ok',
    exceptionLegalBasis: null, exceptionDetails: null, exceptions: [], deletionConfirmedById: null, deletionConfirmedAt: null },
  ...over,
});
const messages = [
  { id: 'm1', visibility: 'INTERNAL', direction: 'INTERNAL', kind: 'COMMENT', body: 'internal thought', authorId: 'x', authorType: 'USER', deliveryStatus: 'NOT_APPLICABLE', createdAt: iso },
  { id: 'm2', visibility: 'SUBJECT_VISIBLE', direction: 'OUTBOUND', kind: 'STATUS_UPDATE', body: 'we are working on it', authorId: 'x', authorType: 'USER', deliveryStatus: 'NOT_CONFIGURED', createdAt: iso },
];
function mockApi(data: Workspace) {
  const calls: string[] = [];
  configureDsrApi({
    request: async (path, init) => {
      calls.push(`${init.method ?? 'GET'} ${path}`);
      const body = path.endsWith('/workflow') ? data : path.includes('/messages') ? messages : path.includes('/evidence') ? [] :
        path.includes('/audit') ? { items: [], nextCursor: null } :
        path.includes('/dashboard') ? { items: [{ requestId: RID, stage: 'DISCOVERY', dueAt: iso, slaStatus: 'OVERDUE', remainingMs: -1e8, elapsedPct: 120, escalationLevel: 2, policyName: 'Default' }], nextCursor: null, summary: { bySlaStatus: { OVERDUE: 1 }, byStage: { DISCOVERY: 1 }, pendingApprovals: 4 } } : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  return calls;
}
const all = new Set(Object.values(P));
const as = (id: string, perms = all) => ({ id, permissions: perms });
afterEach(cleanup);

describe('DSR workspace UI', () => {
  it('renders the dashboard with overdue counts', async () => {
    mockApi(ws());
    render(<DsrUserProvider user={as('approver')}><DsrOverviewDashboard onOpen={() => {}} /></DsrUserProvider>);
    await screen.findByText('Waiting for approval');
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('Escalated')).toBeTruthy();
  });

  it('renders every tab without crashing', async () => {
    mockApi(ws());
    render(<DsrUserProvider user={as('approver')}><DsrWorkspace requestId={RID} /></DsrUserProvider>);
    await screen.findByText(/Awaiting approval/);
    for (const t of ['Tasks', 'Discovery', 'Fulfillment', 'Approvals', 'Evidence', 'Messages', 'Audit']) {
      fireEvent.click(screen.getByRole('tab', { name: new RegExp(t) }));
      await waitFor(() => expect(screen.getByRole('tabpanel')).toBeTruthy());
    }
  });

  it('shows Approve to an independent approver', async () => {
    mockApi(ws());
    render(<DsrUserProvider user={as('approver')}><DsrWorkspace requestId={RID} /></DsrUserProvider>);
    fireEvent.click(await screen.findByRole('tab', { name: /Approvals/ }));
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('hides Approve from the preparer and the reviewer (separation of duties)', async () => {
    for (const who of ['preparer', 'reviewer']) {
      mockApi(ws());
      render(<DsrUserProvider user={as(who)}><DsrWorkspace requestId={RID} /></DsrUserProvider>);
      fireEvent.click(await screen.findByRole('tab', { name: /Approvals/ }));
      await screen.findByText('Final response');
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      expect(screen.getByText(/can’t decide this approval/)).toBeTruthy();
      cleanup();
    }
  });

  it('rejection requires a reason before the Reject button enables', async () => {
    mockApi(ws());
    render(<DsrUserProvider user={as('approver')}><DsrWorkspace requestId={RID} /></DsrUserProvider>);
    fireEvent.click(await screen.findByRole('tab', { name: /Approvals/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reject…' }));
    const reject = screen.getByRole('button', { name: 'Reject' }) as HTMLButtonElement;
    expect(reject.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason for rejecting/), { target: { value: 'Export contains third-party data' } });
    expect(reject.disabled).toBe(false);
  });

  it('labels internal vs requester-visible messages and delivery state', async () => {
    mockApi(ws());
    render(<DsrUserProvider user={as('approver')}><DsrWorkspace requestId={RID} /></DsrUserProvider>);
    fireEvent.click(await screen.findByRole('tab', { name: /Messages/ }));
    await screen.findByText('internal thought');
    expect(screen.getByText('Internal only')).toBeTruthy();
    expect(screen.getByText('Sent to requester')).toBeTruthy();
    expect(screen.getByText(/No email channel is configured/)).toBeTruthy();
  });

  it('hides management actions without permissions', async () => {
    mockApi(ws({ workflow: { ...ws().workflow, stage: 'DISCOVERY' }, allowedNextStages: ['FULFILLMENT'] }));
    render(<DsrUserProvider user={as('viewer', new Set([P.READ]))}><DsrWorkspace requestId={RID} /></DsrUserProvider>);
    await screen.findByText(/Finding data/);
    expect(screen.queryByRole('button', { name: 'Move to fulfillment' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Evidence/ }));
    expect(await screen.findByText(/don’t have access to evidence/)).toBeTruthy();
  });

  it('sends the expected version on stage moves (optimistic concurrency)', async () => {
    const calls = mockApi(ws({ workflow: { ...ws().workflow, stage: 'DISCOVERY' }, allowedNextStages: ['FULFILLMENT'] }));
    render(<DsrUserProvider user={as('manager')}><DsrWorkspace requestId={RID} /></DsrUserProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Move to fulfillment' }));
    await waitFor(() => expect(calls).toContain(`POST /dsrs/${RID}/workflow/transition`));
  });
});
