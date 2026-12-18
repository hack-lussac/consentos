import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import clsx from "clsx";
import { Notice, PageHeader, Section } from "../components/ui";
import { BillingToggle, Comparison, LIMIT_ROWS, PlanCards, amount, type Catalog, type Plan, type Resource } from "../components/pricing";
import { api, ApiError } from "../lib/api";
import { useCan, useOrg } from "../lib/hooks";
import { fmtDate } from "../lib/format";
import { Checkout, type Billing } from "../components/Checkout";
import { Loading } from "../components/Loading";

type OrgPlan = {
  plan: Plan | null;
  subscription: { planKey: string; status: string; endsAt: string | null; trial: boolean; expired: boolean } | null;
  usage: Record<Resource, number>;
  over: Resource[];
  contactEmail: string | null;
};

const daysLeft = (iso: string, now: number) => Math.max(0, Math.ceil((Date.parse(iso) - now) / 86_400_000));

export function PlanPage() {
  const { orgId = "" } = useParams();
  const org = useOrg(orgId).data;
  const [yearly, setYearly] = useState(false);
  const [buying, setBuying] = useState<Plan | null>(null);
  const canPay = useCan(orgId)("organization:update");
  const billing = useQuery({ queryKey: ["billing", orgId], queryFn: () => api.get<Billing>(`/organizations/${orgId}/billing`), retry: false });
  const invoices = useQuery({ queryKey: ["invoices", orgId], queryFn: () => api.get<{ data: { id: string; number: string; planName: string; period: string; periodEnd: string; totalPaise: number; issuedAt: string }[] }>(`/organizations/${orgId}/billing/invoices`) });
  const online = billing.data?.enabled === true;
  const mine = useQuery({ queryKey: ["plan", orgId], queryFn: () => api.get<OrgPlan>(`/organizations/${orgId}/plan`) });
  const catalog = useQuery({
    queryKey: ["plans-catalog"], staleTime: 300_000,
    queryFn: () => fetch("/public/v1/plans", { credentials: "omit" }).then((r) => (r.ok ? (r.json() as Promise<Catalog>) : Promise.reject(new Error("prices")))),
  });
  const m = mine.data;
  const now = mine.dataUpdatedAt;
  const contact = m?.contactEmail ?? catalog.data?.contactEmail ?? null;
  const ask = (p: Plan) => contact
    ? `mailto:${contact}?subject=${encodeURIComponent(`Upgrade ${org?.name ?? "our organization"} to ${p.name}`)}&body=${encodeURIComponent(`Organization: ${org?.name ?? ""} (${org?.slug ?? orgId})\nPlan: ${p.name}, ${yearly ? "yearly" : "monthly"}\n`)}`
    : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Plan">Your plan, what you use of it, and the other plans. Limits apply to adding things: nothing you already have stops working.</PageHeader>
      {mine.isLoading && <Loading />}
      {mine.isError && <Notice tone="error">{mine.error instanceof ApiError ? mine.error.message : "The plan couldn’t be loaded."}</Notice>}

      {m?.plan && (
        <Section title={`${m.plan.name} plan`} description={m.plan.monthlyInr === null ? "Priced for your organization." : m.plan.monthlyInr === 0 ? "Free, with no time limit." : `₹${m.plan.monthlyInr.toLocaleString("en-IN")} a month or ₹${m.plan.yearlyInr!.toLocaleString("en-IN")} a year, plus GST.`}>
          {m.subscription?.trial && m.subscription.endsAt && (
            <Notice tone={daysLeft(m.subscription.endsAt, now) <= 3 ? "warning" : "info"}>
              Growth trial: {daysLeft(m.subscription.endsAt, now)} day{daysLeft(m.subscription.endsAt, now) === 1 ? "" : "s"} left. After {fmtDate(m.subscription.endsAt)} you move to Free unless you choose a plan.
            </Notice>
          )}
          {m.subscription?.expired && <Notice tone="warning">Your {m.subscription.trial ? "trial" : "paid period"} has ended, so the Free limits apply. Choose a plan below to add more.</Notice>}
          {m.over.length > 0 && <Notice tone="warning">You’re above your plan on {m.over.map((r) => LIMIT_ROWS.find((x) => x.key === r)?.label.toLowerCase()).join(", ")}. Everything keeps working, but you can’t add more until you upgrade.</Notice>}
          {!m.subscription?.trial && m.subscription?.endsAt && !m.subscription.expired && <p className="text-sm text-muted">Paid until {fmtDate(m.subscription.endsAt)}.</p>}
          <ul className="grid gap-x-8 gap-y-4 md:grid-cols-2">
            {LIMIT_ROWS.map((r) => {
              const lim = m.plan!.limits[r.key];
              const used = m.usage[r.key] ?? 0;
              const pct = lim === null ? 0 : lim === 0 ? (used ? 100 : 0) : Math.min(100, Math.round((used / lim) * 100));
              const state = lim !== null && used > lim ? "over" : lim !== null && lim > 0 && used >= lim ? "full" : lim !== null && lim > 0 && pct >= 80 ? "near" : "ok";
              return (
                <li key={r.key}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span>{r.label}</span>
                    <span className="tabular-nums">
                      <b>{used.toLocaleString("en-IN")}</b>
                      <span className="text-muted"> / {lim === 0 ? "not included" : amount(lim)}</span>
                      {state !== "ok" && <span className="sr-only"> ({state === "over" ? "over the limit" : state === "full" ? "limit reached" : "nearly at the limit"})</span>}
                    </span>
                  </div>
                  {lim !== null && lim > 0 && (
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-rule/60" aria-hidden="true">
                      <div className={clsx("h-full rounded-full", state === "over" ? "bg-danger" : state === "full" || state === "near" ? "bg-caution" : "bg-notary")} style={{ width: `${Math.max(pct, used ? 3 : 0)}%` }} />
                    </div>
                  )}
                  {state === "over" && <p className="mt-1 text-xs text-danger">Over the limit</p>}
                  {state === "full" && <p className="mt-1 text-xs text-muted">All used: upgrade to add more</p>}
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {(invoices.data?.data.length ?? 0) > 0 && (
        <Section title="Invoices" description="Your GST invoices. Open one to print it or save it as a PDF.">
          <ul className="divide-y divide-rule text-sm">
            {invoices.data!.data.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span><Link to={`/o/${orgId}/invoices/${i.id}`} className="font-semibold underline">{i.number}</Link> <span className="text-muted">· {i.planName}, {i.period}, until {fmtDate(i.periodEnd)}</span></span>
                <span className="tabular-nums">₹{(i.totalPaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Change plan" description={online ? "Pay online and your plan switches on straight away, with a GST invoice. Prices exclude 18% GST." : contact ? "Choose a plan and we’ll switch you over and send a GST invoice." : "To change plan, contact the ANTIMORA team."}
        actions={<BillingToggle yearly={yearly} onChange={setYearly} />}>
        {catalog.isError && <Notice tone="error">Prices couldn’t be loaded.</Notice>}
        {catalog.data && (
          <div className="flex flex-col gap-6 pt-3">
            <PlanCards plans={catalog.data.plans} yearly={yearly} current={m?.plan?.key === "professional" ? "growth" : m?.plan?.key} action={(p) => {
              if (p.key === m?.plan?.key) return <p className="py-2.5 text-center text-sm font-semibold text-notary">This is your plan</p>;
              if (online && canPay && p.monthlyInr !== null && p.monthlyInr > 0) return <button type="button" onClick={() => setBuying(p)} className="rounded-lg bg-notary px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-notary/90">Pay for {p.name}</button>;
              const href = ask(p);
              return href ? <a href={href} className="rounded-lg border border-rule px-4 py-2.5 text-center text-sm font-semibold hover:bg-paper">Choose {p.name}</a>
                : <span className="text-sm text-muted">Contact us to switch</span>;
            }} />
            {catalog.data.plans.some((p) => p.key === "enterprise") && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-rule bg-surface p-6">
                <div>
                  <h3 className="text-lg font-bold">Enterprise{m?.plan?.key === "enterprise" && <span className="ml-2 align-middle text-xs font-semibold text-notary">Your plan</span>}</h3>
                  <p className="text-sm text-muted">Unlimited websites, people and connections, India hosting, an uptime commitment and help to get set up. Priced for you.</p>
                </div>
                {m?.plan?.key === "enterprise" ? <p className="text-sm font-semibold text-notary">This is your plan</p>
                  : contact ? <a href={`mailto:${contact}?subject=${encodeURIComponent("ANTIMORA Enterprise")}`} className="rounded-lg border border-rule px-4 py-2.5 text-sm font-semibold hover:bg-paper">Talk to us</a>
                  : <span className="text-sm text-muted">Contact the ANTIMORA team</span>}
              </div>
            )}
            <Comparison plans={catalog.data.plans} />
            <p className="text-xs text-muted">{catalog.data.gstNote} <Link to="/pricing" className="underline">Public pricing page</Link></p>
          </div>
        )}
      </Section>
      {buying && <Checkout orgId={orgId} plan={buying} period={yearly ? "yearly" : "monthly"} orgName={org?.name ?? ""} mode={billing.data?.mode ?? null} onClose={() => setBuying(null)} />}
    </div>
  );
}
