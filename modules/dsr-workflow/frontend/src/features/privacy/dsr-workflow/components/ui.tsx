import { ReactNode } from 'react';
import type { SlaStatus } from '../api/types';
import { fmtRemaining, SLA_LABEL } from './format';

export function SlaBadge({ status, remainingMs }: { status: SlaStatus; remainingMs?: number }) {
  return (
    <span className={`dsr-sla dsr-sla--${status.toLowerCase()}`} title={SLA_LABEL[status]}>
      <span className="dsr-sla__dot" aria-hidden />
      {remainingMs === undefined ? SLA_LABEL[status] : `${SLA_LABEL[status]} · ${fmtRemaining(remainingMs, status)}`}
    </span>
  );
}

export function Panel({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="dsr-panel" aria-label={title}>
      <header className="dsr-panel__head">
        <h3>{title}</h3>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function ErrorNote({ message }: { message: string | null }) {
  return message ? <p className="dsr-error" role="alert">{message}</p> : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="dsr-empty">{children}</p>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="dsr-field">
      <span className="dsr-field__label">{label}</span>
      {children}
      {hint && <span className="dsr-field__hint">{hint}</span>}
    </label>
  );
}
