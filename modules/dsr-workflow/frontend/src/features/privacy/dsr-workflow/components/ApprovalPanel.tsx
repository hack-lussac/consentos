import { useState } from 'react';
import { dsrApi } from '../api/client';
import type { Approval, ApprovalStage, Workspace } from '../api/types';
import { P, useAction, useDsrUser, useLoad } from '../hooks/useDsr';
import { APPROVAL_LABEL, fmtDate, fmtDateTime, humanize } from './format';
import { Empty, ErrorNote, Field, Panel } from './ui';

interface Props { requestId: string; ws: Workspace; onChange: () => Promise<void> }
const STAGE_PERM: Record<ApprovalStage, string[]> = {
  FINAL_RESPONSE: [P.APPROVE], REQUEST_REJECTION: [P.APPROVE], DEADLINE_EXTENSION: [P.APPROVE],
  ERASURE_EXECUTION: [P.APPROVE, P.APPROVE_ERASURE], EXPORT_RELEASE: [P.APPROVE, P.APPROVE_EXPORT],
};

function DecisionForm({ approval, onDone }: { approval: Approval; onDone: () => Promise<void> }) {
  const act = useAction(onDone);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  return (
    <div className="dsr-form">
      <Field label="Decision note" hint="Optional, internal"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {rejecting && (
        <Field label="Reason for rejecting" hint="Required, at least 10 characters. Recorded in the audit trail.">
          <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
      )}
      <div className="dsr-btn-row">
        {!rejecting ? (
          <>
            <button type="button" className="dsr-btn dsr-btn--primary" disabled={act.pending}
              onClick={() => act.run(() => dsrApi.decide(approval.id, { decision: 'APPROVE', note: note.trim() || undefined }))}>Approve</button>
            <button type="button" className="dsr-btn" onClick={() => setRejecting(true)}>Reject…</button>
          </>
        ) : (
          <>
            <button type="button" className="dsr-btn dsr-btn--danger" disabled={act.pending || reason.trim().length < 10}
              onClick={() => act.run(() => dsrApi.decide(approval.id, { decision: 'REJECT', note: note.trim() || undefined, rejectionReason: reason.trim() }))}>
              Reject
            </button>
            <button type="button" className="dsr-btn" onClick={() => setRejecting(false)}>Back</button>
          </>
        )}
      </div>
      <ErrorNote message={act.error} />
    </div>
  );
}

