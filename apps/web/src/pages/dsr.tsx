import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { DsrOperations } from "./dsr-operations";

type PrivacyRequest = {
  id: string;
  type: string;
  status: string;
  subjectName: string;
  subjectEmail: string;
  jurisdiction: string | null;
  dueAt: string | null;
  assignedTo: string | null;
  createdAt: string;
  identityVerificationRequired: boolean;
};

type WorkflowItem = {
  requestId: string;
  stage: string;
  dueAt: string;
  slaStatus: string;
  remainingMs: number;
  elapsedPct: number;
  escalationLevel: number;
  policyName: string;
};

type Dashboard = {
  items: WorkflowItem[];
  nextCursor: string | null;
  summary: {
    bySlaStatus: Record<string, number>;
    byStage: Record<string, number>;
    pendingApprovals: number;
  };
};

type Workspace = {
  workflow: {
    requestId: string;
    stage: string;
    version: number;
    dueAt: string;
    slaStatus: string;
    escalationLevel: number;
  };
  sla: {
    status: string;
    remainingMs: number;
    elapsedPct: number;
    policy: {
      id: string;
      name: string;
      responseDays: number;
      dayType: string;
    };
  };
  allowedNextStages: string[];
  readiness: Record<string, unknown>;
  tasks: unknown[];
  discoveries: unknown[];
  approvals: unknown[];
  extensions: unknown[];
  escalations: unknown[];
  fulfillment: unknown;
  evidenceCount: number;
};

const supportedTypes = [
  "ACCESS",
  "DATA_PORTABILITY",
  "RECTIFICATION",
  "ERASURE",
  "RESTRICTION",
  "OBJECTION",
  "GRIEVANCE",
];

function errorMessage(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "The request could not be completed.";
}

function formatDate(value?: string | null) {
  if (!value) return "Not set";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not set" : date.toLocaleDateString();
}

function statusClass(status: string) {
  if (["OVERDUE", "BREACHED", "REJECTED"].includes(status)) {
    return "text-red-700 bg-red-50";
  }
  if (["AT_RISK", "PAUSED", "PENDING_APPROVAL"].includes(status)) {
    return "text-amber-800 bg-amber-50";
  }
  if (["MET", "ON_TRACK", "APPROVED", "RESPONDED", "CLOSED"].includes(status)) {
    return "text-emerald-800 bg-emerald-50";
  }
  return "text-ink bg-paper";
}

