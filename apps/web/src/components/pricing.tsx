import type { ReactNode } from "react";
import clsx from "clsx";

export type Resource =
  | "websites" | "members" | "people_per_month" | "site_scans_per_month" | "consent_managers" | "data_connections"
  | "api_keys" | "webhooks" | "custom_roles" | "custom_domains";
export type Plan = { key: string; name: string; monthlyInr: number | null; yearlyInr: number | null; limits: Record<Resource, number | null> };
export type Catalog = { currency: "INR"; gstNote: string; contactEmail: string | null; plans: Plan[] };

/** Rows of the comparison, in reading order: what people buy on first, extras after. */
export const LIMIT_ROWS: { key: Resource; label: string; hint?: string }[] = [
  { key: "websites", label: "Websites" },
  { key: "members", label: "Team members", hint: "Including people invited" },
  { key: "people_per_month", label: "People recording consent", hint: "Different people who make or change a choice, each month" },
  { key: "site_scans_per_month", label: "DPDP website scans a month" },
  { key: "consent_managers", label: "Consent Manager connections" },
  { key: "data_connections", label: "Customer-system connections", hint: "Shopify, HubSpot, Salesforce: find and erase a person’s data" },
  { key: "api_keys", label: "API keys" },
  { key: "webhooks", label: "Webhooks" },
  { key: "custom_roles", label: "Custom roles" },
  { key: "custom_domains", label: "Your own sign-in domain" },
];

export const EVERY_PLAN = [
  "Consent banner with Google Consent Mode v2 and IAB TCF",
  "Cookie scans that find and sort every cookie",
  "Tamper-evident consent records with signed receipts",
  "DPDP privacy notice in English and 8 Indian languages",
  "Privacy-request portal and workflow",
  "Breach log with the 72-hour and 6-hour deadlines",
  "DPDP readiness score with next actions",
  "Two-factor sign-in and a full activity log",
];

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const amount = (n: number | null) => (n === null ? "Unlimited" : n.toLocaleString("en-IN"));
export function LimitValue({ n }: { n: number | null }) {
  if (n === 0) return <span className="text-muted"><span aria-hidden="true">—</span><span className="sr-only">Not included</span></span>;
  return <>{amount(n)}</>;
}

/** Monthly / yearly switch. */
export function BillingToggle({ yearly, onChange }: { yearly: boolean; onChange: (y: boolean) => void }) {
  return (
    <div role="radiogroup" aria-label="Billing period" className="inline-flex rounded-full border border-rule bg-surface p-1 text-sm font-semibold">
      {[false, true].map((y) => (
        <button key={String(y)} type="button" role="radio" aria-checked={yearly === y} onClick={() => onChange(y)}
          className={clsx("rounded-full px-4 py-1.5 transition-colors", yearly === y ? "bg-navy text-white" : "text-muted hover:text-ink")}>
          {y ? "Yearly · 2 months free" : "Monthly"}
        </button>
      ))}
    </div>
  );
}

const BLURB: Record<string, string> = {
  free: "One website and the DPDP basics, free for good.",
  starter: "For a small business with one or two sites.",
  growth: "Full DPDP operations for a growing company.",
  business: "Many sites, every connector, your own roles and domain.",
  enterprise: "Unlimited use, India hosting and onboarding help.",
};
const HEADLINE: Resource[] = ["websites", "members", "people_per_month", "site_scans_per_month", "data_connections", "consent_managers"];
/** How a limit reads on a card, after the number. */
const PHRASE: Partial<Record<Resource, [string, string]>> = {
  websites: ["website", "websites"], members: ["team member", "team members"], people_per_month: ["person recording consent a month", "people recording consent a month"],
  site_scans_per_month: ["DPDP website scan a month", "DPDP website scans a month"], data_connections: ["customer-system connection", "customer-system connections"],
  consent_managers: ["Consent Manager connection", "Consent Manager connections"],
};

/** Plan cards. `action` renders the button for each plan. */
export function PlanCards({ plans, yearly, highlight = "growth", current, action }: {
  plans: Plan[]; yearly: boolean; highlight?: string; current?: string | null; action: (p: Plan) => ReactNode;
}) {
  const cards = plans.filter((p) => p.monthlyInr !== null);
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {cards.map((p) => {
        const hi = p.key === highlight;
        const price = yearly ? p.yearlyInr! : p.monthlyInr!;
        return (
          <div key={p.key} className={clsx("relative flex flex-col gap-4 rounded-2xl border bg-surface p-6", hi ? "border-seal shadow-lift" : "border-rule", current === p.key && "ring-2 ring-notary")}>
            {hi && <p className="absolute -top-3 left-6 rounded-full bg-seal px-3 py-0.5 text-xs font-bold text-navy">Most popular</p>}
            <div>
              <h3 className="text-lg font-bold">{p.name}{current === p.key && <span className="ml-2 align-middle text-xs font-semibold text-notary">Your plan</span>}</h3>
              <p className="mt-1 min-h-10 text-sm text-muted">{BLURB[p.key] ?? ""}</p>
            </div>
            <div>
              <p className="flex items-baseline gap-1"><span className="text-3xl font-bold tabular-nums">{price === 0 ? "₹0" : inr(price)}</span>
                {price > 0 && <span className="text-sm text-muted">/{yearly ? "year" : "month"}</span>}</p>
              <p className="min-h-5 text-xs text-muted">{price === 0 ? "No card needed" : yearly ? `Works out at ${inr(Math.round(p.yearlyInr! / 12))} a month` : `or ${inr(p.yearlyInr!)} a year`}</p>
            </div>
            <ul className="flex flex-1 flex-col gap-1.5 text-sm">
              {HEADLINE.map((r) => {
                const n = p.limits[r];
                const row = LIMIT_ROWS.find((x) => x.key === r)!;
                return (
                  <li key={r} className={clsx("flex items-start gap-2", n === 0 && "text-muted")}>
                    <span aria-hidden="true" className={clsx("mt-0.5", n === 0 ? "text-muted" : "text-notary")}>{n === 0 ? "–" : "✓"}</span>
                    <span>{n === 0 ? <><span className="sr-only">Not included: </span>{row.label}</> : <><b className="tabular-nums">{amount(n)}</b> {PHRASE[r]?.[n === 1 ? 0 : 1] ?? row.label}</>}</span>
                  </li>
                );
              })}
            </ul>
            {action(p)}
          </div>
        );
      })}
    </div>
  );
}

/** Full comparison of every limit. */
export function Comparison({ plans }: { plans: Plan[] }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-rule bg-surface">
      <table className="w-full min-w-[720px] text-left text-sm">
        <caption className="sr-only">What each plan includes</caption>
        <thead>
          <tr className="border-b border-rule">
            <th scope="col" className="p-4 font-semibold">Limits</th>
            {plans.map((p) => <th key={p.key} scope="col" className="p-4 font-semibold">{p.name}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {LIMIT_ROWS.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="p-4 font-normal">{r.label}{r.hint && <span className="block text-xs text-muted">{r.hint}</span>}</th>
              {plans.map((p) => <td key={p.key} className="p-4 tabular-nums"><LimitValue n={p.limits[r.key]} /></td>)}
            </tr>
          ))}
          <tr>
            <th scope="row" className="p-4 font-normal">Price</th>
            {plans.map((p) => <td key={p.key} className="p-4 font-semibold tabular-nums">{p.monthlyInr === null ? "On request" : p.monthlyInr === 0 ? "Free" : `${inr(p.monthlyInr)}/mo`}</td>)}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
