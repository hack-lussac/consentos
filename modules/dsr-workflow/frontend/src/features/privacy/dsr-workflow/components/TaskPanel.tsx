import { FormEvent, useState } from 'react';
import { dsrApi } from '../api/client';
import type { TaskStatus, TaskType, Workspace } from '../api/types';
import { P, useAction, useDsrUser } from '../hooks/useDsr';
import { fmtDate, humanize } from './format';
import { Empty, ErrorNote, Field, Panel } from './ui';

interface Props { requestId: string; ws: Workspace; onChange: () => Promise<void> }
const NEXT: Record<TaskStatus, TaskStatus[]> = {
  OPEN: ['IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED'], IN_PROGRESS: ['BLOCKED', 'COMPLETED', 'CANCELLED'],
  BLOCKED: ['IN_PROGRESS', 'CANCELLED'], COMPLETED: ['IN_PROGRESS'], CANCELLED: [],
};
const ACTION: Record<TaskStatus, string> = {
  OPEN: 'Reopen', IN_PROGRESS: 'Start', BLOCKED: 'Mark blocked', COMPLETED: 'Complete', CANCELLED: 'Cancel',
};

export function TaskPanel({ requestId, ws, onChange }: Props) {
  const { can, id: me, name } = useDsrUser();
  const act = useAction(onChange);
  const [form, setForm] = useState({ type: 'DISCOVERY' as TaskType, title: '', department: '', systemName: '', assigneeId: '', dueAt: '' });
  const closed = ws.workflow.stage === 'CLOSED';
  const open = ws.tasks.filter((t) => ['OPEN', 'IN_PROGRESS', 'BLOCKED'].includes(t.status));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      await dsrApi.createTask(requestId, {
        type: form.type, title: form.title.trim(), department: form.department.trim() || undefined,
        systemName: form.systemName.trim() || undefined, assigneeId: form.assigneeId.trim() || null,
        dueAt: form.dueAt ? new Date(`${form.dueAt}T23:59:59Z`).toISOString() : null,
      });
      setForm({ ...form, title: '', systemName: '' });
    });
  };

  return (
    <Panel title={`Tasks (${open.length} open of ${ws.tasks.length})`}>
      {ws.tasks.length === 0 ? (
        <Empty>No tasks yet. Assign a discovery task to each department or system owner that may hold this person’s data.</Empty>
      ) : (
        <ul className="dsr-list">
          {ws.tasks.map((t) => {
            const mayUpdate = can(P.MANAGE) || t.assigneeId === me;
            return (
              <li key={t.id} className={`dsr-task dsr-task--${t.status.toLowerCase()}`}>
                <div>
                  <strong>{t.title}</strong>
                  <p className="dsr-muted">
                    {humanize(t.type)}
                    {t.department && ` · ${t.department}`}
                    {t.systemName && ` · ${t.systemName}`}
                    {` · ${t.assigneeId ? name(t.assigneeId) : 'Unassigned'}`}
                    {t.dueAt && ` · due ${fmtDate(t.dueAt)}`}
                  </p>
                </div>
                <div className="dsr-task__actions">
                  <span className="dsr-status">{humanize(t.status)}</span>
                  {mayUpdate && !closed && NEXT[t.status].map((s) => (
                    <button key={s} type="button" className="dsr-btn dsr-btn--small" disabled={act.pending}
                      onClick={() => act.run(() => dsrApi.updateTask(t.id, { status: s }))}>
                      {t.status === 'COMPLETED' && s === 'IN_PROGRESS' ? 'Reopen' : ACTION[s]}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ErrorNote message={act.error} />

      {can(P.MANAGE) && !closed && (
        <form className="dsr-form" onSubmit={submit}>
          <h4>Add task</h4>
          <div className="dsr-form__row">
            <Field label="Type">
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as TaskType })}>
                {(['DISCOVERY', 'FULFILLMENT', 'REVIEW', 'OTHER'] as TaskType[]).map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
              </select>
            </Field>
            <Field label="Title"><input required minLength={3} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          </div>
          <div className="dsr-form__row">
            <Field label="Department"><input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></Field>
            <Field label="System"><input value={form.systemName} onChange={(e) => setForm({ ...form, systemName: e.target.value })} /></Field>
          </div>
          <div className="dsr-form__row">
            <Field label="Assignee user ID" hint="Replace with your existing user picker">
              <input value={form.assigneeId} onChange={(e) => setForm({ ...form, assigneeId: e.target.value })} />
            </Field>
            <Field label="Due date"><input type="date" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></Field>
          </div>
          <button type="submit" className="dsr-btn dsr-btn--primary" disabled={act.pending}>Add task</button>
        </form>
      )}
    </Panel>
  );
}
