import { useState } from 'react';
import { dsrApi } from '../api/client';
import type { Message, MessageKind, Workspace } from '../api/types';
import { P, useAction, useDsrUser, useLoad } from '../hooks/useDsr';
import { fmtDateTime } from './format';
import { Empty, ErrorNote, Field, Panel } from './ui';

interface Props { requestId: string; ws: Workspace; onChange: () => Promise<void> }
type Outbound = 'STATUS_UPDATE' | 'SUBJECT_MESSAGE' | 'INFO_REQUEST' | 'COMPLETION_NOTICE' | 'REJECTION_NOTICE';

const KIND_LABEL: Record<MessageKind, string> = {
  COMMENT: 'Internal comment', REVIEWER_NOTE: 'Reviewer note', SUBJECT_MESSAGE: 'Message', INFO_REQUEST: 'Request for information',
  STATUS_UPDATE: 'Status update', EXTENSION_NOTICE: 'Extension notice', COMPLETION_NOTICE: 'Completion notice', REJECTION_NOTICE: 'Rejection notice',
};
const DELIVERY: Record<Message['deliveryStatus'], string | null> = {
  NOT_APPLICABLE: null, QUEUED: 'Sending', SENT: 'Delivered', FAILED: 'Delivery failed',
  NOT_CONFIGURED: 'Visible in portal only. No email channel is configured.',
};

export function CommunicationTimeline({ requestId, ws, onChange }: Props) {
  const { can, name } = useDsrUser();
  const msgs = useLoad(() => dsrApi.messages(requestId), [requestId]);
  const act = useAction(async () => { await msgs.reload(); await onChange(); });
  const [mode, setMode] = useState<'internal' | 'subject'>('internal');
  const [body, setBody] = useState('');
  const [internalKind, setInternalKind] = useState<'COMMENT' | 'REVIEWER_NOTE'>('COMMENT');
  const [outKind, setOutKind] = useState<Outbound>('STATUS_UPDATE');
  const [pause, setPause] = useState(false);
  const stage = ws.workflow.stage;
  const closed = stage === 'CLOSED';

  const outOptions: Outbound[] = ['STATUS_UPDATE', 'SUBJECT_MESSAGE', 'INFO_REQUEST'];
  if (stage === 'APPROVED') outOptions.push('COMPLETION_NOTICE');
  if (stage === 'REJECTED') outOptions.push('REJECTION_NOTICE');

  const send = () =>
    act.run(async () => {
      if (mode === 'internal') await dsrApi.addNote(requestId, internalKind, body);
      else await dsrApi.sendToSubject(requestId, outKind, body, outKind === 'INFO_REQUEST' ? pause : undefined);
      setBody('');
    });

  return (
    <Panel title="Communication">
      <ErrorNote message={msgs.error} />
      {msgs.data && msgs.data.length === 0 && <Empty>No messages yet.</Empty>}
      <ol className="dsr-timeline">
        {msgs.data?.map((m) => {
          const internal = m.visibility === 'INTERNAL';
          return (
            <li key={m.id} className={`dsr-msg ${internal ? 'dsr-msg--internal' : m.direction === 'INBOUND' ? 'dsr-msg--inbound' : 'dsr-msg--outbound'}`}>
              <div className="dsr-msg__meta">
                <span className={internal ? 'dsr-vis dsr-vis--internal' : 'dsr-vis dsr-vis--subject'}>
                  {internal ? 'Internal only' : m.direction === 'INBOUND' ? 'From requester' : 'Sent to requester'}
                </span>
                <span>{KIND_LABEL[m.kind]}</span>
                <span className="dsr-muted">{m.authorType === 'DATA_SUBJECT' ? 'Requester' : name(m.authorId)} · {fmtDateTime(m.createdAt)}</span>
              </div>
              <p className="dsr-msg__body">{m.body}</p>
              {DELIVERY[m.deliveryStatus] && <p className={`dsr-delivery dsr-delivery--${m.deliveryStatus.toLowerCase()}`}>{DELIVERY[m.deliveryStatus]}</p>}
            </li>
          );
        })}
      </ol>

      {!closed && (
        <div className={`dsr-composer dsr-composer--${mode}`}>
          <div className="dsr-segmented" role="radiogroup" aria-label="Who can see this">
            <button type="button" role="radio" aria-checked={mode === 'internal'} onClick={() => setMode('internal')}>Internal note</button>
            {can(P.COMMUNICATE) && (
              <button type="button" role="radio" aria-checked={mode === 'subject'} onClick={() => setMode('subject')}>Message requester</button>
            )}
          </div>
          {mode === 'internal' ? (
            <>
              <p className="dsr-composer__notice">Only your team sees this. It is never shown to the requester.</p>
              {can(P.REVIEW) && (
                <select aria-label="Note type" value={internalKind} onChange={(e) => setInternalKind(e.target.value as 'COMMENT' | 'REVIEWER_NOTE')}>
                  <option value="COMMENT">Comment (all team members)</option>
                  <option value="REVIEWER_NOTE">Reviewer note (reviewers and approvers only)</option>
                </select>
              )}
            </>
          ) : (
            <>
              <p className="dsr-composer__notice dsr-composer__notice--subject">The requester will see this message.</p>
              <select aria-label="Message type" value={outKind} onChange={(e) => setOutKind(e.target.value as Outbound)}>
                {outOptions.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
              {outKind === 'INFO_REQUEST' && ws.sla.policy.allowClockPause && (
                <label className="dsr-check">
                  <input type="checkbox" checked={pause} onChange={(e) => setPause(e.target.checked)} />
                  Pause the deadline until they reply
                </label>
              )}
              {(outKind === 'COMPLETION_NOTICE' || outKind === 'REJECTION_NOTICE') && (
                <p className="dsr-muted">Sending this stops the deadline clock{outKind === 'COMPLETION_NOTICE' ? ' and marks the response as sent' : ''}.</p>
              )}
            </>
          )}
          <Field label={mode === 'internal' ? 'Note' : 'Message'}>
            <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={10000} />
          </Field>
          <button type="button" className={`dsr-btn ${mode === 'subject' ? 'dsr-btn--primary' : ''}`} disabled={act.pending || !body.trim()} onClick={send}>
            {mode === 'internal' ? 'Add note' : 'Send to requester'}
          </button>
          <ErrorNote message={act.error} />
        </div>
      )}
    </Panel>
  );
}
