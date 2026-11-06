import { useState } from 'react';
import { dsrApi } from '../api/client';
import type { SlaStatus, WorkflowStage } from '../api/types';
import { useLoad } from '../hooks/useDsr';
import { fmtDate, SLA_LABEL, STAGE_LABEL } from './format';
import { Empty, ErrorNote, SlaBadge } from './ui';

const SLA_ORDER: SlaStatus[] = ['OVERDUE', 'AT_RISK', 'ON_TRACK', 'PAUSED'];

/**
 * DSR overview + SLA dashboard. `onOpen` should navigate using your existing
 * router, e.g. (id) => navigate(`/privacy/requests/${id}`).
 */
export function DsrOverviewDashboard({ onOpen }: { onOpen: (requestId: string) => void }) {
  const [slaStatus, setSlaStatus] = useState<SlaStatus | ''>('');
  const [stage, setStage] = useState<WorkflowStage | ''>('');
  const [assignedToMe, setAssignedToMe] = useState(false);
  const [cursor, setCursor] = useState<string | undefined>();

  const { data, error, loading } = useLoad(
    () => dsrApi.dashboard({ slaStatus: slaStatus || undefined, stage: stage || undefined, assignedToMe, cursor }),
    [slaStatus, stage, assignedToMe, cursor],
  );
  const s = data?.summary;
  const resetPage = () => setCursor(undefined);

  return (
    <div className="dsr-dashboard">
      <header className="dsr-page-head">
        <h2>Request workflow</h2>
        <p>Deadlines, approvals and open work across all verified requests.</p>
      </header>

      <div className="dsr-sla-strip" role="group" aria-label="Filter by deadline status">
        {SLA_ORDER.map((k) => (
          <button
            key={k}
            type="button"
            className={`dsr-sla-tile dsr-sla-tile--${k.toLowerCase()}`}
            aria-pressed={slaStatus === k}
            onClick={() => { setSlaStatus(slaStatus === k ? '' : k); resetPage(); }}
          >
            <span className="dsr-sla-tile__count">{s?.bySlaStatus[k] ?? 0}</span>
            <span className="dsr-sla-tile__label">{SLA_LABEL[k]}</span>
          </button>
        ))}
        <div className="dsr-sla-tile dsr-sla-tile--static">
          <span className="dsr-sla-tile__count">{s?.pendingApprovals ?? 0}</span>
          <span className="dsr-sla-tile__label">Waiting for approval</span>
        </div>
      </div>

      <div className="dsr-toolbar">
        <label>
          Stage{' '}
          <select value={stage} onChange={(e) => { setStage(e.target.value as WorkflowStage | ''); resetPage(); }}>
            <option value="">All stages</option>
            {(Object.keys(STAGE_LABEL) as WorkflowStage[]).map((k) => (
              <option key={k} value={k}>{STAGE_LABEL[k]}{s?.byStage[k] ? ` (${s.byStage[k]})` : ''}</option>
            ))}
          </select>
        </label>
        <label className="dsr-check">
          <input type="checkbox" checked={assignedToMe} onChange={(e) => { setAssignedToMe(e.target.checked); resetPage(); }} />
          Only requests with my tasks or approvals
        </label>
      </div>

      <ErrorNote message={error} />
      {loading && !data ? (
        <p className="dsr-muted">Loading requests…</p>
      ) : data && data.items.length === 0 ? (
        <Empty>No requests match these filters. Clear a filter to see more.</Empty>
      ) : (
        <div className="dsr-table-wrap">
          <table className="dsr-table">
            <thead>
              <tr><th scope="col">Request</th><th scope="col">Stage</th><th scope="col">Deadline</th><th scope="col">Status</th><th scope="col">Policy</th></tr>
            </thead>
            <tbody>
              {data?.items.map((r) => (
                <tr key={r.requestId} className={r.slaStatus === 'OVERDUE' ? 'dsr-row--overdue' : undefined}>
                  <td>
                    <button type="button" className="dsr-link" onClick={() => onOpen(r.requestId)}>
                      {r.requestId.slice(0, 8)}
                    </button>
                    {r.escalationLevel > 0 && <span className="dsr-escalation" title={`Escalation level ${r.escalationLevel}`}>Escalated</span>}
                  </td>
                  <td>{STAGE_LABEL[r.stage]}</td>
                  <td>{fmtDate(r.dueAt)}</td>
                  <td><SlaBadge status={r.slaStatus} remainingMs={r.remainingMs} /></td>
                  <td className="dsr-muted">{r.policyName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="dsr-pager">
        {cursor && <button type="button" onClick={resetPage}>Back to first page</button>}
        {data?.nextCursor && <button type="button" onClick={() => setCursor(data.nextCursor!)}>Next page</button>}
      </div>
    </div>
  );
}
