import { clsx } from "clsx";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";

/**
 * The menu as one tree: sections, top-level pages, and parent pages with their related pages underneath.
 * The sidebar shows it; the bar above each page shows where you are and the pages that belong together.
 */
export type NavPage = {
  label: string; path: string; icon?: string; permission?: string; hint?: string;
  /** Other paths (relative to the organization) that count as this page, e.g. a detail page. */
  also?: string[];
  children?: NavPage[];
};
export type NavSection = { title?: string; pages: NavPage[] };
const FOLDABLE = new Set(["Connect and automate", "Organization"]);

export const NAV: NavSection[] = [
  { pages: [
    { label: "Start here", path: "/start", icon: "compass", also: ["/onboarding"], hint: "Every step in order" },
    { label: "Overview", path: "", icon: "overview", hint: "To-dos and website status today" },
    { label: "Dashboard", path: "/dashboard", icon: "dashboard", hint: "Charts, trends and the report" },
  ] },
  { title: "1 · Set up", pages: [
    { label: "Websites", path: "/websites", icon: "globe", hint: "Add a website and get the one-line code" },
    { label: "Cookies", path: "/cookies", icon: "cookie", children: [
      { label: "Cookie list and scans", path: "/cookies", hint: "Every cookie found, sorted into groups" },
      { label: "Site audit", path: "/cookie-audit", hint: "Test the website like a visitor" },
      { label: "Cookie policy page", path: "/cookie-policy", hint: "The public list of cookies, with versions" },
      { label: "Vendor directory", path: "/cookie-vendors", hint: "Who sets each cookie" },
    ] },
    { label: "Banner", path: "/banner", icon: "palette", children: [
      { label: "Design and rules", path: "/banner", hint: "Look, languages and rules per country" },
      { label: "Banner analytics", path: "/banner-analytics", hint: "Choices and A/B tests" },
      { label: "Advanced: ad networks", path: "/iab", hint: "IAB TCF and GPP. Only for websites selling ads through ad exchanges" },
    ] },
    { label: "Privacy notice", path: "/dpdp/notice", icon: "doc", permission: "compliance:read", hint: "What you collect and why (DPDP)" },
  ] },
  { title: "2 · Collect consent", pages: [
    { label: "Consent records", path: "/consent", icon: "consent", permission: "consent:read", hint: "Proof of every visitor's choice", children: [
      { label: "Records", path: "/consent", permission: "consent:read", hint: "Find a person, record a choice by hand, check the chain" },
      { label: "Proof report", path: "/consent-proof", permission: "consent:read", hint: "A printable report and a spreadsheet of every decision" },
      { label: "QR consent", path: "/consent-qr", permission: "website:read", hint: "Printable codes that collect consent in a shop or at an event" },
    ] },
    { label: "Parental consent", path: "/dpdp/guardians", icon: "family", permission: "compliance:read", hint: "Parents and guardians agree for children" },
    { label: "Consent Managers", path: "/dpdp/consent-managers", icon: "handshake", permission: "compliance:read", hint: "Consent people give through a registered Consent Manager" },
  ] },
  { title: "3 · Rights and incidents", pages: [
    { label: "Privacy requests", path: "/privacy", icon: "inbox", children: [
      { label: "Requests", path: "/privacy", permission: "privacy_ops:read", hint: "People asking to see, correct or delete data" },
      { label: "Grievances", path: "/privacy/grievances", permission: "privacy_ops:read", hint: "Complaints from people, most urgent first, with deadlines and decisions" },
      { label: "Request workflow", path: "/dsr", permission: "dsr:read", hint: "Stages, approvals and deadlines" },
      { label: "Reply templates", path: "/privacy-templates", permission: "privacy_ops:read", hint: "Ready-made messages to the person" },
      { label: "Find a person", path: "/person-report", permission: "privacy_ops:manage", hint: "Everything held on one person, in every database and connected system" },
    ] },
    { label: "Customer systems", path: "/data-connections", icon: "radar", permission: "privacy_ops:read", hint: "Shopify, HubSpot, Salesforce: find and delete a person's data" },
    { label: "Keep and delete data", path: "/dpdp/retention", icon: "hourglass", permission: "compliance:read", hint: "How long data is kept, and erasure" },
    { label: "Data breaches", path: "/breaches", icon: "alert", permission: "compliance:read", also: ["/breaches/*"], hint: "Report and handle a data leak" },
    { label: "Breach alerts", path: "/breach-alerts", icon: "radar", permission: "compliance:read", hint: "Warning signs found automatically" },
  ] },
  { title: "4 · Govern", pages: [
    { label: "Readiness and scans", path: "/dpdp", icon: "scale", children: [
      { label: "DPDP readiness", path: "/dpdp", permission: "compliance:read", hint: "What is still missing for Indian law" },
      { label: "DPDP website scan", path: "/dpdp/scan", permission: "compliance:read", hint: "Score any website against DPDP basics" },
      { label: "DPDP duty map", path: "/dpdp/duties", permission: "compliance:read", hint: "Each duty in the Act, the screen that handles it, and what stays with you" },
      { label: "Data discovery", path: "/data-discovery", permission: "compliance:read", hint: "Find where personal data lives in databases, files and forms" },
      { label: "Compliance score", path: "/compliance/posture", permission: "compliance:read", hint: "Automatic checks of live data" },
    ] },
    { label: "Records and risks", path: "/compliance", icon: "ledger", children: [
      { label: "Records and risks", path: "/compliance", permission: "compliance:read", hint: "Data list, risks, deep reviews, law checklist" },
      { label: "Compliance tasks", path: "/compliance-tasks", permission: "compliance:read", hint: "Everything that needs a person: findings, assessments, evidence" },
      { label: "Assessments and evidence", path: "/compliance/manage", permission: "compliance:read", hint: "Self-assessments, controls, evidence and approvals" },
    ] },
    { label: "Policies and documents", path: "/documents", icon: "doc", children: [
      { label: "Documents", path: "/documents", permission: "compliance:read", hint: "Policies, agreements and certificates, with versions and expiry dates" },
      { label: "Training and policies", path: "/training", hint: "Policies to read and sign, and short trainings" },
    ] },
  ] },
  { title: "5 · Vendors and trust", pages: [
    { label: "Vendors", path: "/vendors", icon: "people", children: [
      { label: "Vendors", path: "/vendors", permission: "compliance:read", hint: "Who handles personal data for you: agreements, security checks, renewals" },
      { label: "Vendor risk", path: "/vendor-risk", permission: "compliance:read", hint: "Risk, findings, contracts and approvals across all vendors" },
    ] },
    { label: "Trust Center", path: "/trust-center", icon: "badge", permission: "compliance:read", hint: "A public page showing customers how you protect their data" },
  ] },
  { title: "6 · Audit and proof", pages: [
    { label: "Audit and reports", path: "/audit-pack", icon: "badge", children: [
      { label: "Audit report", path: "/audit-pack", permission: "compliance:read", hint: "One printable report with the evidence from every part, for an auditor" },
      { label: "Audits and findings", path: "/audit-pack/programme", permission: "compliance:read", hint: "Plan audits, record what they find and track each fix until it is checked" },
      { label: "Scheduled reports", path: "/audit-pack/schedules", permission: "compliance:read", hint: "Email the board pack as a PDF every week, month or quarter" },
      { label: "Compliance report", path: "/compliance-report", permission: "compliance:read", hint: "One printable report for a board or an auditor" },
    ] },
    { label: "Activity log", path: "/audit", icon: "ledger", permission: "audit_log:read", hint: "Who did what, tamper-evident" },
  ] },
  { title: "Connect and automate", pages: [
    { label: "Integrations", path: "/integrations", icon: "plug", hint: "Webhooks and connected apps" },
    { label: "Automation", path: "/automation", icon: "workflow", permission: "compliance:read", hint: "What runs on its own, weekly summary and system health" },
    { label: "Developer portal", path: "/developer", icon: "code", hint: "API keys and documentation" },
  ] },
  { title: "Organization", pages: [
    { label: "Members", path: "/members", icon: "people", permission: "member:read" },
    { label: "Roles", path: "/roles", icon: "key", permission: "role:read" },
    { label: "Access and domains", path: "/access", icon: "lock", permission: "organization:read", hint: "Company email lock and your own sign-in address" },
    { label: "Plan", path: "/plan", icon: "badge", permission: "organization:read", hint: "Your plan, what you use and upgrades" },
  ] },
];

