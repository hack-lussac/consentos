import { useState } from 'react';
import { dsrApi } from '../api/client';
import type { Workspace } from '../api/types';
import { P, useAction, useDsrUser } from '../hooks/useDsr';
import { fmtDateTime, humanize } from './format';
import { ErrorNote, Field, Panel } from './ui';

interface Props { requestId: string; ws: Workspace; onChange: () => Promise<void> }
const PROTECTED = new Set(['deletion_confirmed', 'export_prepared']);
const PROTECTED_HINT: Record<string, string> = {
  export_prepared: 'Ticks automatically when you upload the export as a subject deliverable in Evidence.',
  deletion_confirmed: 'Ticks when deletion is confirmed below, after erasure is approved.',
};

export function FulfillmentChecklist({ requestId, ws, onChange }: Props) {
  const { can, id: me, name } = useDsrUser();
  const act = useAction(onChange);
  const f = ws.fulfillment;
  const [notes, setNotes] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [exc, setExc] = useState({ systemName: '', legalBasis: '', details: '' });
  const [del, setDel] = useState({ systems: '', note: '', evidenceIds: '' });
  if (!f) return <Panel title="Fulfillment"><p className="dsr-muted">Fulfillment record not found.</p></Panel>;

  const editable = ['DISCOVERY', 'FULFILLMENT'].includes(ws.workflow.stage) && ['NOT_STARTED', 'IN_PROGRESS', 'EXCEPTION'].includes(f.status);
  const required = f.checklist.filter((i) => i.required);
  const doneRequired = required.filter((i) => i.done).length;
  const isPreparer = f.preparedById === me;
  const erasureApproved = ws.approvals.some((a) => a.stage === 'ERASURE_EXECUTION' && a.status === 'APPROVED');

  return (
    <div className="dsr-stack">
      <Panel title={`${humanize(f.requestType)} checklist`} actions={<span className="dsr-status">{humanize(f.status)}</span>}>
        <p className="dsr-muted">{doneRequired} of {required.length} required steps done</p>
        <ul className="dsr-checklist">
          {f.checklist.map((item) => {
            const locked = PROTECTED.has(item.key) || !editable || !can(P.MANAGE);
            return (
              <li key={item.key} className={item.done ? 'is-done' : undefined}>
                <label>
                  <input type="checkbox" checked={item.done} disabled={locked || act.pending}
                    onChange={(e) => act.run(() => dsrApi.setChecklistItem(requestId, item.key, e.target.checked))} />
                  <span>{item.label}{!item.required && <span className="dsr-muted"> (optional)</span>}</span>
                </label>
                {item.done && item.doneAt && <span className="dsr-muted dsr-checklist__by">{name(item.doneById)} · {fmtDateTime(item.doneAt)}</span>}
                {PROTECTED.has(item.key) && !item.done && <span className="dsr-field__hint">{PROTECTED_HINT[item.key]}</span>}
              </li>
            );
          })}
        </ul>
        <ErrorNote message={act.error} />

        {can(P.MANAGE) && ws.workflow.stage === 'FULFILLMENT' && ['NOT_STARTED', 'IN_PROGRESS'].includes(f.status) && (
          <div className="dsr-form">
            <Field label="Completion notes" hint="Internal. Summarise what was done and anything the reviewer should check.">
              <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            <button type="button" className="dsr-btn dsr-btn--primary" disabled={act.pending || doneRequired < required.length || notes.trim().length < 10}
              onClick={() => act.run(() => dsrApi.submitForReview(requestId, notes))}>
              Send for review
            </button>
          </div>
        )}
      </Panel>

      {f.status === 'PENDING_REVIEW' && (
        <Panel title="Reviewer verification">
          <p><strong>Prepared by {name(f.preparedById)}.</strong> {f.completionNotes}</p>
          {!can(P.REVIEW) ? (
            <p className="dsr-muted">Waiting for a reviewer.</p>
          ) : isPreparer && ws.workflow.separationOfDutiesRequired ? (
            <p className="dsr-muted">You prepared this response, so another reviewer must verify it.</p>
          ) : (
            <div className="dsr-form">
              <Field label="Review note" hint="Internal only. Never shown to the requester.">
                <textarea rows={3} value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} />
              </Field>
              <div className="dsr-btn-row">
                <button type="button" className="dsr-btn dsr-btn--primary" disabled={act.pending || reviewNote.trim().length < 5}
                  onClick={() => act.run(() => dsrApi.review(requestId, true, reviewNote))}>Verify</button>
                <button type="button" className="dsr-btn" disabled={act.pending || reviewNote.trim().length < 5}
                  onClick={() => act.run(() => dsrApi.review(requestId, false, reviewNote))}>Return for changes</button>
              </div>
            </div>
          )}
        </Panel>
      )}
      {f.verifiedAt && <p className="dsr-muted">Verified by {name(f.verifiedById)} on {fmtDateTime(f.verifiedAt)}.</p>}

      <Panel title={`Exceptions (${f.exceptions.length})`}>
        {f.exceptionLegalBasis && (
          <p className="dsr-callout"><strong>Whole request exception:</strong> {f.exceptionLegalBasis}. {f.exceptionDetails}</p>
        )}
        {f.exceptions.length > 0 && (
          <ul className="dsr-list">
            {f.exceptions.map((e, i) => (
              <li key={i}><strong>{e.systemName}</strong>: {e.legalBasis}. {e.details}{e.retainedUntil && ` Retained until ${e.retainedUntil}.`}</li>
            ))}
          </ul>
        )}
        {can(P.MANAGE) && editable && (
          <div className="dsr-form">
            <h4>Record a system exception</h4>
            <div className="dsr-form__row">
              <Field label="System"><input value={exc.systemName} onChange={(e) => setExc({ ...exc, systemName: e.target.value })} /></Field>
              <Field label="Legal basis"><input value={exc.legalBasis} onChange={(e) => setExc({ ...exc, legalBasis: e.target.value })} /></Field>
            </div>
            <Field label="Explanation"><textarea rows={2} value={exc.details} onChange={(e) => setExc({ ...exc, details: e.target.value })} /></Field>
            <button type="button" className="dsr-btn" disabled={act.pending || !exc.systemName || exc.legalBasis.length < 5 || exc.details.length < 10}
              onClick={() => act.run(async () => { await dsrApi.addException(requestId, exc); setExc({ systemName: '', legalBasis: '', details: '' }); })}>
              Record exception
            </button>
          </div>
        )}
      </Panel>

      {f.requestType === 'ERASURE' && (
        <Panel title="Deletion confirmation">
          {f.deletionConfirmedAt ? (
            <p>Deletion confirmed by {name(f.deletionConfirmedById)} on {fmtDateTime(f.deletionConfirmedAt)}.</p>
          ) : !erasureApproved ? (
            <p className="dsr-muted">Request “Run erasure” approval in the Approvals tab before deleting data.</p>
          ) : !can(P.ERASURE_CONFIRM) ? (
            <p className="dsr-muted">Waiting for someone with erasure confirmation rights.</p>
          ) : (
            <div className="dsr-form">
              <p className="dsr-muted">Confirm only after deletion has actually been run in each system. ConsentOS records your confirmation; it does not delete data in external systems.</p>
              <Field label="Systems where deletion was run" hint="Comma-separated">
                <input value={del.systems} onChange={(e) => setDel({ ...del, systems: e.target.value })} />
              </Field>
              <Field label="Deletion evidence IDs" hint="Optional. Comma-separated IDs of DELETION evidence uploaded in Evidence.">
                <input value={del.evidenceIds} onChange={(e) => setDel({ ...del, evidenceIds: e.target.value })} />
              </Field>
              <Field label="Confirmation note"><textarea rows={2} value={del.note} onChange={(e) => setDel({ ...del, note: e.target.value })} /></Field>
              <button type="button" className="dsr-btn dsr-btn--primary" disabled={act.pending || !del.systems.trim() || del.note.trim().length < 10}
                onClick={() => act.run(() => dsrApi.confirmDeletion(requestId, {
                  systems: del.systems.split(',').map((s) => s.trim()).filter(Boolean),
                  evidenceIds: del.evidenceIds.split(',').map((s) => s.trim()).filter(Boolean),
                  note: del.note,
                }))}>
                Confirm deletion
              </button>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
