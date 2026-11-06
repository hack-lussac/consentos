import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { DsrApiError } from '../api/client';

/** Mirrors backend permission keys. UI gating only — the server enforces. */
export const P = {
  READ: 'dsr:read', MANAGE: 'dsr:manage', SLA_POLICY_MANAGE: 'dsr:sla_manage',
  EXTENSION_REQUEST: 'dsr:extension_request', APPROVE: 'dsr:approve',
  APPROVE_ERASURE: 'dsr:approve_erasure', APPROVE_EXPORT: 'dsr:approve_export',
  REVIEW: 'dsr:resolve', EVIDENCE_READ: 'evidence:read', EVIDENCE_UPLOAD: 'evidence:upload',
  EVIDENCE_DELETE: 'evidence:delete', COMMUNICATE: 'dsr:communicate',
  AUDIT_READ: 'audit:read', ERASURE_CONFIRM: 'dsr:erasure_confirm',
} as const;

interface DsrUser { id: string; permissions: ReadonlySet<string>; displayName?: (userId: string) => string }
const Ctx = createContext<DsrUser | null>(null);

/** Wrap the Privacy Operations area with the current user from your existing auth context. */
export function DsrUserProvider({ user, children }: { user: DsrUser; children: ReactNode }) {
  return <Ctx.Provider value={user}>{children}</Ctx.Provider>;
}
export function useDsrUser() {
  const u = useContext(Ctx);
  if (!u) throw new Error('DsrUserProvider is missing');
  return {
    ...u,
    can: (...perms: string[]) => perms.every((p) => u.permissions.has(p)),
    name: (id: string | null | undefined) => (!id ? 'System' : id === u.id ? 'You' : u.displayName?.(id) ?? `User ${id.slice(0, 8)}`),
  };
}

export function errorMessage(e: unknown): string {
  if (e instanceof DsrApiError) return e.message;
  return 'Something went wrong. Reload the page and try again.';
}

/** Loads data and re-runs on deps change; exposes reload. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await fn();
      if (n === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (n === seq.current) setError(errorMessage(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload };
}

/** Runs a mutation, tracks pending/error, calls onDone after success. */
export function useAction(onDone?: () => void | Promise<void>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <R,>(fn: () => Promise<R>): Promise<R | undefined> => {
    setPending(true);
    setError(null);
    try {
      const r = await fn();
      await onDone?.();
      return r;
    } catch (e) {
      setError(errorMessage(e));
      return undefined;
    } finally {
      setPending(false);
    }
  }, [onDone]);
  return { run, pending, error, clearError: () => setError(null) };
}
