import { PERMISSIONS } from "@consentos/shared-types";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { Badge, Button, Empty, Notice, PageHeader, Section, SelectField, Table, TextField } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { REGION_LABEL, useCan, useOrg } from "../lib/hooks";

const msg = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached.");
const useOrgId = () => useParams().orgId!;

interface Role {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
  memberCount: number;
}
interface Member {
  userId: string;
  email: string;
  displayName: string;
  role: string;
  roleName: string;
  status: string;
  joinedAt: string;
}
interface Invitation {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
}

const useRoles = (orgId: string, enabled = true) =>
  useQuery({
    queryKey: ["roles", orgId],
    queryFn: () => api.get<{ data: Role[] }>(`/organizations/${orgId}/roles`).then((r) => r.data),
    enabled,
  });

// ---------------------------------------------------------------------------------------------- overview

export function OrgOverviewPage() {
  const orgId = useOrgId();
  const qc = useQueryClient();
  const { data: org, error } = useOrg(orgId);
  const can = useCan(orgId);
  const [name, setName] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const rename = useMutation({
    mutationFn: () => api.patch(`/organizations/${orgId}`, { name }),
    onSuccess: async () => {
      setSaved("Name saved.");
      setName("");
      await qc.invalidateQueries({ queryKey: ["org", orgId] });
      await qc.invalidateQueries({ queryKey: ["orgs"] });
    },
    onError: (e) => setSaved(msg(e)),
  });
  if (error)
    return (
      <Notice tone="error">
        {error instanceof ApiError && error.status === 404
          ? "This organization doesn’t exist or you’re not a member."
          : msg(error)}
      </Notice>
    );
  if (!org) return <p className="text-muted">Loading…</p>;
  return (
    <>
      <PageHeader title={org.name}>
        Data stored in {REGION_LABEL[org.dataRegion] ?? org.dataRegion}. You’re signed in as{" "}
        <strong>{org.role.replace("custom:", "")}</strong>.
      </PageHeader>
      <div className="flex flex-col gap-10">
        <Section
          title="What you can do here"
          description="Permissions come from your role. An administrator can change your role."
        >
          <ul className="flex flex-wrap gap-1.5" aria-label="Your permissions">
            {org.permissions.map((p) => (
              <li key={p}>
                <Badge>{p}</Badge>
              </li>
            ))}
          </ul>
        </Section>
        {can("organization:update") && (
          <Section title="Rename organization">
            {saved && <Notice tone={rename.isError ? "error" : "success"}>{saved}</Notice>}
            <form
              className="flex max-w-xl flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                rename.mutate();
              }}
            >
              <TextField
                label="New name"
                className="min-w-64 flex-1"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Button type="submit" disabled={name.trim().length < 2 || rename.isPending}>
                Save name
              </Button>
            </form>
          </Section>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------- members

export function MembersPage() {
  const orgId = useOrgId();
  const qc = useQueryClient();
  const { user } = useAuth();
  const can = useCan(orgId);
  const { data: members } = useQuery({
    queryKey: ["members", orgId],
    queryFn: () => api.get<{ data: Member[] }>(`/organizations/${orgId}/members`).then((r) => r.data),
  });
  const { data: roles } = useRoles(orgId, can("role:read"));
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["members", orgId] }),
      qc.invalidateQueries({ queryKey: ["invitations", orgId] }),
    ]);
  const changeRole = useMutation({
    mutationFn: (v: { userId: string; roleKey: string }) =>
      api.patch(`/organizations/${orgId}/members/${v.userId}`, { roleKey: v.roleKey }),
    onSuccess: () => {
      setError(null);
      return refresh();
    },
    onError: (e) => {
      setError(msg(e));
      return refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (userId: string) => api.del(`/organizations/${orgId}/members/${userId}`),
    onSuccess: () => {
      setError(null);
      return refresh();
    },
    onError: (e) => setError(msg(e)),
  });

  return (
    <>
      <PageHeader title="Members">People who can access this organization and what they can do.</PageHeader>
      <div className="flex flex-col gap-10">
        <Section title="People">
          {error && <Notice tone="error">{error}</Notice>}
          <Table caption="Members" head={["Name", "Email", "Role", ""]}>
            {members?.map((m) => (
              <tr key={m.userId}>
                <td className="px-3 py-2 font-semibold">
                  {m.displayName} {m.status !== "active" && <Badge tone="caution">Suspended</Badge>}
                </td>
                <td className="px-3 py-2 text-muted">{m.email}</td>
                <td className="px-3 py-2">
                  {can("member:update") && roles ? (
                    <SelectField
                      label={`Role for ${m.displayName}`}
                      hideLabel
                      value={m.role}
                      onChange={(e) => changeRole.mutate({ userId: m.userId, roleKey: e.target.value })}
                    >
                      {roles.map((r) => (
                        <option key={r.key} value={r.key}>
                          {r.name}
                        </option>
                      ))}
                    </SelectField>
                  ) : (
                    m.roleName
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  {m.userId === user?.id ? (
                    <Button
                      variant="quiet"
                      onClick={() => window.confirm("Leave this organization?") && remove.mutate(m.userId)}
                    >
                      Leave
                    </Button>
                  ) : (
                    can("member:remove") && (
                      <Button
                        variant="quiet"
                        onClick={() => window.confirm(`Remove ${m.displayName}?`) && remove.mutate(m.userId)}
                      >
                        Remove
                      </Button>
                    )
                  )}
                </td>
              </tr>
            ))}
          </Table>
        </Section>
        {can("member:invite") && roles && <InviteSection orgId={orgId} roles={roles} onChange={refresh} />}
      </div>
    </>
  );
}

function InviteSection({ orgId, roles, onChange }: { orgId: string; roles: Role[]; onChange: () => Promise<unknown> }) {
  const [email, setEmail] = useState("");
  const [roleKey, setRoleKey] = useState("viewer");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const { data: invitations } = useQuery({
    queryKey: ["invitations", orgId],
    queryFn: () => api.get<{ data: Invitation[] }>(`/organizations/${orgId}/invitations`).then((r) => r.data),
  });
  const invite = useMutation({
    mutationFn: () => api.post(`/organizations/${orgId}/invitations`, { email, roleKey }),
    onSuccess: async () => {
      setNotice({ tone: "success", text: `Invitation sent to ${email}.` });
      setEmail("");
      await onChange();
    },
    onError: (e) =>
      setNotice({ tone: "error", text: e instanceof ApiError ? (e.field("email") ?? e.message) : msg(e) }),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/organizations/${orgId}/invitations/${id}`),
    onSuccess: onChange,
  });
  return (
    <Section
      title="Invite someone"
      description="They’ll get an email link that works for 7 days, only for that address."
    >
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          invite.mutate();
        }}
      >
        <TextField
          label="Email"
          type="email"
          className="min-w-64 flex-1"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <SelectField label="Role" value={roleKey} onChange={(e) => setRoleKey(e.target.value)}>
          {roles.map((r) => (
            <option key={r.key} value={r.key}>
              {r.name}
            </option>
          ))}
        </SelectField>
        <Button type="submit" disabled={!email || invite.isPending}>
          Send invitation
        </Button>
      </form>
      {invitations && invitations.length > 0 && (
        <Table caption="Pending invitations" head={["Invited", "Role", "Expires", ""]}>
          {invitations.map((i) => (
            <tr key={i.id}>
              <td className="px-3 py-2">{i.email}</td>
              <td className="px-3 py-2">{roles.find((r) => r.key === i.role)?.name ?? i.role}</td>
              <td className="px-3 py-2 text-muted">{new Date(i.expiresAt).toLocaleDateString()}</td>
              <td className="px-3 py-2 text-right">
                <Button variant="quiet" onClick={() => revoke.mutate(i.id)}>
                  Revoke
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------- roles

export function RolesPage() {
  const orgId = useOrgId();
  const qc = useQueryClient();
  const can = useCan(orgId);
  const { data: roles } = useRoles(orgId);
  const { data: org } = useOrg(orgId);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set(["organization:read"]));
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const mine = new Set(org?.permissions ?? []);
  const create = useMutation({
    mutationFn: () =>
      api.post(`/organizations/${orgId}/roles`, {
        key: `custom:${name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")}`,
        name,
        permissions: [...picked],
      }),
    onSuccess: async () => {
      setNotice({ tone: "success", text: `Role “${name}” created.` });
      setName("");
      await qc.invalidateQueries({ queryKey: ["roles", orgId] });
    },
    onError: (e) => setNotice({ tone: "error", text: msg(e) }),
  });
  return (
    <>
      <PageHeader title="Roles">
        A role is a set of permissions. Built-in roles can’t be changed; create your own for anything else.
      </PageHeader>
      <div className="flex flex-col gap-10">
        <Section title="All roles">
          <Table caption="Roles" head={["Role", "Members", "Permissions"]}>
            {roles?.map((r) => (
              <tr key={r.key} className="align-top">
                <td className="px-3 py-2 font-semibold">
                  {r.name} {!r.isSystem && <Badge>Custom</Badge>}
                </td>
                <td className="tabular px-3 py-2">{r.memberCount}</td>
                <td className="px-3 py-2 text-muted">
                  {r.permissions.length} of {PERMISSIONS.length}: {r.permissions.slice(0, 6).join(", ")}
                  {r.permissions.length > 6 ? "…" : ""}
                </td>
              </tr>
            ))}
          </Table>
        </Section>
        {can("role:manage") && (
          <Section title="Create a custom role" description="You can only include permissions you hold yourself.">
            {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate();
              }}
            >
              <TextField
                label="Role name"
                className="max-w-md"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <fieldset className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
                <legend className="mb-2 text-sm font-semibold">Permissions</legend>
                {PERMISSIONS.map((p) => (
                  <label key={p} className={`flex items-center gap-2 text-sm ${mine.has(p) ? "" : "text-muted"}`}>
                    <input
                      type="checkbox"
                      disabled={!mine.has(p)}
                      checked={picked.has(p)}
                      onChange={(e) =>
                        setPicked((s) => {
                          const n = new Set(s);
                          if (e.target.checked) n.add(p);
                          else n.delete(p);
                          return n;
                        })
                      }
                    />
                    {p}
                  </label>
                ))}
              </fieldset>
              <div>
                <Button type="submit" disabled={name.trim().length < 2 || picked.size === 0 || create.isPending}>
                  Create role
                </Button>
              </div>
            </form>
          </Section>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------- audit ledger

interface AuditRow {
  seq: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  actorUserId: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}
type Verdict =
  | { valid: true; checked: number; headSeq: string | null }
  | { valid: false; checked: number; brokenAtSeq: string; reason: string };

const ACTION_LABEL: Record<string, string> = {
  "organization.created": "Created the organization",
  "organization.updated": "Renamed the organization",
  "member.role_changed": "Changed a member’s role",
  "member.updated": "Updated a member",
  "member.removed": "Removed a member",
  "member.left": "Left the organization",
  "invitation.created": "Sent an invitation",
  "invitation.revoked": "Revoked an invitation",
  "invitation.accepted": "Accepted an invitation",
  "role.created": "Created a role",
  "role.updated": "Changed a role",
  "role.deleted": "Deleted a role",
};

const titleCase = (k: unknown) =>
  String(k ?? "")
    .replace("custom:", "")
    .replace(/_/g, " ")
    .replace(/^./, (c) => c.toUpperCase());

/** Plain-language summary of an entry's details; falls back to compact JSON for unknown shapes. */
function describeEntry(r: AuditRow, people: Map<string, string>): string {
  const m = (r.metadata ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- display-only, shape varies per action
  const who = r.resourceType === "member" ? (people.get(r.resourceId ?? "") ?? "a former member") : null;
  switch (r.action) {
    case "organization.created":
      return `${m.name} in region ${String(m.dataRegion).toUpperCase()}`;
    case "organization.updated":
      return `Name: ${m.changes?.name?.from} → ${m.changes?.name?.to}`;
    case "member.role_changed":
      return `${who}: ${titleCase(m.role?.from)} → ${titleCase(m.role?.to)}`;
    case "member.updated":
      return `${who}${m.status ? `: ${m.status.from} → ${m.status.to}` : ""}`;
    case "member.removed":
    case "member.left":
      return `${who} (was ${titleCase(m.role)})`;
    case "invitation.created":
    case "invitation.accepted":
      return `Role: ${titleCase(m.role)}`;
    case "role.created":
      return `${titleCase(r.resourceId)} with ${(m.permissions ?? []).length} permissions`;
    case "role.updated":
      return `${titleCase(r.resourceId)}: +${(m.permissionsAdded ?? []).length} / −${(m.permissionsRemoved ?? []).length} permissions`;
    case "role.deleted":
      return titleCase(r.resourceId);
    default:
      return Object.keys(m).length ? JSON.stringify(m) : r.resourceType;
  }
}

export function AuditPage() {
  const orgId = useOrgId();
  const can = useCan(orgId);
  const pages = useInfiniteQuery({
    queryKey: ["audit", orgId],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api.get<{ data: AuditRow[]; nextCursor: string | null }>(
        `/organizations/${orgId}/audit-logs?limit=25${pageParam ? `&cursor=${pageParam}` : ""}`,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const verify = useMutation({ mutationFn: () => api.get<Verdict>(`/organizations/${orgId}/audit-logs/verify`) });
  const [exportError, setExportError] = useState<string | null>(null);
  const exportCsv = async () => {
    try {
      const csv = await api.getText(`/organizations/${orgId}/audit-logs/export`);
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `audit-log-${orgId}.csv` });
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(msg(e));
    }
  };
  const rows = pages.data?.pages.flatMap((p) => p.data) ?? [];
  const { data: members } = useQuery({
    queryKey: ["members", orgId],
    queryFn: () => api.get<{ data: Member[] }>(`/organizations/${orgId}/members`).then((r) => r.data),
    enabled: can("member:read"),
  });
  const people = new Map((members ?? []).map((m) => [m.userId, m.displayName]));
  const v = verify.data;
  return (
    <>
      <PageHeader title="Audit log">
        Every change in this organization, in order. Each entry is sealed to the one before it, so any later edit or
        deletion breaks the chain.
      </PageHeader>
      <div
        className="mb-8 flex flex-wrap items-center gap-4 rounded-md border border-rule bg-surface px-4 py-3"
        aria-live="polite"
      >
        <div className="flex-1">
          {!v && <p className="text-sm">Check that no entry has been altered or removed since it was written.</p>}
          {v?.valid && (
            <p className="font-semibold text-notary" data-testid="chain-verdict">
              Chain intact: {v.checked} entries verified{v.headSeq ? `, up to entry ${v.headSeq}` : ""}.
            </p>
          )}
          {v && !v.valid && (
            <p className="font-semibold text-danger" data-testid="chain-verdict">
              Chain broken at entry {v.brokenAtSeq} ({v.reason.replace(/_/g, " ")}). Investigate before relying on this
              log.
            </p>
          )}
          {verify.isError && <p className="text-sm text-danger">{msg(verify.error)}</p>}
        </div>
        <Button variant="secondary" onClick={() => verify.mutate()} disabled={verify.isPending}>
          Verify chain
        </Button>
        {can("audit_log:export") && (
          <Button variant="secondary" onClick={exportCsv}>
            Export CSV
          </Button>
        )}
      </div>
      {exportError && <Notice tone="error">{exportError}</Notice>}
      {pages.isError && <Notice tone="error">{msg(pages.error)}</Notice>}
      {rows.length === 0 && pages.isSuccess ? (
        <Empty title="No entries yet" />
      ) : (
        // One continuous rail; each sequence number sits on it like a stamp.
        <ol aria-label="Audit entries" className="relative ml-6 border-l-2 border-rule">
          {rows.map((r) => (
            <li key={r.seq} className="relative grid gap-1 py-3 pl-8 sm:grid-cols-[1fr_auto] sm:gap-6">
              <span
                aria-label={`Entry ${r.seq}`}
                className="tabular absolute -left-[1.1rem] top-3 flex h-8 min-w-8 items-center justify-center rounded-full border-2 border-notary bg-surface px-1 text-xs font-bold text-notary"
              >
                {r.seq}
              </span>
              <div>
                <p className="font-semibold">{ACTION_LABEL[r.action] ?? r.action}</p>
                <p className="text-sm text-muted">{describeEntry(r, people)}</p>
              </div>
              <p className="text-sm text-muted sm:text-right">
                {people.get(r.actorUserId ?? "") ?? "Unknown person"}
                <br />
                <time dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString()}</time>
              </p>
            </li>
          ))}
        </ol>
      )}
      {pages.hasNextPage && (
        <Button
          variant="secondary"
          className="mt-4"
          onClick={() => void pages.fetchNextPage()}
          disabled={pages.isFetchingNextPage}
        >
          Show older entries
        </Button>
      )}
    </>
  );
}
