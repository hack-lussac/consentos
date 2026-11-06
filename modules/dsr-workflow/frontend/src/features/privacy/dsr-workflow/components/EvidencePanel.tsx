import { FormEvent, useRef, useState } from 'react';
import { dsrApi } from '../api/client';
import type { Evidence, EvidenceCategory, Workspace } from '../api/types';
import { P, useAction, useDsrUser, useLoad } from '../hooks/useDsr';
import { fmtBytes, fmtDateTime, humanize } from './format';
import { Empty, ErrorNote, Field, Panel } from './ui';

interface Props { requestId: string; ws: Workspace; onChange: () => Promise<void> }
const CATEGORIES: EvidenceCategory[] = ['FULFILLMENT', 'EXPORT', 'DELETION', 'DISCOVERY', 'APPROVAL', 'COMMUNICATION', 'OTHER'];
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.zip,.json,.csv,.txt';

export function EvidencePanel({ requestId, ws, onChange }: Props) {
  const { can, name } = useDsrUser();
  const list = useLoad(() => dsrApi.evidence(requestId), [requestId]);
  const act = useAction(async () => { await list.reload(); await onChange(); });
  const fileRef = useRef<HTMLInputElement>(null);
  const [meta, setMeta] = useState({ category: 'FULFILLMENT' as EvidenceCategory, description: '', deliverable: false });
  const [grant, setGrant] = useState<{ evidenceId: string; token: string; expiresAt: string } | null>(null);

  if (!can(P.EVIDENCE_READ)) return <Panel title="Evidence"><p className="dsr-muted">You don’t have access to evidence on this request.</p></Panel>;

  const locked = ['APPROVED', 'RESPONDED', 'CLOSED', 'REJECTED'].includes(ws.workflow.stage);
  const exportApproved = (e: Evidence) => ws.approvals.some((a) => a.stage === 'EXPORT_RELEASE' && a.status === 'APPROVED' && a.subjectEntityId === e.id);

  const upload = (ev: FormEvent) => {
    ev.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    void act.run(async () => {
      await dsrApi.uploadEvidence(requestId, file, {
        category: meta.category, description: meta.description.trim() || undefined,
        isSubjectDeliverable: meta.category === 'EXPORT' && meta.deliverable,
      });
      if (fileRef.current) fileRef.current.value = '';
      setMeta({ ...meta, description: '', deliverable: false });
    });
  };

  return (
    <div className="dsr-stack">
      <Panel title={`Evidence (${list.data?.length ?? ws.evidenceCount})`}>
        <p className="dsr-muted">Files are encrypted and stored privately. Every download is recorded in the audit history. Don’t upload raw identity documents here.</p>
        <ErrorNote message={list.error} />
        {list.data && list.data.length === 0 && <Empty>No evidence yet. Upload exports, deletion logs or approval records as you work.</Empty>}
        {list.data && list.data.length > 0 && (
          <ul className="dsr-list">
            {list.data.map((e) => (
              <li key={e.id} className="dsr-evidence">
                <div>
                  <strong>{e.fileName}</strong>
                  {e.isSubjectDeliverable && <span className="dsr-tag">For requester</span>}
                  <p className="dsr-muted">
                    {humanize(e.category)} · {fmtBytes(e.sizeBytes)} · {name(e.uploadedById)} · {fmtDateTime(e.createdAt)}
                  </p>
                  {e.description && <p>{e.description}</p>}
                  <p className="dsr-muted dsr-mono-sm" title="SHA-256">SHA-256 {e.sha256.slice(0, 16)}…</p>
                </div>
                <div className="dsr-btn-row">
                  <button type="button" className="dsr-btn dsr-btn--small" disabled={act.pending} onClick={() => act.run(() => dsrApi.downloadEvidence(e))}>Download</button>
                  {e.isSubjectDeliverable && exportApproved(e) && can(P.MANAGE) && (
                    <button type="button" className="dsr-btn dsr-btn--small" disabled={act.pending}
                      onClick={() => act.run(async () => {
                        const g = await dsrApi.createExportGrant(e.id, 72, 3);
                        setGrant({ evidenceId: e.id, token: g.token, expiresAt: g.expiresAt });
                      })}>
                      Create download link
                    </button>
                  )}
                  {can(P.EVIDENCE_DELETE) && !locked && (
                    <button type="button" className="dsr-btn dsr-btn--small dsr-btn--danger" disabled={act.pending}
                      onClick={() => window.confirm(`Remove ${e.fileName}? This is recorded in the audit history.`) && act.run(() => dsrApi.deleteEvidence(e.id))}>
                      Remove
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {grant && (
          <div className="dsr-callout" role="status">
            <p><strong>Download token created.</strong> It expires {fmtDateTime(grant.expiresAt)} and allows 3 downloads. It is shown only once.</p>
            <code className="dsr-token">{grant.token}</code>
            <p className="dsr-muted">Send it to the requester through your secure portal. Your portal builds the link as /api/public/dsr-exports/&lt;token&gt;.</p>
            <button type="button" className="dsr-btn dsr-btn--small" onClick={() => setGrant(null)}>Done</button>
          </div>
        )}
        <ErrorNote message={act.error} />
      </Panel>

      {can(P.EVIDENCE_UPLOAD) && ws.workflow.stage !== 'CLOSED' && (
        <Panel title="Upload evidence">
          <form className="dsr-form" onSubmit={upload}>
            <div className="dsr-form__row">
              <Field label="File" hint="PDF, PNG, JPEG, ZIP, JSON, CSV or TXT, up to 25 MB"><input ref={fileRef} type="file" accept={ACCEPT} required /></Field>
              <Field label="Category">
                <select value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value as EvidenceCategory })}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Description"><input value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} /></Field>
            {meta.category === 'EXPORT' && (
              <label className="dsr-check">
                <input type="checkbox" checked={meta.deliverable} onChange={(e) => setMeta({ ...meta, deliverable: e.target.checked })} />
                This is the file the requester will receive
              </label>
            )}
            <button type="submit" className="dsr-btn dsr-btn--primary" disabled={act.pending}>Upload</button>
          </form>
        </Panel>
      )}
    </div>
  );
}
