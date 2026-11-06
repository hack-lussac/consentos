import { useState } from 'react';
import { DsrApiError, dsrApi } from '../api/client';
import type { WorkflowStage } from '../api/types';
import { P, useAction, useDsrUser, useLoad } from '../hooks/useDsr';
import { ApprovalPanel } from './ApprovalPanel';
import { AuditHistory } from './AuditHistory';
import { CommunicationTimeline } from './CommunicationTimeline';
import { DiscoveryPanel } from './DiscoveryPanel';
import { EvidencePanel } from './EvidencePanel';
import { FulfillmentChecklist } from './FulfillmentChecklist';
import { fmtDate, STAGE_ACTION, STAGE_LABEL } from './format';
import { TaskPanel } from './TaskPanel';
import { ErrorNote, SlaBadge } from './ui';

const TABS = ['Tasks', 'Discovery', 'Fulfillment', 'Approvals', 'Evidence', 'Messages', 'Audit'] as const;
type Tab = (typeof TABS)[number];

/** Request detail workspace. Mount inside your existing request detail route. */
export function DsrWorkspace({ requestId }: { requestId: string }) {
  const { can } = useDsrUser();
  const [tab, setTab] = useState<Tab>('Tasks');
  const ws = useLoad(() => dsrApi.workspace(requestId), [requestId]);
  const act = useAction(ws.reload);
  const [closeReason, setCloseReason] = useState('');

  const notStarted = ws.error && !ws.data;
  if (notStarted) {
    return (
      <div className="dsr-workspace">
        <ErrorNote message={ws.error} />
        {can(P.MANAGE) && (
          <button type="button" className="dsr-btn dsr-btn--primary" disabled={act.pending}
            onClick={() => act.run(() => dsrApi.initialize(requestId))}>
            Start fulfillment workflow
          </button>
        )}
        <ErrorNote message={act.error} />
        <p className="dsr-muted">The workflow starts once identity verification is complete and an SLA policy exists for this request type.</p>
      </div>
    );
  }
  if (!ws.data) return <p className="dsr-muted">Loading request…</p>;

  const { workflow: wf, sla, readiness } = ws.data;
  const move = (to: WorkflowStage, reason?: string) =>
    act.run(async () => {
      try {
        await dsrApi.transition(requestId, to, reason, wf.version);
      } catch (e) {
        if (e instanceof DsrApiError && e.code === 'CONFLICT') await ws.reload();
        throw e;
      }
    });

  const blockers: string[] = [];
  if (wf.stage === 'DISCOVERY') {
    if (readiness.openDiscoveryTasks) blockers.push(`${readiness.openDiscoveryTasks} discovery task(s) open`);
    if (!readiness.discoveryRecordCount) blockers.push('No system searches recorded yet');
  }
  if (wf.stage === 'FULFILLMENT' && readiness.fulfillmentStatus !== 'VERIFIED' && readiness.fulfillmentStatus !== 'EXCEPTION')
    blockers.push('Fulfillment needs reviewer verification before approval');

  return (
    <div className="dsr-workspace">
      <header className="dsr-ws-head">
        <div>
          <p className="dsr-ws-head__stage">{STAGE_LABEL[wf.stage]}</p>
          <h2>Request {requestId.slice(0, 8)}</h2>
          <p className="dsr-muted">
            Due {fmtDate(wf.dueAt)}
            {wf.dueAt !== wf.originalDueAt && <> (originally {fmtDate(wf.originalDueAt)})</>} under “{sla.policy.name}”
          </p>
        </div>
        <div className="dsr-ws-head__sla">
          <SlaBadge status={sla.status} remainingMs={sla.remainingMs} />
          <div className="dsr-meter" role="meter" aria-label="Time used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(sla.elapsedPct, 100)}>
            <span style={{ width: `${Math.min(sla.elapsedPct, 100)}%` }} className={`dsr-meter__fill dsr-meter__fill--${sla.status.toLowerCase()}`} />
          </div>
          {wf.escalationLevel > 0 && <span className="dsr-escalation">Escalation level {wf.escalationLevel}</span>}
        </div>
      </header>

      {can(P.MANAGE) && ws.data.allowedNextStages.length > 0 && (
        <div className="dsr-stage-actions">
          {ws.data.allowedNextStages.filter((s) => s !== 'CLOSED').map((to) => (
            <button key={to} type="button" className="dsr-btn" disabled={act.pending} onClick={() => move(to)}>
              {STAGE_ACTION[to] ?? STAGE_LABEL[to]}
            </button>
          ))}
          {ws.data.allowedNextStages.includes('CLOSED') && (
            <span className="dsr-inline-form">
              {wf.stage === 'AWAITING_SUBJECT_INFO' && (
                <input aria-label="Closure reason" placeholder="Reason for closing" value={closeReason} onChange={(e) => setCloseReason(e.target.value)} />
              )}
              <button type="button" className="dsr-btn" disabled={act.pending || (wf.stage === 'AWAITING_SUBJECT_INFO' && !closeReason.trim())}
                onClick={() => move('CLOSED', closeReason.trim() || undefined)}>
                Close request
              </button>
            </span>
          )}
        </div>
      )}
      {blockers.length > 0 && (
        <ul className="dsr-blockers" aria-label="Before you can continue">
          {blockers.map((b) => <li key={b}>{b}</li>)}
        </ul>
      )}
      <ErrorNote message={act.error} />

      <nav className="dsr-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" type="button" aria-selected={tab === t} className="dsr-tab" onClick={() => setTab(t)}>
            {t}
            {t === 'Approvals' && ws.data!.approvals.some((a) => a.status === 'PENDING') && <span className="dsr-tab__dot" aria-label="pending" />}
          </button>
        ))}
      </nav>
      <div role="tabpanel" className="dsr-tabpanel">
        {tab === 'Tasks' && <TaskPanel requestId={requestId} ws={ws.data} onChange={ws.reload} />}
        {tab === 'Discovery' && <DiscoveryPanel requestId={requestId} ws={ws.data} onChange={ws.reload} />}
        {tab === 'Fulfillment' && <FulfillmentChecklist requestId={requestId} ws={ws.data} onChange={ws.reload} />}
        {tab === 'Approvals' && <ApprovalPanel requestId={requestId} ws={ws.data} onChange={ws.reload} />}
        {tab === 'Evidence' && <EvidencePanel requestId={requestId} ws={ws.data} onChange={ws.reload} />}
        {tab === 'Messages' && <CommunicationTimeline requestId={requestId} ws={ws.data} onChange={ws.reload} />}
        {tab === 'Audit' && <AuditHistory requestId={requestId} />}
      </div>
    </div>
  );
}