type Can = (permission: string) => boolean;
const visible = (p: NavPage, can: Can): NavPage | null => {
  if (p.children) {
    const children = p.children.filter((c) => !c.permission || can(c.permission));
    if (!children.length) return null;
    return { ...p, path: children[0]!.path, children };
  }
  return !p.permission || can(p.permission) ? p : null;
};
export function visibleNav(can: Can): NavSection[] {
  return NAV.map((s) => ({ ...s, pages: s.pages.map((p) => visible(p, can)).filter((p): p is NavPage => !!p) })).filter((s) => s.pages.length);
}

/** Does the current path (relative to the organization) belong to this page? */
function matches(p: NavPage, rel: string): boolean {
  if (rel === p.path) return true;
  return (p.also ?? []).some((a) => (a.endsWith("/*") ? rel.startsWith(a.slice(0, -1)) : rel === a));
}
export function locate(rel: string, can: Can): { section: NavSection; page: NavPage; child: NavPage | null } | null {
  for (const section of visibleNav(can)) {
    for (const page of section.pages) {
      if (page.children) {
        const child = page.children.find((c) => matches(c, rel));
        if (child) return { section, page, child };
      } else if (matches(page, rel)) return { section, page, child: null };
    }
  }
  return null;
}

const relPath = (pathname: string, orgId: string) => {
  const base = `/o/${orgId}`;
  return pathname === base ? "" : pathname.startsWith(`${base}/`) ? pathname.slice(base.length).replace(/\/$/, "") : pathname;
};

