import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { api, type Session } from "./api";

interface AuthState {
  user: Session["user"] | null;
  /** True until the initial silent refresh (session restore from the HttpOnly cookie) settles. */
  restoring: boolean;
}

const AuthContext = createContext<AuthState>({ user: null, restoring: true });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ user: null, restoring: true });
  useEffect(() => {
    const off = api.onSession((s) => setState({ user: s?.user ?? null, restoring: false }));
    void api.refresh().then((s) => setState({ user: s?.user ?? null, restoring: false }));
    return off;
  }, []);
  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

/**
 * UI convenience only - every API call is authorized server-side. Hiding a page or a button is
 * not an access control (master prompt §21).
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, restoring } = useAuth();
  const loc = useLocation();
  if (restoring) return <p className="p-8 text-muted">Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: `${loc.pathname}${loc.search}${loc.hash}` }} />;
  return <>{children}</>;
}
