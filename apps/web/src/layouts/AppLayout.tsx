import { clsx } from "clsx";
import { NavLink, Outlet, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useCan, useMyOrgs } from "../lib/hooks";

const link = ({ isActive }: { isActive: boolean }) =>
  clsx(
    "block rounded-md px-3 py-1.5 text-sm",
    isActive ? "bg-notary/10 font-semibold text-notary" : "text-ink hover:bg-rule/40",
  );

export function AppLayout() {
  const { user } = useAuth();
  const { orgId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: orgs } = useMyOrgs();
  const can = useCan(orgId ?? "");
  const signOut = async () => {
    await api.logout();
    qc.clear();
    navigate("/login", { replace: true });
  };
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <aside className="flex flex-col gap-6 border-b border-rule bg-surface px-4 py-5 md:w-64 md:border-b-0 md:border-r">
        <NavLink to="/" className="text-base font-bold text-notary">
          ConsentOS
        </NavLink>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Organization</span>
          <select
            aria-label="Switch organization"
            className="rounded-md border border-rule bg-paper px-2 py-1.5"
            value={orgId ?? ""}
            onChange={(e) => navigate(e.target.value ? `/o/${e.target.value}` : "/")}
          >
            <option value="">All organizations</option>
            {orgs?.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <NavLink to={orgId ? `/o/${orgId}/onboarding` : "/onboarding"} className={link}>
          Customer onboarding
        </NavLink>
        {orgId && (
          <nav aria-label="Organization" className="flex flex-col gap-0.5">
            <NavLink to={`/o/${orgId}/dashboard`} className={link}>
              Dashboard
            </NavLink>
            <NavLink end to={`/o/${orgId}`} className={link}>
              Overview
            </NavLink>
            {can("consent:read") && (
              <NavLink to={`/o/${orgId}/consent`} className={link}>
                Consent Center
              </NavLink>
            )}
            <NavLink to={`/o/${orgId}/cookies`} className={link}>
              Cookie Management
            </NavLink>
            {can("privacy_ops:read") && (
              <NavLink to={`/o/${orgId}/privacy`} className={link}>
                Privacy Operations
              </NavLink>
            )}
            {can("dsr:read") && (
              <NavLink to={`/o/${orgId}/dsr`} className={link}>
                DSR Management
              </NavLink>
            )}
            <NavLink to={`/o/${orgId}/compliance`} className={link}>
              Compliance
            </NavLink>
            <NavLink to={`/o/${orgId}/integrations`} className={link}>
              Integrations
            </NavLink>
            <NavLink to={`/o/${orgId}/developer`} className={link}>
              Developer Portal
            </NavLink>
            {can("member:read") && (
              <NavLink to={`/o/${orgId}/members`} className={link}>
                Members
              </NavLink>
            )}
            {can("role:read") && (
              <NavLink to={`/o/${orgId}/roles`} className={link}>
                Roles
              </NavLink>
            )}
            {can("audit_log:read") && (
              <NavLink to={`/o/${orgId}/audit`} className={link}>
                Audit log
              </NavLink>
            )}
          </nav>
        )}
        <nav aria-label="Account" className="mt-auto flex flex-col gap-0.5 border-t border-rule pt-4">
          <p className="px-3 pb-1 text-xs text-muted">{user?.email}</p>
          <NavLink to="/settings/security" className={link}>
            Security
          </NavLink>
          <button onClick={signOut} className="rounded-md px-3 py-1.5 text-left text-sm hover:bg-rule/40">
            Sign out
          </button>
        </nav>
      </aside>
      <main id="main" className="w-full max-w-5xl flex-1 px-6 py-8 md:px-10">
        <Outlet />
      </main>
    </div>
  );
}