export function DsrPage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();

  const canDsrRead = useCan(orgId)("dsr:read");
  const canDsrManage = useCan(orgId)("dsr:manage");

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  const workflowBase = `/organizations/${orgId}/privacy-workflow`;

  const requests = useQuery({
    queryKey: ["dsr-requests", orgId],
    enabled: Boolean(orgId && canDsrRead),
    queryFn: () =>
      api
        .get<{ data: PrivacyRequest[] }>(
          `${workflowBase}/dsr-requests`,
        )
        .then((r) => r.data),
  });

  const dashboard = useQuery({
    queryKey: ["dsr-dashboard", orgId],
    enabled: Boolean(orgId && canDsrRead),
    queryFn: () => api.get<Dashboard>(`${workflowBase}/dsr-workflow/dashboard`),
  });

  const selectedRequest = (requests.data ?? []).find(
    (request) => request.id === selectedId,
  );

  const workspace = useQuery({
    queryKey: ["dsr-workspace", orgId, selectedId],
    enabled: Boolean(selectedId && canDsrRead),
    queryFn: () =>
      api.get<Workspace>(`${workflowBase}/dsrs/${selectedId}/workflow`),
    retry: false,
  });

  const initialize = useMutation({
    mutationFn: (requestId: string) =>
      api.post(`${workflowBase}/dsrs/${requestId}/workflow`, {}),
    onSuccess: async (_result, requestId) => {
      setNotice(`DSR workflow initialized for request ${requestId.slice(0, 8)}.`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["dsr-dashboard", orgId] }),
        qc.invalidateQueries({ queryKey: ["dsr-workspace", orgId, requestId] }),
      ]);
    },
    onError: (error) => setNotice(errorMessage(error)),
  });

  const workflows = useMemo(() => dashboard.data?.items ?? [], [dashboard.data?.items]);
  const workflowByRequest = useMemo(
    () => new Map(workflows.map((item) => [item.requestId, item])),
    [workflows],
  );

  const allRequests = requests.data ?? [];

  const eligibleRequests = allRequests.filter((request) =>
    supportedTypes.includes(request.type),
  );

  const filteredRequests = eligibleRequests.filter((request) => {
    const term = search.trim().toLowerCase();
    const matchesSearch =
      !term ||
      request.subjectName.toLowerCase().includes(term) ||
      request.subjectEmail.toLowerCase().includes(term) ||
      request.id.toLowerCase().includes(term);

    return matchesSearch && (typeFilter === "ALL" || request.type === typeFilter);
  });

  const initializedCount = eligibleRequests.filter((request) =>
    workflowByRequest.has(request.id),
  ).length;

  const uninitializedCount = eligibleRequests.length - initializedCount;
  const overdueCount = workflows.filter((item) =>
    ["OVERDUE", "BREACHED"].includes(item.slaStatus),
  ).length;

  if (!canDsrRead) {
    return (
      <div className="space-y-4">
        <header>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            ConsentOS / Privacy Operations
          </p>
          <h1 className="mt-2 text-2xl font-bold">Data Subject Request Management</h1>
        </header>
        <div role="alert" className="rounded-md border border-rule bg-surface p-4 text-sm">
          This page requires the dsr:read permission. Ask your organization administrator to assign this permission to your role. Ask your organization
          administrator to assign the required permissions to your role.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          ConsentOS / Privacy Operations
        </p>
        <h1 className="mt-2 text-2xl font-bold">DSR Management</h1>
        <p className="mt-2 text-sm text-muted">
          Manage data subject request workflows, fulfillment stages, SLA
          performance and approvals.
        </p>
      </header>

      {notice && (
        <div role="status" className="rounded-md border border-rule bg-surface p-3 text-sm">
          {notice}
        </div>
      )}

      {requests.isError && (
        <div role="alert" className="text-sm text-red-700">
          Could not load privacy requests: {errorMessage(requests.error)}
        </div>
      )}

      {dashboard.isError && (
        <div role="alert" className="text-sm text-red-700">
          Could not load the DSR dashboard: {errorMessage(dashboard.error)}
        </div>
      )}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Eligible requests", eligibleRequests.length],
          ["Initialized workflows", initializedCount],
          ["Not initialized", uninitializedCount],
          ["Overdue / breached", overdueCount],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-rule bg-surface p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </section>

      <section className="space-y-3 border-t border-rule pt-6">
        <div>
          <h2 className="text-lg font-semibold">Workflow SLA overview</h2>
          <p className="text-sm text-muted">
            Live data from initialized DSR workflows.
          </p>
        </div>

        {dashboard.isLoading ? (
          <p className="text-sm text-muted">Loading workflow dashboard…</p>
        ) : workflows.length === 0 ? (
          <p className="rounded-md border border-dashed border-rule p-5 text-sm text-muted">
            No DSR workflows have been initialized for this organization yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-rule bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-rule text-xs text-muted">
                <tr>
                  <th className="px-3 py-2">Request ID</th>
                  <th className="px-3 py-2">Stage</th>
                  <th className="px-3 py-2">SLA</th>
                  <th className="px-3 py-2">Due date</th>
                  <th className="px-3 py-2">Escalation</th>
                </tr>
              </thead>
              <tbody>
                {workflows.map((item) => (
                  <tr key={item.requestId} className="border-b border-rule/60">
                    <td className="px-3 py-3 font-medium">
                      {item.requestId.slice(0, 8)}
                    </td>
                    <td className="px-3 py-3">{item.stage}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded px-2 py-1 text-xs font-semibold ${statusClass(item.slaStatus)}`}>
                        {item.slaStatus}
                      </span>
                    </td>
                    <td className="px-3 py-3">{formatDate(item.dueAt)}</td>
                    <td className="px-3 py-3">{item.escalationLevel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-4 border-t border-rule pt-6">
        <div>
          <h2 className="text-lg font-semibold">DSR request register</h2>
          <p className="text-sm text-muted">
            Existing privacy requests are listed here. Unsupported request
            types are excluded from DSR workflow initialization.
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <input
            aria-label="Search DSR requests"
            placeholder="Search subject, email or request ID"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <select
            aria-label="Filter DSR request type"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
          >
            <option value="ALL">All supported request types</option>
            {supportedTypes.map((type) => (
              <option key={type} value={type}>{type}</option>
            ))}
          </select>
        </div>

        {requests.isLoading || dashboard.isLoading ? (
          <p className="text-sm text-muted">Loading DSR register…</p>
        ) : filteredRequests.length === 0 ? (
          <p className="rounded-md border border-dashed border-rule p-5 text-sm text-muted">
            No matching supported DSR requests found.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-rule bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-rule text-xs text-muted">
                <tr>
                  <th className="px-3 py-3">Data subject</th>
                  <th className="px-3 py-3">Request type</th>
                  <th className="px-3 py-3">Privacy status</th>
                  <th className="px-3 py-3">Workflow</th>
                  <th className="px-3 py-3">Due date</th>
                  <th className="px-3 py-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((request) => {
                  const workflow = workflowByRequest.get(request.id);
                  const isInitializing =
                    initialize.isPending &&
                    initialize.variables === request.id;

                  return (
                    <tr key={request.id} className="border-b border-rule/60">
                      <td className="px-3 py-3">
                        <div className="font-medium">{request.subjectName}</div>
                        <div className="text-xs text-muted">{request.subjectEmail}</div>
                        <div className="text-xs text-muted">{request.id.slice(0, 8)}</div>
                      </td>
                      <td className="px-3 py-3">{request.type}</td>
                      <td className="px-3 py-3">{request.status}</td>
                      <td className="px-3 py-3">
                        {workflow ? (
                          <span className={`rounded px-2 py-1 text-xs font-semibold ${statusClass(workflow.stage)}`}>
                            {workflow.stage}
                          </span>
                        ) : (
                          <span className="text-xs text-muted">Not initialized</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        {formatDate(workflow?.dueAt ?? request.dueAt)}
                      </td>
                      <td className="px-3 py-3">
                        {workflow ? (
                          <button
                            className="font-semibold text-notary underline"
                            onClick={() => {
                              setSelectedId(request.id);
                              setNotice("");
                            }}
                          >
                            Open workflow
                          </button>
                        ) : canDsrManage ? (
                          <button
                            disabled={initialize.isPending}
                            className="rounded-md bg-notary px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                            onClick={() => {
                              setNotice("");
                              initialize.mutate(request.id);
                            }}
                          >
                            {isInitializing ? "Starting…" : "Start workflow"}
                          </button>
                        ) : (
                          <span className="text-xs text-muted">Manager permission required</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <p className="text-xs text-muted">
          Workflow initialization requires a verified identity check and an
          active SLA policy. The backend validates both conditions.
        </p>
      </section>

      {selectedId && (
        <section className="space-y-4 border-t border-rule pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">DSR workflow workspace</h2>
              <p className="text-xs text-muted">
                Request {selectedId}
                {selectedRequest ? ` · ${selectedRequest.subjectName}` : ""}
              </p>
            </div>
            <button
              className="text-sm underline"
              onClick={() => setSelectedId(null)}
            >
              Close workspace
            </button>
          </div>

          {workspace.isLoading && (
            <p className="text-sm text-muted">Loading workflow workspace…</p>
          )}

          {workspace.isError && (
            <div role="alert" className="rounded-md border border-rule p-3 text-sm text-red-700">
              {errorMessage(workspace.error)}
            </div>
          )}

          {workspace.data && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  ["Current stage", workspace.data.workflow.stage],
                  ["SLA status", workspace.data.sla.status],
                  ["Due date", formatDate(workspace.data.workflow.dueAt)],
                  ["Escalation level", workspace.data.workflow.escalationLevel],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-md border border-rule bg-surface p-3">
                    <p className="text-xs text-muted">{label}</p>
                    <p className="mt-1 font-semibold">{value}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-md border border-rule bg-surface p-4 text-sm">
                <h3 className="font-semibold">SLA policy</h3>
                <p className="mt-2">Policy: {workspace.data.sla.policy.name}</p>
                <p>Response period: {workspace.data.sla.policy.responseDays} {workspace.data.sla.policy.dayType.toLowerCase()} days</p>
                <p>Elapsed: {Math.round(workspace.data.sla.elapsedPct)}%</p>
                <p>Evidence records: {workspace.data.evidenceCount}</p>
                <p>Tasks: {workspace.data.tasks.length}</p>
                <p>Discovery records: {workspace.data.discoveries.length}</p>
                <p>Approvals: {workspace.data.approvals.length}</p>
              </div>

              <div className="rounded-md border border-rule bg-surface p-4">
                <h3 className="font-semibold">Allowed next stages</h3>
                {workspace.data.allowedNextStages.length ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {workspace.data.allowedNextStages.map((stage) => (
                      <span key={stage} className="rounded bg-paper px-2 py-1 text-xs">
                        {stage}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-muted">No next stages available.</p>
                )}
              </div>
            </>
          )}
        </section>
      )}
      {selectedId && workspace.data && (
        <DsrOperations
          orgId={orgId}
          requestId={selectedId}
          requestType={selectedRequest?.type}
          allowedNextStages={workspace.data.allowedNextStages}
          refresh={async () => { await workspace.refetch(); await qc.invalidateQueries({ queryKey: ["dsr-dashboard", orgId] }); }}
        />
      )}
    </div>
  );
}
