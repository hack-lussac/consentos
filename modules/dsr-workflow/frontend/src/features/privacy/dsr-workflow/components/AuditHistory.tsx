import { useEffect, useState } from 'react';
import { dsrApi } from '../api/client';
import type { AuditEvent } from '../api/types';
import { errorMessage, P, useDsrUser } from '../hooks/useDsr';
import { fmtDateTime } from './format';
import { Empty, ErrorNote, Panel } from './ui';

const ACTION_LABEL: Record<string, string> = {
  'dsr.workflow.initialized': 'Workflow started', 'dsr.workflow.stage_changed': 'Stage changed',
  'dsr.approval.requested': 'Approval requested', 'dsr.approval.decided': 'Approval decided', 'dsr.approval.cancelled': 'Approval withdrawn',
  'dsr.extension.requested': 'Extension requested', 'dsr.extension.applied': 'Deadline extended',
  'dsr.task.created': 'Task created', 'dsr.task.updated': 'Task updated', 'dsr.discovery.recorded': 'System search recorded',
  'dsr.fulfillment.checklist_updated': 'Checklist updated', 'dsr.fulfillment.submitted_for_review': 'Sent for review',
  'dsr.fulfillment.verified': 'Verified by reviewer', 'dsr.fulfillment.returned': 'Returned by reviewer',
  'dsr.fulfillment.exception_recorded': 'Exception recorded', 'dsr.fulfillment.marked_exception': 'Whole-request exception',
  'dsr.erasure.deletion_confirmed': 'Deletion confirmed', 'dsr.evidence.uploaded': 'Evidence uploaded',
  'dsr.evidence.downloaded': 'Evidence downloaded', 'dsr.evidence.deleted': 'Evidence removed',
  'dsr.export.grant_created': 'Download link created', 'dsr.export.grant_revoked': 'Download link revoked',
  'dsr.export.downloaded': 'Requester downloaded export', 'dsr.message.internal_added': 'Internal note added',
  'dsr.message.subject_sent': 'Message sent to requester', 'dsr.message.subject_received': 'Message from requester',
  'dsr.sla.escalated': 'Escalated',
};

function summary(m: Record<string, unknown>): string {
  return Object.entries(m)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join(' · ');
}

export function AuditHistory({ requestId }: { requestId: string }) {
  const { can, name } = useDsrUser();
  const [items, setItems] = useState<AuditEvent[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async (c?: string) => {
    setLoading(true);
    try {
      const r = await dsrApi.audit(requestId, c);
      setItems((prev) => (c ? [...prev, ...r.items] : r.items));
      setCursor(r.nextCursor);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { if (can(P.AUDIT_READ)) void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [requestId]);

  if (!can(P.AUDIT_READ)) return <Panel title="Audit history"><p className="dsr-muted">You don’t have access to the audit history.</p></Panel>;
  return (
    <Panel title="Audit history">
      <p className="dsr-muted">Append-only. Each entry is chained to the previous one, so edits or deletions are detectable.</p>
      <ErrorNote message={error} />
      {!loading && items.length === 0 && !error && <Empty>No audit events yet.</Empty>}
      <ol className="dsr-audit">
        {items.map((e) => (
          <li key={e.id}>
            <time dateTime={e.createdAt}>{fmtDateTime(e.createdAt)}</time>
            <div>
              <strong>{ACTION_LABEL[e.action] ?? e.action}</strong>
              <span className="dsr-muted"> by {e.actorType === 'USER' ? name(e.actorId) : e.actorType === 'DATA_SUBJECT' ? 'Requester' : 'System'}</span>
              {Object.keys(e.metadata ?? {}).length > 0 && <p className="dsr-muted dsr-audit__meta">{summary(e.metadata)}</p>}
            </div>
          </li>
        ))}
      </ol>
      {cursor && <button type="button" className="dsr-btn" disabled={loading} onClick={() => load(cursor)}>Load older events</button>}
    </Panel>
  );
}