/** The sidebar: sections, pages, and parents that open to show their related pages. */
export function SideNav({ orgId, can, linkClass, icon }: {
  orgId: string; can: Can; linkClass: (s: { isActive: boolean }) => string; icon: (name: string, className?: string) => ReactNode;
}) {
  const { pathname } = useLocation();
  const rel = relPath(pathname, orgId);
  const here = locate(rel, can);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // The last sections fold away so the whole menu fits a laptop screen; the one you are in stays open.
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  useEffect(() => { if (here?.child) setOpen((o) => ({ ...o, [here.page.label]: true })); }, [here?.page.label, here?.child]);
  const o = `/o/${orgId}`;
  return (
    <>
      {visibleNav(can).map((s, i) => {
        const foldable = !!s.title && FOLDABLE.has(s.title);
        const sectionOpen = !foldable || (openSections[s.title!] ?? here?.section.title === s.title);
        return (
        <div key={s.title ?? i}>
          {s.title && !foldable && <p className="px-3 pb-1.5 text-[0.72rem] font-medium text-white/45">{s.title}</p>}
          {foldable && (
            <button type="button" aria-expanded={sectionOpen} onClick={() => setOpenSections((x) => ({ ...x, [s.title!]: !sectionOpen }))}
              className="flex w-full items-center justify-between rounded-md px-3 pb-1.5 text-left text-[0.72rem] font-medium text-white/45 hover:text-white/80">
              {s.title}
              <svg viewBox="0 0 20 20" aria-hidden="true" className={clsx("h-3.5 w-3.5 transition-transform", sectionOpen && "rotate-90")} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m8 5 5 5-5 5" /></svg>
            </button>
          )}
          {sectionOpen && <div className="flex flex-col gap-0.5">
            {s.pages.map((p) => {
              if (!p.children) {
                return (
                  <NavLink key={p.label} to={`${o}${p.path}`} end className={({ isActive }) => linkClass({ isActive: isActive || here?.page === p })}>
                    {icon(p.icon ?? "doc", "opacity-80 group-hover:opacity-100")}
                    {p.label}
                  </NavLink>
                );
              }
              const activeParent = here?.page.label === p.label;
              const expanded = open[p.label] ?? activeParent;
              const id = `nav-${p.label.replace(/\W+/g, "-").toLowerCase()}`;
              return (
                <div key={p.label}>
                  <div className={clsx("flex items-center rounded-lg", activeParent && !expanded && "bg-white/10")}>
                    <Link to={`${o}${p.path}`} onClick={() => setOpen((x) => ({ ...x, [p.label]: true }))}
                      className={clsx("group flex flex-1 items-center gap-3 rounded-lg px-3 py-2 text-sm", activeParent ? "font-semibold text-white" : "text-white/70 hover:bg-white/5 hover:text-white")}>
                      {icon(p.icon ?? "doc", "opacity-80 group-hover:opacity-100")}
                      {p.label}
                    </Link>
                    <button type="button" aria-expanded={expanded} aria-controls={id} aria-label={`${expanded ? "Hide" : "Show"} ${p.label} pages`}
                      onClick={() => setOpen((x) => ({ ...x, [p.label]: !expanded }))} className="rounded-md p-1.5 text-white/60 hover:bg-white/10 hover:text-white">
                      <svg viewBox="0 0 20 20" aria-hidden="true" className={clsx("h-4 w-4 transition-transform", expanded && "rotate-90")} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m8 5 5 5-5 5" /></svg>
                    </button>
                  </div>
                  {expanded && (
                    <div id={id} className="ml-[1.35rem] mt-0.5 flex flex-col gap-0.5 border-l border-white/10 pl-2">
                      {p.children.map((c) => (
                        <NavLink key={c.label} to={`${o}${c.path}`} end className={({ isActive }) => clsx(linkClass({ isActive: isActive || here?.child === c }), "py-1.5 text-[0.82rem]")}>
                          {c.label}
                        </NavLink>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>}
        </div>
        );
      })}
    </>
  );
}

/** Above each page: where you are, and the pages that belong with this one. */
export function SectionBar({ orgId, can }: { orgId: string; can: Can }) {
  const { pathname } = useLocation();
  const here = locate(relPath(pathname, orgId), can);
  if (!here) return null;
  const o = `/o/${orgId}`;
  const crumbs = [here.section.title?.replace(/^\d\s·\s/, ""), here.page.children ? here.page.label : null].filter(Boolean) as string[];
  return (
    <div className="mb-4 flex flex-col gap-3">
      {crumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="text-xs text-muted">
          <ol className="flex flex-wrap items-center gap-1.5">
            {crumbs.map((c, i) => <li key={c} className="flex items-center gap-1.5">{i > 0 && <span aria-hidden="true">›</span>}{c}</li>)}
            <li className="flex items-center gap-1.5"><span aria-hidden="true">›</span><span className="font-semibold text-ink">{(here.child ?? here.page).label}</span></li>
          </ol>
        </nav>
      )}
      {here.page.children && here.page.children.length > 1 && (
        <nav aria-label={`${here.page.label} pages`} className="-mb-2 flex gap-1 overflow-x-auto border-b border-rule">
          {here.page.children.map((c) => {
            const active = c === here.child;
            return (
              <Link key={c.label} to={`${o}${c.path}`} aria-current={active ? "page" : undefined} title={c.hint}
                className={clsx("whitespace-nowrap border-b-2 px-3 py-2 text-sm", active ? "border-notary font-semibold text-ink" : "border-transparent text-muted hover:text-ink")}>
                {c.label}
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
