import { FormEvent, useState } from 'react';
import { dsrApi } from '../api/client';
import type { DiscoveryResult, Workspace } from '../api/types';
import { P, useAction, useDsrUser } from '../hooks/useDsr';
import { fmtDateTime, humanize } from './format';
import { Empty, ErrorNote, Field, Panel } from './ui';

interface Props { requestId: string; ws: Workspace; onChange: () => Promise<void> }
const RESULTS: DiscoveryResult[] = ['DATA_FOUND', 'NO_DATA_FOUND', 'PARTIAL', 'ERROR'];

export function DiscoveryPanel({ requestId, ws, onChange }: Props) {
  const { can, id: me, name } = useDsrUser();
  const act = useAction(onChange);
  const myDiscoveryTasks = ws.tasks.filter((t) => t.type === 'DISCOVERY' && t.status !== 'CANCELLED' && (can(P.MANAGE) || t.assigneeId === me));
  const [f, setF] = useState({ taskId: '', systemName: '', searchCriteriaSummary: '', result: 'DATA_FOUND' as DiscoveryResult, recordCountEstimate: '', notes: '' });
  const closed = ws.workflow.stage === 'CLOSED';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      await dsrApi.recordDiscovery(requestId, {
        taskId: f.taskId || null, systemName: f.systemName.trim(), searchCriteriaSummary: f.searchCriteriaSummary.trim(),
        result: f.result, recordCountEstimate: f.recordCountEstimate ? Number(f.recordCountEstimate) : null, notes: f.notes.trim() || undefined,
      });
      setF({ ...f, systemName: '', searchCriteriaSummary: '', recordCountEstimate: '', notes: '' });
    });
  };
  const pickTask = (taskId: string) => {
    const t = ws.tasks.find((x) => x.id === taskId);
    setF({ ...f, taskId, systemName: t?.systemName ?? f.systemName });
  };

  return (
    <Panel title={`Systems searched (${ws.discoveries.length})`}>
      <p className="dsr-muted">
        Each entry records a search that a person ran in the named system. ConsentOS does not search external systems automatically.
      </p>
      {ws.discoveries.length === 0 ? (
        <Empty>No searches recorded. Record each system you search, including systems where nothing was found.</Empty>
      ) : (
        <div className="dsr-table-wrap">
          <table className="dsr-table">
            <thead><tr><th scope="col">System</th><th scope="col">Result</th><th scope="col">Records</th><th scope="col">Matched on</th><th scope="col">By</th><th scope="col">When</th></tr></thead>
            <tbody>
              {ws.discoveries.map((d) => (
                <tr key={d.id}>
                  <td>{d.systemName}{d.isAutomated && <span className="dsr-tag">Integration</span>}</td>
                  <td><span className={`dsr-result dsr-result--${d.result.toLowerCase()}`}>{humanize(d.result)}</span></td>
                  <td>{d.recordCountEstimate ?? '—'}</td>
                  <td>{d.searchCriteriaSummary}</td>
                  <td>{name(d.searchedById)}</td>
                  <td>{fmtDateTime(d.searchedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorNote message={act.error} />
      {!closed && (can(P.MANAGE) || myDiscoveryTasks.length > 0) && (
        <form className="dsr-form" onSubmit={submit}>
          <h4>Record a search</h4>
          <div className="dsr-form__row">
            <Field label="Discovery task">
              <select value={f.taskId} onChange={(e) => pickTask(e.target.value)} required={!can(P.MANAGE)}>
                <option value="">{can(P.MANAGE) ? 'Not linked to a task' : 'Choose your task'}</option>
                {myDiscoveryTasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </Field>
            <Field label="System"><input required value={f.systemName} onChange={(e) => setF({ ...f, systemName: e.target.value })} /></Field>
          </div>
          <div className="dsr-form__row">
            <Field label="Matched on" hint="Describe the identifier type, e.g. “verified email and customer ID”. Do not paste the value.">
              <input required minLength={3} value={f.searchCriteriaSummary} onChange={(e) => setF({ ...f, searchCriteriaSummary: e.target.value })} />
            </Field>
            <Field label="Result">
              <select value={f.result} onChange={(e) => setF({ ...f, result: e.target.value as DiscoveryResult })}>
                {RESULTS.map((r) => <option key={r} value={r}>{humanize(r)}</option>)}
              </select>
            </Field>
            <Field label="Approx. records"><input type="number" min={0} value={f.recordCountEstimate} onChange={(e) => setF({ ...f, recordCountEstimate: e.target.value })} /></Field>
          </div>
          <Field label="Notes"><textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <button type="submit" className="dsr-btn dsr-btn--primary" disabled={act.pending}>Record search</button>
        </form>
      )}
    </Panel>
  );
}