export function ApprovalPanel({ requestId, ws, onChange }: Props) {
  const { can, id: me, name } = useDsrUser();
  const act = useAction(onChange);
  const wf = ws.workflow;
  const f = ws.fulfillment;
  const sod = wf.separationOfDutiesRequired;
  const conflicted = (a: Approval) =>
    sod && (a.requestedById === me || ((a.stage === 'FINAL_RESPONSE' || a.stage === 'ERASURE_EXECUTION') && (f?.preparedById === me || f?.verifiedById === me)));

  const evidence = useLoad(() => (can(P.EVIDENCE_READ) ? dsrApi.evidence(requestId) : Promise.resolve([])), [requestId, ws.evidenceCount]);
  const deliverables = (evidence.data ?? []).filter((e) => e.isSubjectDeliverable);

  const [approver, setApprover] = useState('');
  const [rejectGrounds, setRejectGrounds] = useState('');
  const [exportId, setExportId] = useState('');
  const [ext, setExt] = useState({ days: '', justification: '' });

  const pending = (stage: ApprovalStage) => ws.approvals.some((a) => a.stage === stage && a.status === 'PENDING');
  const approved = (stage: ApprovalStage) => ws.approvals.some((a) => a.stage === stage && a.status === 'APPROVED');
  const canSubmitFinal = wf.stage === 'FULFILLMENT' && (ws.readiness.fulfillmentStatus === 'VERIFIED' || ws.readiness.fulfillmentStatus === 'EXCEPTION') && ws.readiness.openFulfillmentTasks === 0;
  const extPolicy = ws.sla.policy;
  const usedExt = ws.extensions.filter((e) => e.status === 'APPROVED');
  const extAllowed = extPolicy.maxExtensions > 0 && usedExt.length < extPolicy.maxExtensions && !ws.extensions.some((e) => e.status === 'PENDING') && !wf.completedAt;
  const approverArg = approver.trim() || null;

  return (
    <div className="dsr-stack">
      <Panel title="Approvals">
        {sod && <p className="dsr-muted">Separation of duties applies: whoever submits, prepares or verifies the work cannot approve it.</p>}
        {ws.approvals.length === 0 ? (
          <Empty>No approvals requested yet.</Empty>
        ) : (
          <ul className="dsr-list">
            {ws.approvals.map((a) => {
              const mayDecide = a.status === 'PENDING' && can(...STAGE_PERM[a.stage]) && !conflicted(a) && (!a.assignedApproverId || a.assignedApproverId === me);
              return (
                <li key={a.id} className={`dsr-approval dsr-approval--${a.status.toLowerCase()}`}>
                  <div className="dsr-approval__head">
                    <strong>{APPROVAL_LABEL[a.stage]}</strong>
                    <span className="dsr-status">{humanize(a.status)}</span>
                  </div>
                  <p className="dsr-muted">
                    Requested by {name(a.requestedById)} on {fmtDateTime(a.requestedAt)}
                    {a.assignedApproverId && ` · assigned to ${name(a.assignedApproverId)}`}
                  </p>
                  {a.decidedAt && (
                    <p>{a.status === 'APPROVED' ? 'Approved' : 'Rejected'} by {name(a.decidedById)} on {fmtDateTime(a.decidedAt)}
                      {a.rejectionReason && <>: <q>{a.rejectionReason}</q></>}
                      {a.decisionNote && <span className="dsr-muted"> Note: {a.decisionNote}</span>}
                    </p>
                  )}
                  {mayDecide && <DecisionForm approval={a} onDone={onChange} />}
                  {a.status === 'PENDING' && conflicted(a) && can(P.APPROVE) && <p className="dsr-muted">You can’t decide this approval because you worked on it.</p>}
                  {a.status === 'PENDING' && a.requestedById === me && (
                    <button type="button" className="dsr-btn dsr-btn--small" disabled={act.pending} onClick={() => act.run(() => dsrApi.cancelApproval(a.id))}>Withdraw</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <ErrorNote message={act.error} />
      </Panel>

      {can(P.MANAGE) && wf.stage !== 'CLOSED' && (
        <Panel title="Request an approval">
          <Field label="Approver user ID" hint="Optional. Leave blank to let any eligible approver decide. Replace with your user picker.">
            <input value={approver} onChange={(e) => setApprover(e.target.value)} />
          </Field>
          <div className="dsr-btn-row">
            {canSubmitFinal && !pending('FINAL_RESPONSE') && (
              <button type="button" className="dsr-btn dsr-btn--primary" disabled={act.pending}
                onClick={() => act.run(() => dsrApi.requestApproval(requestId, { stage: 'FINAL_RESPONSE', assignedApproverId: approverArg }))}>
                Submit final response for approval
              </button>
            )}
            {f?.requestType === 'ERASURE' && !approved('ERASURE_EXECUTION') && !pending('ERASURE_EXECUTION') && ['DISCOVERY', 'FULFILLMENT'].includes(wf.stage) && (
              <button type="button" className="dsr-btn" disabled={act.pending}
                onClick={() => act.run(() => dsrApi.requestApproval(requestId, { stage: 'ERASURE_EXECUTION', assignedApproverId: approverArg }))}>
                Request approval to run erasure
              </button>
            )}
          </div>

          {deliverables.length > 0 && (
            <div className="dsr-inline-form">
              <select aria-label="Export file" value={exportId} onChange={(e) => setExportId(e.target.value)}>
                <option value="">Choose export file…</option>
                {deliverables.map((d) => <option key={d.id} value={d.id}>{d.fileName}</option>)}
              </select>
              <button type="button" className="dsr-btn" disabled={act.pending || !exportId}
                onClick={() => act.run(() => dsrApi.requestApproval(requestId, { stage: 'EXPORT_RELEASE', subjectEntityId: exportId, assignedApproverId: approverArg }))}>
                Request export release
              </button>
            </div>
          )}

          {['INTAKE_VERIFIED', 'DISCOVERY'].includes(wf.stage) && (
            <div className="dsr-form">
              <Field label="Grounds for rejecting the request" hint="Internal. At least 20 characters. The requester is told separately once approved.">
                <textarea rows={2} value={rejectGrounds} onChange={(e) => setRejectGrounds(e.target.value)} />
              </Field>
              <button type="button" className="dsr-btn dsr-btn--danger" disabled={act.pending || rejectGrounds.trim().length < 20}
                onClick={() => act.run(() => dsrApi.requestApproval(requestId, { stage: 'REQUEST_REJECTION', reason: rejectGrounds.trim(), assignedApproverId: approverArg }))}>
                Propose rejecting this request
              </button>
            </div>
          )}
        </Panel>
      )}

      <Panel title="Deadline extensions">
        <p className="dsr-muted">
          Policy allows {extPolicy.maxExtensions} extension(s), up to {extPolicy.maxExtensionDays} days in total.
          Current deadline {fmtDate(wf.dueAt)}.
        </p>
        {ws.extensions.length > 0 && (
          <ul className="dsr-list">
            {ws.extensions.map((e) => (
              <li key={e.id}>
                <strong>+{e.extensionDays} days</strong> · {humanize(e.status)} · requested by {name(e.requestedById)}
                {e.newDueAt && ` · new deadline ${fmtDate(e.newDueAt)}`}
                <p className="dsr-muted">{e.justification}</p>
              </li>
            ))}
          </ul>
        )}
        {can(P.EXTENSION_REQUEST) && extAllowed && (
          <div className="dsr-form">
            <div className="dsr-form__row">
              <Field label="Extra days"><input type="number" min={1} max={extPolicy.maxExtensionDays} value={ext.days} onChange={(e) => setExt({ ...ext, days: e.target.value })} /></Field>
            </div>
            <Field label="Justification" hint="Internal, at least 20 characters. The requester only sees the new deadline.">
              <textarea rows={2} value={ext.justification} onChange={(e) => setExt({ ...ext, justification: e.target.value })} />
            </Field>
            <button type="button" className="dsr-btn" disabled={act.pending || !Number(ext.days) || ext.justification.trim().length < 20}
              onClick={() => act.run(async () => {
                await dsrApi.requestExtension(requestId, { extensionDays: Number(ext.days), justification: ext.justification.trim(), assignedApproverId: approverArg });
                setExt({ days: '', justification: '' });
              })}>
              Request extension
            </button>
          </div>
        )}
      </Panel>

      {ws.escalations.length > 0 && (
        <Panel title="Escalation history">
          <ul className="dsr-list">
            {ws.escalations.map((e) => (
              <li key={e.id}>Level {e.level}: {e.reason} <span className="dsr-muted">· {humanize(e.triggeredBy)} · {fmtDateTime(e.createdAt)}</span></li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
