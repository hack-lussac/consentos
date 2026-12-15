import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/**
 * Plain-language help: a fold-out for technical details, and short explanations of the terms the law and the ad
 * industry use. Pages for compliance staff keep developer material out of the way until someone opens it.
 */

/** Technical details (code, server settings, API calls), closed until opened. */
export function ForDevelopers({ children, title = "For developers" }: { children: ReactNode; title?: string }) {
  return (
    <details className="group rounded-lg border border-rule bg-paper/60 text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 font-semibold text-muted hover:text-ink">
        <svg viewBox="0 0 20 20" aria-hidden="true" className="h-4 w-4 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m8 5 5 5-5 5" /></svg>
        {title}
      </summary>
      <div className="flex flex-col gap-2 border-t border-rule px-4 py-3">{children}</div>
    </details>
  );
}

/** One line each, for people who don't work in privacy or ad tech. */
export const GLOSSARY: Record<string, string> = {
  ROPA: "Record of processing activities: your list of what personal data you use, why, who sees it and how long you keep it.",
  DPIA: "Data protection impact assessment: a deeper review of a risky use of personal data, done before you start it.",
  DSR: "Data subject request: a person asking to see, correct or delete their data.",
  SLA: "The deadline you have to finish something, such as answering a privacy request.",
  "SLA policies": "Deadlines for each kind of privacy request, and when to warn that one is at risk.",
  "CMP ID": "The number IAB Europe gives a registered consent tool. You only need one to send consent to ad exchanges through TCF.",
  TCF: "IAB Transparency & Consent Framework: the format ad exchanges use to pass consent along. Only for sites selling ads through them.",
  GPP: "IAB Global Privacy Platform: the format for US state privacy signals, used by US ad networks.",
  GPC: "Global Privacy Control: a browser setting that tells websites not to sell or share the visitor's data.",
  origin: "A website address ANTIMORA accepts choices from, such as https://www.example.in. Add every address your site is reached at.",
  snippet: "The one line of code you put at the top of your website's pages. It shows the banner and holds back trackers until visitors agree.",
  "Rule 8(2)": "DPDP Rules, rule 8(2): before deleting someone's data for not using your service, tell them at least 48 hours ahead.",
  "Consent Manager": "A company registered with the Data Protection Board that lets people give and withdraw consent for many businesses in one place.",
  "Data Fiduciary": "The business that decides why and how personal data is used (under DPDP). That's you.",
};

/** A term with its explanation on hover and focus (and as a dotted underline so people know they can ask). */
export function Term({ k, children }: { k: keyof typeof GLOSSARY | string; children?: ReactNode }) {
  const text = GLOSSARY[k];
  if (!text) return <>{children ?? k}</>;
  return (
    <abbr title={text} tabIndex={0} className="cursor-help underline decoration-dotted underline-offset-2">
      {children ?? k}
    </abbr>
  );
}

/**
 * ANTIMORA has three scores that measure different things. Each score's page says which one it is and points to
 * the other two, so 56, 52 and 91 on three pages don't look like a contradiction.
 */
const SCORES = {
  compliance: { name: "Compliance score", path: "compliance/posture", what: "automatic checks of your live data in ANTIMORA (cookies, consent records, requests, records and risks), for all your websites" },
  readiness: { name: "DPDP readiness", path: "dpdp", what: "how much of the DPDP Act checklist you meet, including the answers you give about your business" },
  scan: { name: "DPDP website scan", path: "dpdp/scan", what: "what one website shows the public from outside (banner, tracking before consent, privacy notice), for one address" },
} as const;
export function ScoreNote({ orgId, current }: { orgId: string; current: keyof typeof SCORES }) {
  const others = (Object.keys(SCORES) as (keyof typeof SCORES)[]).filter((k) => k !== current);
  return (
    <details className="max-w-3xl text-sm text-muted">
      <summary className="cursor-pointer font-semibold text-ink">How is this score worked out?</summary>
      <p className="mt-2">
        <span className="font-semibold text-ink">{SCORES[current].name}</span> measures {SCORES[current].what}. The other scores measure different things, so
        their numbers differ:{" "}
        {others.map((k, i) => (
          <span key={k}>
            {i > 0 && " and "}
            <Link className="font-semibold text-notary underline" to={`/o/${orgId}/${SCORES[k].path}`}>{SCORES[k].name}</Link> ({SCORES[k].what})
          </span>
        ))}.
      </p>
    </details>
  );
}
