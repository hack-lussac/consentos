import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { REGION_LABEL, useCan, useOrg } from "../lib/hooks";
import { BreachCard } from "./breaches";
import { scoreTone, usePosture } from "./compliance-posture";

type Member = {
  userId: string;
  displayName: string;
  email: string;
  roleName: string;
  status: string;
};

function Metric({ label, value, detail }: {
  label: string;
  value: string | number;
  detail: string;
}) {
  return (
    <section className="rounded-lg border border-rule bg-surface p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </section>
  );
}

export function AdminDashboardPage() {
  const orgId = useParams().orgId ?? "";
  const { data: org, error, isLoading } = useOrg(orgId);
  const can = useCan(orgId);
  const canReadMembers = can("member:read");
  const canReadCompliance = can("compliance:read");
  const posture = usePosture(canReadCompliance ? orgId : "");

  const members = useQuery({
    queryKey: ["members", orgId, "dashboard"],
    queryFn: () =>
      api.get<{ data: Member[] }>(`/organizations/${orgId}/members`)
        .then((response) => response.data),
    enabled: Boolean(orgId) && canReadMembers,
  });

  if (isLoading) return <p className="text-muted">Loading organization dashboard…</p>;
  if (error) return <p role="alert" className="text-sm text-red-600">Unable to load this organization.</p>;
  if (!org) return <p className="text-muted">Organization not found or access denied.</p>;

  const links = [
    { title: "Consent Center", description: "Manage consent records and preferences.", path: "consent", permission: "consent:read" },
    { title: "Members", description: "Manage organization membership.", path: "members", permission: "member:read" },
    { title: "Roles", description: "Review organization roles and permissions.", path: "roles", permission: "role:read" },
    { title: "Audit Log", description: "Review administrative activity.", path: "audit", permission: "audit_log:read" },
  ].filter((item) => can(item.permission));

  const role = org.role.replace("custom:", "").replace(/_/g, " ");
  const counts = posture.data?.counts;
  const total = counts ? counts.PASS + counts.WARN + counts.FAIL : 0;
  const attention = posture.data?.checks.filter((c) => c.status === "FAIL" || c.status === "WARN").slice(0, 4) ?? [];
  const actions = [
    { title: "Add a website", description: "Get the one-line snippet for a new site.", path: "websites", permission: "website:read" },
    { title: "Review privacy requests", description: "Answer access, correction and erasure requests before their deadline.", path: "privacy", permission: "privacy_ops:read" },
    { title: "Check cookies", description: "See what the last scan found and anything set before consent.", path: "cookies", permission: "website:read" },
  ].filter((a) => can(a.permission));

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-1 border-b border-rule pb-6">
        <h1 className="text-display">Dashboard</h1>
        <p className="text-sm text-muted">
          {org.name}. You're signed in as <span className="font-semibold capitalize text-ink">{role}</span>; data is kept in{" "}
          {REGION_LABEL[org.dataRegion] ?? org.dataRegion}.
        </p>
      </header>

      {canReadCompliance && (
        <section className="grid gap-6 rounded-xl border border-rule bg-surface p-5 md:grid-cols-[13rem_1fr] md:p-6">
          <div className="flex flex-col justify-between gap-4 md:border-r md:border-rule md:pr-6">
            <div>
              <h2 className="text-base font-semibold">Compliance posture</h2>
              <p className="mt-0.5 text-xs text-muted">Checked automatically from cookies, consent, requests and records.</p>
            </div>
            {posture.data ? (
              <div>
                <p className={`text-5xl font-bold tabular-nums tracking-tight ${scoreTone(posture.data.score)}`}>
                  {posture.data.score ?? "-"}
                  <span className="ml-1 text-base font-medium text-muted">/ 100</span>
                </p>
                {counts && total > 0 && (
                  <>
                    <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-rule" role="img" aria-label={`${counts.PASS} passing, ${counts.WARN} warnings, ${counts.FAIL} failing`}>
                      <span className="bg-notary" style={{ width: `${(counts.PASS / total) * 100}%` }} />
                      <span className="bg-caution" style={{ width: `${(counts.WARN / total) * 100}%` }} />
                      <span className="bg-danger" style={{ width: `${(counts.FAIL / total) * 100}%` }} />
                    </div>
                    <p className="mt-2 text-xs text-muted tabular-nums">
                      {counts.PASS} passing, {counts.WARN} to review, {counts.FAIL} failing
                    </p>
                  </>
                )}
              </div>
            ) : posture.isLoading ? (
              <p className="text-sm text-muted">Checking…</p>
            ) : (
              <p className="text-sm text-caution">Posture is temporarily unavailable.</p>
            )}
          </div>
          <div className="flex flex-col">
            <h3 className="text-sm font-semibold">Needs attention</h3>
            {attention.length ? (
              <ul className="mt-2 divide-y divide-rule">
                {attention.map((c) => (
                  <li key={c.code} className="flex gap-3 py-2.5 text-sm">
                    <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${c.status === "FAIL" ? "bg-danger" : "bg-caution"}`} />
                    <span>
                      <span className="font-semibold">{c.title}.</span> <span className="text-muted">{c.summary}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              posture.data && <p className="mt-2 text-sm text-notary">All automated checks pass.</p>
            )}
            <Link to={`/o/${orgId}/compliance/posture`} className="mt-auto pt-3 text-sm font-semibold text-notary underline">
              Open compliance posture
            </Link>
          </div>
        </section>
      )}

      {canReadCompliance && <BreachCard orgId={orgId} />}

      {actions.length > 0 && (
        <section>
          <h2 className="mb-3 text-base font-semibold">Things to do today</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {actions.map((a) => (
              <Link
                key={a.path}
                to={`/o/${orgId}/${a.path}`}
                className="group rounded-xl border border-rule bg-surface p-4 hover:border-notary/50"
              >
                <h3 className="font-semibold group-hover:text-notary">{a.title}</h3>
                <p className="mt-1 text-sm text-muted">{a.description}</p>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-base font-semibold">Workspace</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Metric label="Organization" value={org.name} detail={`${REGION_LABEL[org.dataRegion] ?? org.dataRegion} data region`} />
          <Metric label="Status" value={org.status.charAt(0).toUpperCase() + org.status.slice(1)} detail="Organization account" />
          {canReadMembers && (
            <Metric
              label="Members"
              value={members.isLoading ? "…" : members.isError ? "Unavailable" : members.data?.length ?? 0}
              detail="People with access"
            />
          )}
        </div>
        {members.isError && <p className="mt-2 text-sm text-caution">Member information is temporarily unavailable.</p>}
      </section>

      <section>
        <h2 className="mb-3 text-base font-semibold">Administration</h2>
        {links.length ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {[...links, { title: "Organization settings", description: "View organization details and change what your role allows.", path: "", permission: "" }].map((item) => (
              <Link
                key={item.path || "settings"}
                to={item.path ? `/o/${orgId}/${item.path}` : `/o/${orgId}`}
                className="group rounded-xl border border-rule bg-surface p-4 hover:border-notary/50"
              >
                <h3 className="font-semibold group-hover:text-notary">{item.title}</h3>
                <p className="mt-1 text-sm text-muted">{item.description}</p>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">No administration areas are available to your role.</p>
        )}
      </section>
    </div>
  );
}
