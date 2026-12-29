import { Link, useParams } from "react-router-dom";
import { Badge, Notice, PageHeader } from "../components/ui";
import { DUTIES, STATUS_LABEL, dutyCounts, type DutyStatus } from "../lib/dpdp-duties";

const TONE: Record<DutyStatus, "good" | "caution" | "neutral"> = { built: "good", partly: "caution", yours: "neutral" };

export function DpdpDutiesPage() {
  const { orgId = "" } = useParams();
  const c = dutyCounts();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="DPDP duty map">Each duty in the Digital Personal Data Protection Act, 2023, the screen that handles it, and the part that stays with your company.</PageHeader>
      <Notice tone="info">This is a guide, not legal advice. A built screen helps you meet a duty, it does not meet it for you. Ask a data-protection lawyer to check your wording and processes against the Act and its rules.</Notice>
      <p className="text-sm text-muted">{c.built} built · {c.partly} partly built · {c.yours} your own step</p>
      <ul className="flex flex-col gap-3">
        {DUTIES.map((d) => (
          <li key={`${d.section}-${d.duty}`} className="rounded-xl border border-rule bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted">{d.section}</p>
              <Badge tone={TONE[d.status]}>{STATUS_LABEL[d.status]}</Badge>
            </div>
            <h2 className="mt-1 text-base font-semibold">{d.duty}</h2>
            <dl className="mt-3 grid gap-3 text-sm md:grid-cols-2">
              <div><dt className="font-semibold">What ANTIMORA does</dt><dd className="text-muted">{d.does}</dd></div>
              <div><dt className="font-semibold">What stays with you</dt><dd className="text-muted">{d.yours}</dd></div>
            </dl>
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {d.where.map((w) => <Link key={w.path + w.label} className="underline" to={`/o/${orgId}${w.path}`}>{w.label}</Link>)}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
