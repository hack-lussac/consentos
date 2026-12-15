import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { LegalLinks } from "./legal";
import { BillingToggle, Comparison, EVERY_PLAN, PlanCards, type Catalog } from "../components/pricing";

/** Shown when the API doesn't serve /public/v1/plans (plans not installed yet, or the API is waking up). Keep in step with migration 202612180001. */
const BUILT_IN: Catalog = {
  currency: "INR", gstNote: "Prices exclude 18% GST.", contactEmail: null,
  plans: [
    { key: "free", name: "Free", monthlyInr: 0, yearlyInr: 0, limits: { websites: 1, members: 2, people_per_month: 3000, site_scans_per_month: 3, data_connections: 0, consent_managers: 0, custom_roles: 0, api_keys: 0, webhooks: 0, custom_domains: 0 } },
    { key: "starter", name: "Starter", monthlyInr: 1499, yearlyInr: 14990, limits: { websites: 2, members: 3, people_per_month: 25000, site_scans_per_month: 20, data_connections: 0, consent_managers: 0, custom_roles: 0, api_keys: 1, webhooks: 1, custom_domains: 0 } },
    { key: "growth", name: "Growth", monthlyInr: 6999, yearlyInr: 69990, limits: { websites: 5, members: 10, people_per_month: 200000, site_scans_per_month: 100, data_connections: 1, consent_managers: 2, custom_roles: 0, api_keys: 3, webhooks: 3, custom_domains: 0 } },
    { key: "business", name: "Business", monthlyInr: 19999, yearlyInr: 199990, limits: { websites: 25, members: 50, people_per_month: 1000000, site_scans_per_month: 500, data_connections: null, consent_managers: null, custom_roles: null, api_keys: null, webhooks: null, custom_domains: 3 } },
    { key: "enterprise", name: "Enterprise", monthlyInr: null, yearlyInr: null, limits: { websites: null, members: null, people_per_month: null, site_scans_per_month: null, data_connections: null, consent_managers: null, custom_roles: null, api_keys: null, webhooks: null, custom_domains: null } },
  ],
};

const FAQ: [string, string][] = [
  ["How does the free trial work?", "Every new organization gets 14 days of Growth, with no card. When the trial ends it moves to Free: nothing is deleted, and you upgrade only if you need more than Free allows."],
  ["What counts as a person recording consent?", "Each different person who makes or changes a consent choice in a calendar month, on any of your websites or through your systems. Choices are always recorded, even past your allowance; we’ll get in touch about a bigger plan."],
  ["Do prices include GST?", "No. 18% GST is added to the prices shown."],
  ["Can I change plans later?", "Yes, up or down at any time. Your data stays as it is; only the limits change."],
  ["Will ANTIMORA make us DPDP compliant?", "It gives you the tools and records the Act and Rules ask for, and shows what’s still missing. Compliance also needs your own decisions and contracts, so it isn’t legal advice."],
  ["Where is the data hosted?", "In Singapore today. Hosting in India is on the way; ask us if you need it now."],
];

