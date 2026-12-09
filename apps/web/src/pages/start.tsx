import { Link, useParams } from "react-router-dom";
import { Badge, PageHeader } from "../components/ui";
import { useSetupProgress, type State } from "../lib/setup-progress";

const BADGE: Record<State, [string, "notary" | "caution" | "danger" | "neutral"]> = {
  done: ["Done", "notary"], check: ["Needs a look", "caution"], todo: ["To do", "danger"], skip: ["Not needed", "neutral"], unknown: ["–", "neutral"],
};

/**
 * "Start here": every ANTIMORA feature in the order you use it, in plain words, with what is already done.
 * Status comes from the same checks as Compliance score and DPDP readiness (see lib/setup-progress).
 */
export function StartHerePage() {
  const { orgId = "" } = useParams();
  const { phases, done, total, next } = useSetupProgress(orgId);
  const all = { length: total };
  let n = 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Start here">
        Every part of ANTIMORA in the order you use it. Steps turn green as you finish them.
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
        integrations and webhooks, the Developer portal, and the Activity log. They are further down the menu.
      </p>
    </div>
  );
}
