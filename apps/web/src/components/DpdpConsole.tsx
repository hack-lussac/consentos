import { Link } from "react-router-dom";
import { dpdpDaysLeft } from "../pages/home";
import { OPEN_SEARCH } from "./CommandPalette";

export interface ConsoleData {
  orgName: string; orgId: string; region: string; generatedAt: string;
  urgent: { count: number; first: string | null }; soon: number;
  readiness: number | null; setup: { done: number; total: number } | null;
  websites: { live: number; active: number } | null;
  requests: { open: number; late: number; dueThisWeek: number } | null;
}
// The Rules were notified on 13 November 2025; the main duties apply from 13 May 2027.
const START = Date.UTC(2025, 10, 13);
const END = Date.UTC(2027, 4, 13);
const bar = (f: number, n = 24) => { const k = Math.max(0, Math.min(n, Math.round(f * n))); return "█".repeat(k) + "░".repeat(n - k); };

function Row({ k, children, tone }: { k: string; children: React.ReactNode; tone?: "bad" | "warn" | "ok" | undefined }) {
  return (
    <div className="grid grid-cols-[9.5rem_1fr] gap-x-3 py-0.5 max-sm:grid-cols-1">
      <dt className="text-[#6fbf8c]">{k}</dt>
      <dd className={tone === "bad" ? "text-[#ff8a8a]" : tone === "warn" ? "text-[#ffc866]" : "text-[#b9ffd0]"}>{children}</dd>
    </div>
  );
}
const lnk = "underline decoration-[#2f7d4b] underline-offset-4 hover:text-white";

/** A shell-style status panel for the Overview. Every value is live from the organization's own data; nothing here is decoration. */
export function DpdpConsole({ d }: { d: ConsoleData }) {
  const o = `/o/${d.orgId}`;
  const at = new Date(d.generatedAt).getTime(); // the moment the numbers were taken, so the panel is consistent
  const days = dpdpDaysLeft(at);
  const elapsed = (at - START) / (END - START);
  const time = new Date(d.generatedAt).toLocaleTimeString([], { hour12: false });
  return (
    <section aria-label="DPDP console" className="overflow-hidden rounded-lg border border-[#1f4d31] bg-[#030a06] font-mono text-[0.84rem] leading-6 text-[#b9ffd0] shadow-[0_0_28px_-14px_rgba(57,255,122,0.6)]">
      <div className="flex items-center gap-2 border-b border-[#1f4d31] bg-[#07140c] px-4 py-1.5 text-xs text-[#6fbf8c]">
        <span aria-hidden="true" className="flex gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-[#ff5f5f]/70" /><i className="h-2.5 w-2.5 rounded-full bg-[#ffbe46]/70" /><i className="h-2.5 w-2.5 rounded-full bg-[#39ff7a]/70" /></span>
        <span className="truncate">dpdp-console · {d.region}</span>
        <span className="ml-auto hidden sm:inline">checked {time}, refreshes every 2 min</span>
      </div>
      <div className="px-4 py-3">
        <p className="break-all text-[#39ff7a]"><span aria-hidden="true">antimora@dpdp:~$ </span><span className="text-[#b9ffd0]">status --org {JSON.stringify(d.orgName)}</span><span aria-hidden="true" className="ml-1 inline-block h-4 w-2 translate-y-0.5 animate-pulse bg-[#39ff7a]" /></p>
        <dl className="mt-2">
          <Row k="dpdp deadline" tone={days <= 0 ? "bad" : days <= 90 ? "warn" : undefined}>
            {days > 0 ? <>{days} days left (13 May 2027)</> : <>in force since 13 May 2027</>}
            <span aria-hidden="true" className="mt-0.5 block text-[#52b075]">[{bar(elapsed)}] {Math.max(0, Math.min(100, Math.round(elapsed * 100)))}% of the 18 months used</span>
          </Row>
          <Row k="needs you now" tone={d.urgent.count ? "bad" : "ok"}>
            {d.urgent.count ? <><Link className={lnk} to={`${o}#todo`}>{d.urgent.count} item{d.urgent.count === 1 ? "" : "s"}</Link>{d.urgent.first ? <span className="text-[#b9ffd0]/80">, first: {d.urgent.first}</span> : null}</> : "0, nothing urgent"}
          </Row>
          <Row k="coming up" tone={d.soon ? "warn" : "ok"}>{d.soon} this week</Row>
          <Row k="dpdp readiness" tone={d.readiness === null ? undefined : d.readiness >= 80 ? "ok" : d.readiness >= 50 ? "warn" : "bad"}>
            {d.readiness === null ? <span className="text-[#6fbf8c]">not scored yet</span> : <><Link className={lnk} to={`${o}/dpdp`}>{d.readiness} / 100</Link> <span aria-hidden="true" className="text-[#52b075]">[{bar(d.readiness / 100, 16)}]</span></>}
          </Row>
          {d.websites && <Row k="websites live" tone={d.websites.active === 0 ? undefined : d.websites.live === d.websites.active ? "ok" : "warn"}><Link className={lnk} to={`${o}/websites`}>{d.websites.live} of {d.websites.active}</Link></Row>}
          {d.requests && <Row k="privacy requests" tone={d.requests.late ? "bad" : undefined}><Link className={lnk} to={`${o}/privacy`}>{d.requests.open} open</Link>, {d.requests.late} late, {d.requests.dueThisWeek} due this week</Row>}
          {d.setup && <Row k="setup" tone={d.setup.done === d.setup.total ? "ok" : undefined}><Link className={lnk} to={`${o}/start`}>{d.setup.done} of {d.setup.total} steps</Link></Row>}
        </dl>
        <p className="mt-2 text-xs text-[#6fbf8c]">
          <button type="button" className="underline decoration-[#2f7d4b] underline-offset-4 hover:text-white" onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH))}>Press Ctrl K</button> to jump to any page.
        </p>
      </div>
    </section>
  );
}
