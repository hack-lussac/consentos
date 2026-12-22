import { clsx } from "clsx";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDateTime } from "../lib/format";

type Auto = { log: { id: string; detail: string; at: string }[]; health: { status: "OK" | "WARN" | "PROBLEM"; checks: { key: string; label: string; level: string; text: string }[] } };
type Gaps = { gaps: { area: string; level: "HIGH" | "MEDIUM"; text: string }[] };
const seenKey = (orgId: string) => `antimora-bell-${orgId}`;
const getSeen = (orgId: string) => { try { return Number(localStorage.getItem(seenKey(orgId)) ?? 0); } catch { return 0; } };

/** A bell with what ANTIMORA did on its own, what needs attention, and any problem in the background jobs. */
export function NotificationBell({ orgId }: { orgId: string }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(() => getSeen(orgId));
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const auto = useQuery({ queryKey: ["bell-auto", orgId], queryFn: () => api.get<Auto>(`/organizations/${orgId}/automation`), staleTime: 120_000, refetchInterval: 300_000, retry: false });
  const gaps = useQuery({ queryKey: ["bell-gaps", orgId], queryFn: () => api.get<Gaps>(`/organizations/${orgId}/audit-pack?period=3m`), enabled: open, staleTime: 300_000, retry: false });

  const vend = useQuery({ queryKey: ["vendor-alerts", orgId], queryFn: () => api.get<{ total: number; data: { kind: string; ref: string; severity: string; vendor: string; title: string }[] }>(`/organizations/${orgId}/vendor-risk/alerts`), enabled: open, staleTime: 120_000, retry: false });

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { const t = e.target as Node; if (box.current && !box.current.contains(t) && !panel.current?.contains(t)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  if (auto.isError || !auto.data) return null; // no access, or not installed: show nothing
  const log = auto.data.log.slice(0, 6);
  const newest = log[0] ? new Date(log[0].at).getTime() : 0;
  const problems = auto.data.health.checks.filter((c) => c.level === "PROBLEM");
  const unread = newest > seen || problems.length > 0;
  const toggle = () => {
    // The panel is drawn on top of the whole page (not inside the menu), so the page content can never cover it.
    const r = box.current?.getBoundingClientRect();
    if (r) setPos({ top: Math.round(r.bottom + 8), left: Math.max(8, Math.min(Math.round(r.left), window.innerWidth - 19 * 16 - 8)) });
    setOpen((v) => !v);
    if (!open) { const t = Date.now(); try { localStorage.setItem(seenKey(orgId), String(t)); } catch { /* ignore */ } setSeen(t); }
  };
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={toggle} aria-label={unread ? "Notifications, something new" : "Notifications"} aria-expanded={open}
        className="relative rounded-lg border border-white/10 bg-white/[0.04] p-2 text-white/75 hover:bg-white/10 hover:text-white">
        <svg viewBox="0 0 20 20" aria-hidden="true" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 8a5 5 0 0 1 10 0c0 4 1.5 5 1.5 5h-13S5 12 5 8Z" /><path d="M8.5 16a1.6 1.6 0 0 0 3 0" /></svg>
        {unread && <span aria-hidden="true" className={clsx("absolute right-1 top-1 h-2 w-2 rounded-full ring-2 ring-navy", problems.length ? "bg-danger" : "bg-seal")} />}
      </button>
      {open && (
        createPortal(<div ref={panel} role="dialog" aria-label="Notifications" style={{ top: pos.top, left: pos.left }} className="fixed z-[70] max-h-[70vh] w-[19rem] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-rule bg-surface p-3 text-ink shadow-lift">
          {problems.length > 0 && (
            <div className="mb-3 rounded-lg bg-danger/10 p-2.5 text-sm"><p className="font-semibold text-danger">{problems.length === 1 ? "A background job has a problem" : `${problems.length} background jobs have problems`}</p>
              <p className="mt-0.5 text-muted">{problems[0]!.text}</p></div>
          )}
          <h3 className="text-sm font-semibold">Needs attention</h3>
          {gaps.isLoading && <p className="py-2 text-sm text-muted">Checking…</p>}
          {gaps.data && (gaps.data.gaps.length === 0 ? <p className="py-2 text-sm text-muted">Nothing urgent.</p> : (
            <ul className="mt-1 space-y-1.5">{gaps.data.gaps.slice(0, 3).map((g) => <li key={g.text} className="text-sm"><span className={clsx("mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle", g.level === "HIGH" ? "bg-danger" : "bg-caution")} />{g.text}</li>)}</ul>
          ))}
          {!!vend.data?.total && (
            <div className="mt-2 border-t border-rule pt-2">
              <p className="text-sm font-semibold">Vendors ({vend.data.total})</p>
              <ul className="mt-1 space-y-1.5">{vend.data.data.slice(0, 3).map((v) => <li key={`${v.kind}-${v.ref}`} className="text-sm"><span className={clsx("mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle", v.severity === "HIGH" ? "bg-danger" : "bg-caution")} /><b>{v.vendor}</b>: {v.title}</li>)}</ul>
              <Link to={`/o/${orgId}/vendor-risk`} onClick={() => setOpen(false)} className="mt-1 block text-sm font-semibold text-notary hover:underline">Open vendor risk</Link>
            </div>
          )}
          <h3 className="mt-3 text-sm font-semibold">Done automatically</h3>
          {log.length === 0 ? <p className="py-2 text-sm text-muted">Nothing yet.</p> : (
            <ul className="mt-1 space-y-1.5">{log.map((l) => <li key={l.id} className="text-sm">{l.detail}<span className="block text-xs text-muted">{fmtDateTime(l.at)}</span></li>)}</ul>
          )}
          <Link to={`/o/${orgId}/automation`} onClick={() => setOpen(false)} className="mt-3 block border-t border-rule pt-2 text-sm font-semibold text-notary hover:underline">Open Automation</Link>
        </div>, document.body)
      )}
    </div>
  );
}
