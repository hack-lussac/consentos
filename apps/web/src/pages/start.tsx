import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Badge, PageHeader } from "../components/ui";
import { api } from "../lib/api";
import { useCan } from "../lib/hooks";

type Status = "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE";
type Check = { code: string; status: Status; summary: string };
type Step = { title: string; what: string; why: string; to: string; button: string; state: State; note?: string | undefined; optional?: boolean };
type State = "done" | "check" | "todo" | "skip" | "unknown";

const BADGE: Record<State, [string, "notary" | "caution" | "danger" | "neutral"]> = {
  done: ["Done", "notary"], check: ["Needs a look", "caution"], todo: ["To do", "danger"], skip: ["Not needed", "neutral"], unknown: ["–", "neutral"],
};
const fromCheck = (c: Check | undefined): State => (!c ? "unknown" : c.status === "PASS" ? "done" : c.status === "WARN" ? "check" : c.status === "FAIL" ? "todo" : "skip");

/**
 * "Start here": every ConsentOS feature in the order you use it, in plain words, with what is already done.
 * Status comes from the same checks as Compliance posture and DPDP readiness.
 */
export function StartHerePage() {
  const { orgId = "" } = useParams();
  const can = useCan(orgId);
  const o = `/o/${orgId}`;
  const sites = useQuery({ queryKey: ["websites", orgId], queryFn: () => api.get<{ data: { id: string; name: string }[] }>(`/organizations/${orgId}/websites`).then((r) => r.data) });
  const install = useQuery({ queryKey: ["install-status", orgId], queryFn: () => api.get<{ data: { state: string }[] }>(`/organizations/${orgId}/websites/install-status`).then((r) => r.data) });
  const posture = useQuery({ queryKey: ["posture", orgId], enabled: can("compliance:read"), queryFn: () => api.get<{ checks: Check[] }>(`/organizations/${orgId}/compliance/posture`) });
  const ready = useQuery({ queryKey: ["dpdp-readiness", orgId], enabled: can("compliance:read"), queryFn: () => api.get<{ checks: Check[]; score: number | null }>(`/organizations/${orgId}/dpdp/readiness`) });
  const first = sites.data?.[0]?.id;
  const banner = useQuery({ queryKey: ["start-banner", orgId, first], enabled: !!first, queryFn: () => api.get<{ version: number | null }>(`/organizations/${orgId}/websites/${first}/banner`).catch(() => ({ version: null })) });
  const audits = useQuery({ queryKey: ["start-audits", orgId, first], enabled: !!first, queryFn: () => api.get<{ data: unknown[] }>(`/organizations/${orgId}/websites/${first}/cookie-audits`).then((r) => r.data).catch(() => []) });

  const p = (code: string) => posture.data?.checks?.find((c) => c.code === code);
  const r = (code: string) => ready.data?.checks?.find((c) => c.code === code);
  const hasSite = (sites.data?.length ?? 0) > 0;

  const phases: { title: string; intro: string; steps: Step[] }[] = [
    {
      title: "Set up (once)",
      intro: "Do these in order. After step 2, ConsentOS is already protecting your website.",
      steps: [
        { title: "Add your website", what: "Tell ConsentOS the address of your website.", why: "Everything else works per website.",
          to: `${o}/websites`, button: "Open Websites", state: sites.isLoading ? "unknown" : hasSite ? "done" : "todo" },
        { title: "Put the one-line code on your website", what: "Copy one line into the top of your website's pages.", why: "It shows the consent banner and stops tracking until visitors agree.",
          to: `${o}/websites`, button: "Get the code", state: install.isLoading ? "unknown" : install.data?.some((s) => s.state === "INSTALLED") ? "done" : hasSite ? "todo" : "unknown" },
        { title: "Find the cookies your website uses", what: "ConsentOS visits your website and lists every cookie and tracker.", why: "You can only ask consent for what you know about.",
          to: `${o}/cookies`, button: "Scan cookies", state: fromCheck(p("COOKIE_MONITORING")), note: p("COOKIE_MONITORING")?.summary },
        { title: "Sort cookies into groups", what: "Necessary, features, analytics or advertising. Most are sorted for you.", why: "Visitors choose by group, so every cookie needs one.",
          to: `${o}/cookies`, button: "Review cookies", state: fromCheck(p("COOKIE_CLASSIFIED")), note: p("COOKIE_CLASSIFIED")?.summary },
        { title: "Choose how the banner looks", what: "Colours, position, languages, and what visitors in each country see.", why: "A clear banner gets honest choices; the defaults already follow Indian law.",
          to: `${o}/banner`, button: "Open Banner", state: banner.isLoading ? "unknown" : (banner.data?.version ?? 0) > 0 ? "done" : hasSite ? "check" : "unknown",
          note: (banner.data?.version ?? 0) > 0 ? undefined : "Optional: the built-in banner works until you publish your own." },
        { title: "Fill in your company's privacy details", what: "Who answers privacy questions, and a few yes/no questions about your business.", why: "They appear on your notice and decide which checks apply to you.",
          to: `${o}/dpdp#profile`, button: "Open profile", state: fromCheck(r("CONTACT")), note: r("CONTACT")?.summary },
        { title: "Publish your privacy notice", what: "A page that says what data you collect and why. Mostly filled in for you.", why: "Indian law (DPDP) requires it before you ask for consent; the banner links to it.",
          to: `${o}/dpdp/notice`, button: "Open notice", state: fromCheck(r("NOTICE")), note: r("NOTICE")?.summary },
        { title: "Decide how long you keep data", what: "For each purpose, how long you keep people's data after they stop using you.", why: "Data you no longer need must be deleted.",
          to: `${o}/dpdp/retention`, button: "Set rules", state: fromCheck(r("RETENTION_RULES")), note: r("RETENTION_RULES")?.summary },
      ],
    },
    {
      title: "Every day (mostly automatic)",
      intro: "ConsentOS runs these by itself. Look here when something needs you.",
      steps: [
        { title: "Visitors' choices are recorded", what: "Every accept, reject and change is saved as proof.", why: "If anyone asks, you can show who agreed to what and when.",
          to: `${o}/consent`, button: "Open Consent Center", state: fromCheck(p("CONSENT_RECORDS")), note: p("CONSENT_RECORDS")?.summary },
        { title: "Nothing tracks before consent", what: "Daily scans check that no tracker runs before a visitor agrees.", why: "Tracking before consent is the most common violation.",
          to: `${o}/cookies`, button: "See scan results", state: fromCheck(p("COOKIE_PRECONSENT")), note: p("COOKIE_PRECONSENT")?.summary },
        { title: "Answer people's privacy requests", what: "People ask to see, correct or delete their data. Each request has a deadline.", why: "You must answer within the time the law allows.",
          to: `${o}/privacy`, button: "Open requests", state: fromCheck(p("DSR_DEADLINES")), note: p("DSR_DEADLINES")?.summary },
        { title: "Delete data on time", what: "People get a warning 48 hours before; then your systems delete the data.", why: "Keeps you within the retention rules you set.",
          to: `${o}/dpdp/retention`, button: "Open retention", state: fromCheck(r("ERASURE")), note: r("ERASURE")?.summary },
        { title: "Get a parent's consent for children", what: "Parents get a private link to agree before a child's data is used.", why: "Needed only if children (under 18) use your service.",
          to: `${o}/dpdp/guardians`, button: "Open parental consent", state: fromCheck(r("CHILDREN")), note: r("CHILDREN")?.summary, optional: true },
      ],
    },
    {
      title: "Check and prove (monthly)",
      intro: "Use these to find gaps and show auditors or customers that you comply.",
      steps: [
        { title: "Test your website like a visitor", what: "Clicks Reject, Accept and the privacy signal on your pages and reports anything that still tracks.", why: "Finds problems a scan can miss.",
          to: `${o}/cookie-audit`, button: "Run a site audit", state: audits.isLoading ? "unknown" : (audits.data?.length ?? 0) > 0 ? "done" : hasSite ? "check" : "unknown" },
        { title: "List what personal data you use", what: "A simple register: what data, why, who sees it, how long.", why: "The basis for your notice and any audit.",
          to: `${o}/compliance?tab=data`, button: "Open your data list", state: fromCheck(p("ROPA")), note: p("ROPA")?.summary },
        { title: "Write down risks", what: "Note what could go wrong with the data and what you do about it.", why: "Shows you thought about privacy before problems happen.",
          to: `${o}/compliance?tab=risks`, button: "Open risks", state: fromCheck(p("HIGH_RISKS")), note: p("HIGH_RISKS")?.summary },
        { title: "Report a data leak if one happens", what: "Step-by-step: assess, tell the Board and the people affected, keep evidence.", why: "Leaks must be reported quickly; this keeps the deadlines for you.",
          to: `${o}/breaches`, button: "Open Breaches", state: fromCheck(p("BREACHES")), note: p("BREACHES")?.summary, optional: true },
        { title: "See how ready you are for Indian law", what: "One checklist with everything still missing.", why: "The main DPDP duties apply from 13 May 2027.",
          to: `${o}/dpdp`, button: "Open readiness", state: ready.data?.score == null ? "unknown" : ready.data.score >= 80 ? "done" : "check",
          note: ready.data?.score != null ? `${ready.data.score}% ready` : undefined },
      ],
    },
  ];
  const all = phases.flatMap((ph) => ph.steps.filter((s) => s.state !== "skip"));
  const done = all.filter((s) => s.state === "done").length;
  const next = phases.flatMap((ph) => ph.steps).find((s) => (s.state === "todo" || s.state === "check") && !s.optional);
  let n = 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Start here">
        Every part of ConsentOS in the order you use it. Steps turn green as you finish them.
      </PageHeader>
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-rule bg-surface p-5">
        <div>
          <p className="text-sm text-muted">Progress</p>
          <p className="text-2xl font-semibold">{done} of {all.length} done</p>
          <div className="mt-2 h-2 w-64 max-w-full overflow-hidden rounded-full bg-rule" aria-hidden="true">
            <div className="h-full bg-notary" style={{ width: `${all.length ? Math.round((done / all.length) * 100) : 0}%` }} />
          </div>
        </div>
        {next && (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-muted">Next step</p>
            <p className="font-semibold">{next.title}</p>
            <Link to={next.to} className="inline-flex min-h-9 items-center rounded-lg bg-notary px-4 py-2 text-sm font-semibold text-white hover:bg-notary/90">{next.button}</Link>
          </div>
        )}
      </div>
      {phases.map((ph) => (
        <section key={ph.title} className="flex flex-col gap-3">
          <div>
            <h2 className="text-lg font-semibold">{ph.title}</h2>
            <p className="text-sm text-muted">{ph.intro}</p>
          </div>
          <ol className="flex flex-col gap-2">
            {ph.steps.map((s) => {
              n++;
              const [label, tone] = BADGE[s.state];
              return (
                <li key={s.title} className={`flex flex-wrap items-start gap-4 rounded-xl border bg-surface p-4 ${s === next ? "border-notary" : "border-rule"}`}>
                  <span aria-hidden="true" className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-semibold ${s.state === "done" ? "bg-notary text-white" : "bg-paper text-ink border border-rule"}`}>
                    {s.state === "done" ? "✓" : n}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{s.title}{s.optional && <span className="font-normal text-muted"> (if it applies)</span>}</p>
                    <p className="text-sm">{s.what}</p>
                    <p className="text-sm text-muted">Why: {s.why}</p>
                    {s.note && s.state !== "done" && <p className="mt-1 text-sm text-muted">Now: {s.note}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    {s.state !== "unknown" && <Badge tone={tone}>{label}</Badge>}
                    <Link to={s.to} className="text-sm font-semibold text-notary underline">{s.button}</Link>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      <p className="text-sm text-muted">
        More tools, when you need them: banner analytics and A/B tests, the cookie policy page, the vendor directory, IAB TCF & GPP for ad networks,
        integrations and webhooks, the developer portal, and the audit log. They are under “More tools” in the menu.
      </p>
    </div>
  );
}