export function PricingPage() {
  const [data, setData] = useState<Catalog | null>(null);
  const [yearly, setYearly] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/public/v1/plans", { credentials: "omit" })
      .then((r) => (r.ok ? r.json() as Promise<Catalog> : Promise.reject(new Error(String(r.status)))))
      .then((d) => live && setData(d), () => live && setData(BUILT_IN));
    document.title = "Pricing · ANTIMORA";
    return () => { live = false; };
  }, []);
  const contact = data?.contactEmail ? `mailto:${data.contactEmail}?subject=${encodeURIComponent("ANTIMORA Enterprise")}` : null;
  const enterprise = data?.plans.find((p) => p.key === "enterprise");

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="bg-navy text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link to="/pricing" className="text-xl font-bold tracking-wide">ANTI<span className="text-seal">MORA</span></Link>
          <nav aria-label="Account" className="flex items-center gap-4 text-sm font-semibold">
            <Link to="/login" className="hover:underline">Sign in</Link>
            <Link to="/register" className="rounded-lg bg-seal px-4 py-2 text-navy hover:brightness-105">Start free trial</Link>
          </nav>
        </div>
        <div className="mx-auto max-w-6xl px-6 pb-14 pt-8">
          <h1 className="max-w-3xl text-4xl font-bold leading-tight md:text-5xl">Pricing that grows with your DPDP programme</h1>
          <p className="mt-4 max-w-2xl text-lg text-white/80">Every plan has the full DPDP toolkit. You pay for how many websites, people and connections you need. Start with a 14-day Growth trial, no card.</p>
        </div>
      </header>

      <main className="mx-auto -mt-6 flex max-w-6xl flex-col gap-14 px-6 pb-20">
        <div className="flex justify-center"><BillingToggle yearly={yearly} onChange={setYearly} /></div>
        {!data && <p className="text-center text-sm text-muted">Loading prices…</p>}
        {data && (
          <>
            <section aria-labelledby="plans-h" className="flex flex-col gap-4">
              <h2 id="plans-h" className="sr-only">Plans</h2>
              <PlanCards plans={data.plans} yearly={yearly} action={(p) => (
                <Link to="/register" className={p.key === "growth" ? "rounded-lg bg-navy px-4 py-2.5 text-center text-sm font-semibold text-white hover:brightness-110" : "rounded-lg border border-rule px-4 py-2.5 text-center text-sm font-semibold hover:bg-paper"}>
                  {p.monthlyInr === 0 ? "Start free" : "Start 14-day trial"}
                </Link>
              )} />
              <p className="text-center text-xs text-muted">{data.gstNote} Sign in and open Plan to pay online and get a GST invoice.</p>
              {enterprise && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-rule bg-surface p-6">
                  <div>
                    <h3 className="text-lg font-bold">Enterprise</h3>
                    <p className="text-sm text-muted">Unlimited websites, people and connections, India hosting, an uptime commitment and help to get set up. From ₹6 lakh a year.</p>
                  </div>
                  {contact ? <a href={contact} className="rounded-lg border border-rule px-4 py-2.5 text-sm font-semibold hover:bg-paper">Talk to us</a>
                    : <Link to="/register" className="rounded-lg border border-rule px-4 py-2.5 text-sm font-semibold hover:bg-paper">Start with a trial</Link>}
                </div>
              )}
            </section>

            <section aria-labelledby="every-h" className="flex flex-col gap-4">
              <h2 id="every-h" className="text-2xl font-bold">Included in every plan</h2>
              <ul className="grid gap-3 sm:grid-cols-2">
                {EVERY_PLAN.map((f) => <li key={f} className="flex gap-2 rounded-xl border border-rule bg-surface p-4 text-sm"><span aria-hidden="true" className="text-notary">✓</span>{f}</li>)}
              </ul>
            </section>

            <section aria-labelledby="compare-h" className="flex flex-col gap-4">
              <h2 id="compare-h" className="text-2xl font-bold">Compare the limits</h2>
              <Comparison plans={data.plans} />
            </section>
          </>
        )}

        <section aria-labelledby="faq-h" className="flex flex-col gap-4">
          <h2 id="faq-h" className="text-2xl font-bold">Questions</h2>
          <div className="divide-y divide-rule rounded-2xl border border-rule bg-surface">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group p-5">
                <summary className="cursor-pointer list-none font-semibold">{q}<span aria-hidden="true" className="float-right text-muted group-open:rotate-45">+</span></summary>
                <p className="mt-2 text-sm text-muted">{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <footer className="flex flex-col items-center gap-2 border-t border-rule py-8 text-center text-xs text-muted"><LegalLinks />ANTIMORA · Privacy and consent for India’s DPDP Act</footer>
    </div>
  );
}
