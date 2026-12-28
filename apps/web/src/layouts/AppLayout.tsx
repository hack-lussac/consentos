import { clsx } from "clsx";
import { useEffect, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Seal } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePlatformAccess } from "../pages/platform";
import { useCan, useMyOrgs } from "../lib/hooks";
import { useTenant } from "../lib/tenant";
import { CommandPalette, OPEN_SEARCH } from "../components/CommandPalette";
import { NotificationBell } from "../components/NotificationBell";
import { ThemeToggle } from "../components/ThemeToggle";
import { SectionBar, SideNav } from "./navigation";

// ------------------------------------------------------------------------------------------ icons
const paths: Record<string, ReactNode> = {
  dashboard: <><rect x="3" y="3" width="6" height="7" rx="1.2" /><rect x="11" y="3" width="6" height="4" rx="1.2" /><rect x="11" y="9" width="6" height="8" rx="1.2" /><rect x="3" y="12" width="6" height="5" rx="1.2" /></>,
  overview: <><path d="M4 16V9.5L10 4l6 5.5V16a1 1 0 0 1-1 1h-3v-4H8v4H5a1 1 0 0 1-1-1Z" /></>,
  globe: <><circle cx="10" cy="10" r="7" /><path d="M3 10h14M10 3c2 2.2 2.8 4.5 2.8 7S12 14.8 10 17c-2-2.2-2.8-4.5-2.8-7S8 5.2 10 3Z" /></>,
  consent: <><path d="M10 3 4 5.5v4.2c0 3.6 2.5 6.3 6 7.3 3.5-1 6-3.7 6-7.3V5.5L10 3Z" /><path d="m7.5 10 1.8 1.8 3.4-3.6" /></>,
  cookie: <><path d="M16.8 10.6A6.8 6.8 0 1 1 9.4 3.2a2.6 2.6 0 0 0 3.4 3.4 2.6 2.6 0 0 0 4 4Z" /><circle cx="7.5" cy="9" r=".8" /><circle cx="10.5" cy="13" r=".8" /><circle cx="7" cy="13.2" r=".6" /></>,
  inbox: <><path d="M3 11h4l1.2 2h3.6L13 11h4" /><path d="M5 4.5h10l2 6.5v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4l2-6.5Z" /></>,
  workflow: <><rect x="3" y="3.5" width="5" height="4" rx="1" /><rect x="12" y="12.5" width="5" height="4" rx="1" /><path d="M5.5 7.5V11a1.5 1.5 0 0 0 1.5 1.5h5" /></>,
  scale: <><path d="M10 3v14M6 17h8M4 6h12" /><path d="m4 6-2 5a2.5 2.5 0 0 0 4 0L4 6ZM16 6l-2 5a2.5 2.5 0 0 0 4 0l-2-5Z" /></>,
  gauge: <><path d="M3.5 13.5a6.5 6.5 0 1 1 13 0" /><path d="m10 13.5 3-4" /><path d="M3 16.5h14" /></>,
  ledger: <><rect x="4" y="3" width="12" height="14" rx="1.5" /><path d="M7 7h6M7 10h6M7 13h4" /></>,
  plug: <><path d="M7 3v4M13 3v4M5 7h10v2.5a5 5 0 0 1-10 0V7Z" /><path d="M10 14.5V17" /></>,
  code: <><path d="m7 6-4 4 4 4M13 6l4 4-4 4" /></>,
  people: <><circle cx="7.5" cy="7" r="2.6" /><path d="M2.8 16a4.8 4.8 0 0 1 9.4 0" /><circle cx="14" cy="7.8" r="2" /><path d="M13.2 12a3.8 3.8 0 0 1 4.3 4" /></>,
  key: <><circle cx="7" cy="12" r="3.5" /><path d="m9.5 9.5 6-6M13.5 5.5l2 2" /></>,
  rocket: <><path d="M11.5 4.5c2-1.3 4-1.5 5-1.5 0 1-.2 3-1.5 5l-5 5-3.5-3.5 5-5Z" /><path d="m7 9.5-3 .5 2.5-3H9M10.5 13l-.5 3 3-2.5V11" /></>,
  alert: <><path d="M10 3.5 2.8 16a.8.8 0 0 0 .7 1.2h13a.8.8 0 0 0 .7-1.2L10 3.5Z" /><path d="M10 8.5v3.5M10 14.6v.1" /></>,
  radar: <><circle cx="10" cy="10" r="7" /><circle cx="10" cy="10" r="3.5" /><path d="M10 10 15 5" /></>,
  palette: <><path d="M10 3a7 7 0 1 0 0 14c1 0 1.5-.7 1.5-1.4 0-.9-.8-1.3-.8-2.1 0-.8.7-1.5 1.6-1.5H14a3 3 0 0 0 3-3C17 5.7 13.9 3 10 3Z" /><circle cx="6.5" cy="9" r=".9" /><circle cx="9" cy="6" r=".9" /><circle cx="13" cy="6.5" r=".9" /></>,
  chart: <><path d="M3.5 16.5h13" /><path d="M6 13.5v-4M10 13.5V5.5M14 13.5v-6.5" /></>,
  doc: <><path d="M6 3h6l3 3v11H6z" /><path d="M12 3v3h3M8.5 10h4M8.5 13h4" /></>,
  book: <><path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H16v12H5.5A1.5 1.5 0 0 0 4 16.5z" /><path d="M4 16.5A1.5 1.5 0 0 0 5.5 18H16" /></>,
  badge: <><circle cx="10" cy="8" r="4.5" /><path d="m7.5 12 -1.5 5 4-2 4 2-1.5-5" /></>,
  flag: <><path d="M5 17V3.5M5 4h9l-1.8 3L14 10H5" /></>,
  hourglass: <><path d="M6 3h8M6 17h8M7 3c0 4 6 4 6 7s-6 3-6 7M13 3c0 4-6 4-6 7s6 3 6 7" /></>,
  family: <><circle cx="7" cy="6" r="2.3" /><circle cx="14" cy="8.5" r="1.7" /><path d="M2.8 16a4.3 4.3 0 0 1 8.4 0M11.3 16a3 3 0 0 1 5.6 0" /></>,
  handshake: <><path d="M2 8l3.5-3h3L11 7l-2 2a1.4 1.4 0 0 1-2-2" /><path d="M18 8l-3.5-3H12" /><path d="M4 9.5l5.5 5.5a1.4 1.4 0 0 0 2-2M8 12l2.5 2.5a1.4 1.4 0 0 0 2-2l-1-1M11.5 11.5l1 1a1.4 1.4 0 0 0 2-2L16 9" /></>,
  compass: <><circle cx="10" cy="10" r="7" /><path d="m12.8 7.2-1.7 3.9-3.9 1.7 1.7-3.9 3.9-1.7Z" /></>,
  lock: <><rect x="4.5" y="9" width="11" height="8" rx="1.5" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" /></>,
  exit: <><path d="M8 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3M12 6.5 15.5 10 12 13.5M15.5 10H8" /></>,
  menu: <><path d="M3.5 6h13M3.5 10h13M3.5 14h13" /></>,
  close: <><path d="m5 5 10 10M15 5 5 15" /></>,
};
function Icon({ name, className }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className={clsx("h-[18px] w-[18px] shrink-0", className)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

const navLink = ({ isActive }: { isActive: boolean }) =>
  clsx(
    "group flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm",
    isActive
      ? "bg-white/10 font-semibold text-white shadow-[inset_2px_0_0_rgb(var(--seal))]"
      : "text-white/70 hover:bg-white/5 hover:text-white",
  );

export function AppLayout() {
  const { user } = useAuth();
  const platform = usePlatformAccess();
  const { orgId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const { data: orgs } = useMyOrgs();
  const can = useCan(orgId ?? "");
  const [open, setOpen] = useState(false);
  // Desktop only: the person can hide the menu to get a wider page. Remembered in this browser.
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem("antimora.sidebar") === "hidden"; } catch { return false; }
  });
  const toggleSidebar = () => setHidden((h) => {
    const next = !h;
    try { localStorage.setItem("antimora.sidebar", next ? "hidden" : "shown"); } catch { /* private mode */ }
    return next;
  });
  const { data: tenant } = useTenant();
  const current = orgs?.find((o) => o.id === orgId);

  useEffect(() => setOpen(false), [location.pathname]);

  // On a customer's own domain only that organization exists (the API enforces the same).
  useEffect(() => {
    if (!tenant) return;
    const outside = location.pathname === "/" || location.pathname === "/onboarding" || (orgId !== undefined && orgId !== tenant.id);
    if (outside) navigate(`/o/${tenant.id}`, { replace: true });
  }, [tenant, orgId, location.pathname, navigate]);

  // An organization this person doesn't belong to (a stale bookmark, a mistyped id): back to their own list instead of a broken page.
  useEffect(() => {
    if (!tenant && orgs && orgId && !orgs.some((o) => o.id === orgId)) navigate("/", { replace: true });
  }, [tenant, orgs, orgId, navigate]);

  const signOut = async () => {
    await api.logout();
    qc.clear();
    navigate("/login", { replace: true });
  };

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-5 pb-4 pt-5">
        <NavLink to="/" className="flex items-center gap-2.5 text-[1.05rem] font-extrabold tracking-tight text-white">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-6 w-6 shrink-0 text-seal" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M12 2.5 20 7v10l-8 4.5L4 17V7l8-4.5Z" /><path d="m8.5 12.2 2.4 2.4 4.6-4.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>ANTI<span className="text-seal">MORA</span></span>
        </NavLink>
        <button type="button" className="rounded-md p-1.5 text-white/70 hover:bg-white/10 hover:text-white md:hidden" aria-label="Close menu" onClick={() => setOpen(false)}>
          <Icon name="close" />
        </button>
        <button type="button" className="hidden rounded-md p-1.5 text-white/60 hover:bg-white/10 hover:text-white md:block" aria-label="Hide menu" title="Hide menu" onClick={toggleSidebar}>
          <Icon name="menu" />
        </button>
      </div>

      <div className="mx-3 mb-4 flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3">
        <Seal name={tenant?.name ?? current?.name ?? "ANTIMORA"} />
        {tenant ? (
          <div className="min-w-0 flex-1">
            <span className="block text-[0.7rem] font-medium text-white/50">Organization</span>
            <span className="block truncate py-0.5 text-sm font-semibold text-white">{tenant.name}</span>
          </div>
        ) : (
        <label className="min-w-0 flex-1">
          <span className="block text-[0.7rem] font-medium text-white/50">Organization</span>
          <select
            aria-label="Switch organization"
            className="-ml-1 w-full cursor-pointer truncate border-0 bg-transparent py-0.5 pl-1 pr-6 text-sm font-semibold text-white focus:shadow-none [&>option]:text-ink"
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
        )}
      </div>

      {orgId && (
        <div className="mx-3 mb-3 flex items-center gap-2">
          <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH))} aria-label="Search pages"
            className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-left text-sm text-white/60 hover:bg-white/10 hover:text-white">
            <svg viewBox="0 0 20 20" aria-hidden="true" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="9" cy="9" r="5.5" /><path d="m13.2 13.2 3.3 3.3" /></svg>
            <span className="flex-1 truncate">Search</span>
            <kbd className="hidden rounded border border-white/15 px-1.5 text-[0.65rem] text-white/50 lg:inline">Ctrl K</kbd>
          </button>
          {can("compliance:read") && <NotificationBell key={orgId} orgId={orgId} />}
        </div>
      )}

      <nav aria-label="Organization" className="nav-scroll flex-1 space-y-4 overflow-y-auto px-3 pb-4">
        {orgId ? (
          <SideNav orgId={orgId} can={can} linkClass={navLink}
            icon={(name, className) => <Icon name={name as keyof typeof paths} className={className} />} />
        ) : (
          <div className="flex flex-col gap-0.5">
            <NavLink to="/" end className={navLink}>
              <Icon name="overview" />
              All organizations
            </NavLink>
            <NavLink to="/onboarding" className={navLink}>
              <Icon name="rocket" />
              Customer onboarding
            </NavLink>
            {(orgs?.length ?? 0) >= 2 && (
              <NavLink to="/consultant" className={navLink}>
                <Icon name="overview" />
                Clients
              </NavLink>
            )}
            {platform.data && (
              <NavLink to="/platform" className={navLink}>
                <Icon name="lock" />
                Platform
              </NavLink>
            )}
            <p className="px-3 pt-3 text-xs leading-5 text-white/50">Choose an organization above to see its consent, cookies and requests.</p>
          </div>
        )}
      </nav>

      {/* Account: one compact row, so the whole menu fits on a laptop screen without scrolling. */}
      <div className="flex items-center gap-2 border-t border-white/10 px-3 py-2.5">
        <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-xs font-semibold text-white">
          {(user?.displayName || user?.email || "?").slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          {user?.displayName && <p className="truncate text-sm font-medium text-white">{user.displayName}</p>}
          <p className="truncate text-xs text-white/55">{user?.email}</p>
        </div>
        <nav aria-label="Account" className="flex shrink-0 items-center gap-0.5">
          <NavLink to="/settings/security" title="Security" aria-label="Security"
            className={({ isActive }) => clsx("rounded-md p-1.5 hover:bg-white/10 hover:text-white", isActive ? "bg-white/10 text-white" : "text-white/65")}>
            <Icon name="lock" />
          </NavLink>
          <ThemeToggle />
          <button onClick={signOut} title="Sign out" aria-label="Sign out" className="rounded-md p-1.5 text-white/65 hover:bg-white/10 hover:text-white">
            <Icon name="exit" />
          </button>
        </nav>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen md:flex">
      <CommandPalette orgId={orgId} can={can} />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      {/* Phone and tablet: a top bar and a drawer. */}
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-white/10 bg-navy px-4 py-3 md:hidden">
        <button type="button" className="rounded-md p-1.5 text-white hover:bg-white/10" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}>
          <Icon name="menu" />
        </button>
        <span className="text-sm font-bold text-white">
          ANTI<span className="text-seal">MORA</span>
        </span>
        <span className="w-8" />
      </div>
      {open && <div className="fixed inset-0 z-40 bg-navy/60 md:hidden" aria-hidden="true" onClick={() => setOpen(false)} />}

      <aside
        className={clsx(
          "fixed inset-y-0 left-0 z-50 w-[17rem] shrink-0 bg-navy transition-transform md:sticky md:top-0 md:z-auto md:h-screen md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
          hidden && "md:hidden",
        )}
      >
        {sidebar}
      </aside>

      <main id="main" className="min-w-0 flex-1">
        {hidden && (
          <div className="sticky top-0 z-30 hidden items-center gap-3 border-b border-rule bg-surface/90 px-[var(--gutter)] py-2 backdrop-blur md:flex">
            <button type="button" className="rounded-md border border-rule p-1.5 text-muted hover:bg-paper hover:text-ink" aria-label="Show menu" title="Show menu" onClick={toggleSidebar}>
              <Icon name="menu" />
            </button>
            <span className="text-sm font-bold text-ink">ANTI<span className="text-notary">MORA</span></span>
            {current && <span className="truncate text-sm text-muted">{current.name}</span>}
            <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH))} aria-label="Search pages"
              className="ml-auto rounded-md border border-rule px-3 py-1 text-sm text-muted hover:bg-paper hover:text-ink">Search <kbd className="ml-1 text-xs">Ctrl K</kbd></button>
          </div>
        )}
        <div className={clsx("mx-auto w-full px-[var(--gutter)] py-6 md:py-8", hidden ? "max-w-7xl" : "max-w-6xl")}>
          {orgId && <SectionBar orgId={orgId} can={can} />}
          <Outlet />
        </div>
      </main>
    </div>
  );
}
