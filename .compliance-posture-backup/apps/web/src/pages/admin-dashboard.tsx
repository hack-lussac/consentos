import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useCan, useOrg } from "../lib/hooks";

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

  return (
    <div className="flex flex-col gap-8">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Organization workspace</p>
        <h1 className="mt-2 text-2xl font-bold">{org.name} Dashboard</h1>
        <p className="mt-2 text-sm text-muted">
          Your role: <strong>{org.role.replace("custom:", "")}</strong>
          {" · "}Region: {org.dataRegion}
        </p>
      </header>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Workspace overview</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Metric label="Organization" value={org.name} detail="Current workspace" />
          <Metric label="Organization status" value={org.status} detail="Current status" />
          {canReadMembers && (
            <Metric
              label="Organization members"
              value={members.isLoading ? "…" : members.isError ? "Unavailable" : members.data?.length ?? 0}
              detail="Users with organization access"
            />
          )}
        </div>
        {members.isError && (
          <p className="mt-2 text-sm text-amber-700">
            Member information is temporarily unavailable.
          </p>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Workspace modules</h2>
        {links.length ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {links.map((item) => (
              <Link
                key={item.path}
                to={`/o/${orgId}/${item.path}`}
                className="rounded-lg border border-rule bg-surface p-4 transition-colors hover:bg-paper focus:outline-none focus:ring-2 focus:ring-notary"
              >
                <h3 className="font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm text-muted">{item.description}</p>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">
            No workspace modules are available under your current role.
          </p>
        )}
      </section>

      <section className="rounded-lg border border-rule bg-surface p-4">
        <h2 className="font-semibold">Organization settings</h2>
        <p className="mt-1 text-sm text-muted">
          View organization details and manage settings permitted by your role.
        </p>
        <Link
          to={`/o/${orgId}`}
          className="mt-3 inline-block text-sm font-semibold text-notary underline underline-offset-4"
        >
          Open organization settings
        </Link>
      </section>
    </div>
  );
}
