import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { CustomerSystemsPanel } from "./privacy-systems";
import { fmtDate, fmtDateTime } from "../lib/format";

const types = [
  "ACCESS", "RECTIFICATION", "ERASURE", "DATA_PORTABILITY",
  "RESTRICTION", "OBJECTION", "GRIEVANCE", "NOMINATION", "OTHER",
];

const statuses = [
  "SUBMITTED", "IDENTITY_VERIFICATION", "UNDER_REVIEW",
  "IN_PROGRESS", "AWAITING_INFORMATION", "APPROVAL_PENDING",
  "COMPLETED", "REJECTED", "CANCELLED",
];

type RequestRow = {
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

type VerificationAttempt = {
  id: string;
  method: string;
  evidenceReference: string | null;
  submittedBy: string;
  expiresAt: string | null;
  createdAt: string;
  decisionId: string | null;
  decision: "VERIFIED" | "REJECTED" | null;
  reviewerUserId: string | null;
  reviewerNote: string | null;
  decidedAt: string | null;
};

type PrivacyDetail = RequestRow & {
  description: string;
  resolutionNote?: string | null;
  events: {
    id: string;
    type: string;
    data?: unknown;
    createdAt: string;
  }[];
  comments: {
    id: string;
    body: string;
    visibility: string;
    createdAt: string;
  }[];
};

type Member = {
  userId: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
};

const errorMessage = (error: unknown) =>
  error instanceof ApiError ? error.message : "The request could not be completed.";

const terminalStatuses = ["COMPLETED", "REJECTED", "CANCELLED"];

function exportCsv(rows: RequestRow[]) {
  const columns: (keyof RequestRow)[] = [
    "id", "subjectName", "subjectEmail", "type", "status",
    "jurisdiction", "assignedTo", "dueAt", "createdAt",
  ];

  const quote = (value: unknown) =>
    `"${String(value ?? "").replace(/"/g, '""')}"`;

  const csv = [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => quote(row[column])).join(",")),
  ].join("\r\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "antimora-privacy-requests.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

export function PrivacyRequestsPage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();
  const path = `/organizations/${orgId}/privacy/requests`;

  const [type, setType] = useState("ACCESS");
  const [subjectName, setSubjectName] = useState("");
  const [subjectEmail, setSubjectEmail] = useState("");
  const [description, setDescription] = useState("");
  const [jurisdiction, setJurisdiction] = useState("IN");
  const [identityVerificationRequired, setIdentityVerificationRequired] = useState(false);

  const [verificationMethod, setVerificationMethod] = useState("MANUAL_REVIEW");
  const [verificationEvidenceReference, setVerificationEvidenceReference] = useState("");
  const [verificationExpiresAt, setVerificationExpiresAt] = useState("");
  const [verificationDecision, setVerificationDecision] = useState<"VERIFIED" | "REJECTED">("VERIFIED");
  const [verificationReviewerNote, setVerificationReviewerNote] = useState("");

  const [selected, setSelected] = useState<RequestRow | null>(null);
  const [status, setStatus] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");
  const [comment, setComment] = useState("");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [message, setMessage] = useState("");

  const requests = useQuery({
    queryKey: ["privacy-requests", orgId],
    queryFn: () =>
      api.get<{ data: RequestRow[] }>(path).then((response) => response.data),
  });

  const members = useQuery({
    queryKey: ["organization-members", orgId],
    queryFn: () =>
      api.get<{ data: Member[] }>(`/organizations/${orgId}/members`)
        .then((response) => response.data),
  });

  const detail = useQuery({
    enabled: Boolean(selected),
    queryKey: ["privacy-request", orgId, selected?.id],
    queryFn: () => api.get<PrivacyDetail>(`${path}/${selected!.id}`),
  });

  const verifications = useQuery({
    enabled: Boolean(selected),
    queryKey: ["privacy-verifications", orgId, selected?.id],
    queryFn: () =>
      api.get<{ data: VerificationAttempt[] }>(
        `${path}/${selected!.id}/verification`,
      ).then((response) => response.data),
  });

  const createVerification = useMutation({
    mutationFn: () =>
      api.post(`${path}/${selected!.id}/verification`, {
        method: verificationMethod,
        evidenceReference: verificationEvidenceReference.trim() || undefined,
        expiresAt: verificationExpiresAt
          ? new Date(verificationExpiresAt).toISOString()
          : undefined,
      }),
    onSuccess: async () => {
      setVerificationEvidenceReference("");
      setVerificationExpiresAt("");
      setMessage("Identity verification attempt submitted.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["privacy-verifications", orgId, selected!.id] }),
        qc.invalidateQueries({ queryKey: ["privacy-request", orgId, selected!.id] }),
      ]);
    },
    onError: (error) => setMessage(errorMessage(error)),
  });

  const reviewVerification = useMutation({
    mutationFn: (input: { verificationId: string; decision: "VERIFIED" | "REJECTED" }) =>
      api.post(
        `${path}/${selected!.id}/verification/${input.verificationId}/review`,
        {
          decision: input.decision,
          reviewerNote: verificationReviewerNote.trim(),
        },
      ),
    onSuccess: async () => {
      setVerificationReviewerNote("");
      setMessage("Identity verification decision recorded.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["privacy-verifications", orgId, selected!.id] }),
        qc.invalidateQueries({ queryKey: ["privacy-request", orgId, selected!.id] }),
      ]);
    },
    onError: (error) => setMessage(errorMessage(error)),
  });

  const create = useMutation({
    mutationFn: () =>
      api.post(path, {
        type,
        subjectName,
        subjectEmail,
        description,
        jurisdiction,
        identityVerificationRequired,
      }),
    onSuccess: async () => {
      setSubjectName("");
      setSubjectEmail("");
      setDescription("");
      setIdentityVerificationRequired(false);
      setMessage("Privacy request created successfully.");
      await qc.invalidateQueries({ queryKey: ["privacy-requests", orgId] });
    },
    onError: (error) => setMessage(errorMessage(error)),
  });

  const update = useMutation({
    mutationFn: () =>
      api.patch(`${path}/${selected!.id}`, {
        status,
        assignedTo: assignedTo || null,
        dueAt: dueAt ? new Date(`${dueAt}T23:59:00`).toISOString() : null,
        resolutionNote: resolutionNote.trim() || null,
      }),
    onSuccess: async () => {
      setMessage("Privacy request updated.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["privacy-requests", orgId] }),
        qc.invalidateQueries({ queryKey: ["privacy-request", orgId, selected!.id] }),
      ]);
      setSelected(null);
    },
    onError: (error) => setMessage(errorMessage(error)),
  });

  const addComment = useMutation({
    mutationFn: () =>
      api.post(`${path}/${selected!.id}/comments`, {
        body: comment,
        visibility: "INTERNAL",
      }),
    onSuccess: async () => {
      setComment("");
      setMessage("Internal note added.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["privacy-request", orgId, selected!.id] }),
        qc.invalidateQueries({ queryKey: ["privacy-requests", orgId] }),
      ]);
    },
    onError: (error) => setMessage(errorMessage(error)),
  });

  const allRequests = useMemo(() => requests.data ?? [], [requests.data]);

  const filtered = useMemo(() => {
    const term = search.toLowerCase();

    return allRequests.filter((row) => {
      const matchesSearch =
        !term ||
        row.subjectName.toLowerCase().includes(term) ||
        row.subjectEmail.toLowerCase().includes(term);

      return (
        matchesSearch &&
        (typeFilter === "ALL" || row.type === typeFilter) &&
        (statusFilter === "ALL" || row.status === statusFilter)
      );
    });
  }, [allRequests, search, typeFilter, statusFilter]);

  const [now] = useState(() => Date.now());

  const metrics = {
    total: allRequests.length,
    pending: allRequests.filter((row) => !terminalStatuses.includes(row.status)).length,
    overdue: allRequests.filter(
      (row) =>
        row.dueAt &&
        new Date(row.dueAt).getTime() < now &&
        !terminalStatuses.includes(row.status),
    ).length,
    completed: allRequests.filter((row) => row.status === "COMPLETED").length,
  };

  function openRequest(row: RequestRow) {
    setSelected(row);
    setStatus(row.status);
    setAssignedTo(row.assignedTo ?? "");
    setDueAt(row.dueAt ? row.dueAt.slice(0, 10) : "");
    setResolutionNote("");
    setComment("");
    setVerificationEvidenceReference("");
    setVerificationExpiresAt("");
    setVerificationReviewerNote("");
    setMessage("");
  }

  return (
    <div className="space-y-7">
      <header>
        <h1 className="text-2xl font-bold">Privacy requests</h1>
        <p className="mt-2 text-sm text-muted">
          People asking to see, correct or delete their data: who asked, who is handling it and the deadline. For stages, approvals and
          evidence on a request, start its workflow under Request workflow.
        </p>
      </header>

      {message && (
        <p role="status" className="rounded-md bg-paper p-3 text-sm">
          {message}
        </p>
      )}

      {requests.isError && (
        <p role="alert" className="text-sm text-red-700">
          {errorMessage(requests.error)}
        </p>
      )}

      {metrics.total === 0 ? (
        <p className="text-sm text-muted">No privacy requests yet. They arrive from your request portal, or you can add one below when someone asks by email or phone.</p>
      ) : <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Total requests", metrics.total],
          ["Pending", metrics.pending],
          ["Overdue", metrics.overdue],
          ["Completed", metrics.completed],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-rule bg-surface p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </section>}

      <section className="space-y-4 rounded-xl border border-rule bg-surface p-5">
        <h2 className="font-semibold">Create privacy request</h2>

        <form
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            setMessage("");
            create.mutate();
          }}
        >
          <label className="text-sm">
            Request type
            <select
              className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              {types.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>

          <label className="text-sm">
            Jurisdiction
            <input
              className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
              value={jurisdiction}
              maxLength={16}
              onChange={(event) => setJurisdiction(event.target.value)}
            />
          </label>

          <label className="text-sm">
            Person's name
            <input
              required
              maxLength={160}
              className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
              value={subjectName}
              onChange={(event) => setSubjectName(event.target.value)}
            />
          </label>

          <label className="text-sm">
            Email
            <input
              required
              type="email"
              maxLength={254}
              className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
              value={subjectEmail}
              onChange={(event) => setSubjectEmail(event.target.value)}
            />
          </label>

          <label className="text-sm md:col-span-2">
            Request details
            <textarea
              required
              minLength={10}
              maxLength={5000}
              rows={3}
              className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>

          <label className="flex items-start gap-2 text-sm md:col-span-2">
            <input
              type="checkbox"
              checked={identityVerificationRequired}
              onChange={(event) => setIdentityVerificationRequired(event.target.checked)}
              className="mt-1"
            />
            <span>
              Require identity verification before this request can enter review.
              <span className="mt-1 block text-xs text-muted">
                Requests with this option enabled must receive an approved verification decision.
              </span>
            </span>
          </label>

          <div className="md:col-span-2">
            <button
              disabled={create.isPending}
              className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {create.isPending ? "Creating…" : "Create request"}
            </button>
          </div>
        </form>
      </section>

      <section className="space-y-4 rounded-xl border border-rule bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Request list</h2>
          <button
            disabled={!filtered.length}
            onClick={() => exportCsv(filtered)}
            className="rounded-md border border-rule px-3 py-2 text-sm disabled:opacity-50"
          >
            Export CSV
          </button>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <input
            aria-label="Search requests"
            placeholder="Search name or email"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />

          <select
            aria-label="Filter request type"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
          >
            <option value="ALL">All request types</option>
            {types.map((item) => <option key={item}>{item}</option>)}
          </select>

          <select
            aria-label="Filter request status"
            className="rounded-md border border-rule bg-paper p-2 text-sm"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            <option value="ALL">All statuses</option>
            {statuses.map((item) => <option key={item}>{item}</option>)}
          </select>
        </div>

        {requests.isLoading && (
          <p className="text-sm text-muted">Loading requests…</p>
        )}

        {!requests.isLoading && !filtered.length && (
          <p className="text-sm text-muted">No matching privacy requests.</p>
        )}

        {!!filtered.length && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-rule text-xs text-muted">
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Due date</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const overdue =
                    row.dueAt &&
                    new Date(row.dueAt).getTime() < now &&
                    !terminalStatuses.includes(row.status);

                  return (
                    <tr key={row.id} className="border-b border-rule/60">
                      <td className="py-3 pr-3">
                        <div className="font-medium">{row.subjectName}</div>
                        <div className="text-xs text-muted">{row.subjectEmail}</div>
                      </td>
                      <td className="py-3 pr-3">{row.type}</td>
                      <td className="py-3 pr-3">{row.status}</td>
                      <td className="py-3 pr-3">
                        <span className={overdue ? "font-semibold text-red-700" : ""}>
                          {row.dueAt ? fmtDate(row.dueAt) : "Not set"}
                        </span>
                      </td>
                      <td className="py-3">
                        <button
                          className="font-semibold text-notary underline"
                          onClick={() => openRequest(row)}
                        >
                          Manage
                        </button>
                        <Link className="ml-3 text-sm text-muted underline" to={`/o/${orgId}/privacy-record/${row.id}`}>Record</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected && (
        <section className="space-y-5 rounded-xl border border-rule bg-surface p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold">
              Manage request · {selected.id.slice(0, 8)}
            </h2>
            <button
              className="text-sm underline"
              onClick={() => setSelected(null)}
            >
              Close
            </button>
          </div>

          {detail.isLoading && (
            <p className="text-sm text-muted">Loading request details…</p>
          )}

          {detail.isError && (
            <p role="alert" className="text-sm text-red-700">
              {errorMessage(detail.error)}
            </p>
          )}

          {detail.data && (
            <>
              <div className="rounded-md bg-paper p-3 text-sm">
                <p><strong>Subject:</strong> {detail.data.subjectName}</p>
                <p><strong>Email:</strong> {detail.data.subjectEmail}</p>
                <p><strong>Type:</strong> {detail.data.type}</p>
                <p><strong>Jurisdiction:</strong> {detail.data.jurisdiction ?? "Not specified"}</p>
                <p className="mt-3 whitespace-pre-wrap">{detail.data.description}</p>
              </div>

              <CustomerSystemsPanel orgId={orgId} requestId={selected.id} requestType={detail.data.type} email={detail.data.subjectEmail} />

              <div className="grid gap-3 md:grid-cols-2">
                <label className="block text-sm">
                  Status
                  <select
                    className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
                    value={status}
                    onChange={(event) => setStatus(event.target.value)}
                  >
                    {statuses.map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>

                <label className="block text-sm">
                  Assign to active member
                  <select
                    className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
                    value={assignedTo}
                    onChange={(event) => setAssignedTo(event.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {members.data?.filter((member) => member.status === "active").map((member) => (
                      <option key={member.userId} value={member.userId}>
                        {member.displayName} · {member.email}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm">
                  Due date
                  <input
                    type="date"
                    className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
                    value={dueAt}
                    onChange={(event) => setDueAt(event.target.value)}
                  />
                </label>

                <label className="block text-sm md:col-span-2">
                  Resolution note
                  <textarea
                    maxLength={3000}
                    rows={3}
                    className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
                    value={resolutionNote}
                    onChange={(event) => setResolutionNote(event.target.value)}
                    placeholder="Document the outcome or reason for resolution"
                  />
                </label>
              </div>

              {members.isError && (
                <p className="text-xs text-red-700">
                  Member list unavailable. Assignment cannot be changed until it loads.
                </p>
              )}

              <button
                disabled={update.isPending || members.isLoading || members.isError}
                onClick={() => update.mutate()}
                className="rounded-md bg-notary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {update.isPending ? "Saving…" : "Save request changes"}
              </button>

              <section className="space-y-4 border-t border-rule pt-4">
                <div>
                  <h3 className="font-semibold">Identity verification</h3>
                  <p className="mt-1 text-xs text-muted">
                    Requirement: {detail.data.identityVerificationRequired ? "Required" : "Not required"}.
                    Do not upload identity documents or enter sensitive ID numbers here.
                  </p>
                </div>

                <form
                  className="grid gap-3 rounded-md bg-paper p-3 md:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    createVerification.mutate();
                  }}
                >
                  <label className="text-sm">
                    Verification method
                    <select
                      className="mt-1 block w-full rounded-md border border-rule bg-surface p-2"
                      value={verificationMethod}
                      onChange={(event) => setVerificationMethod(event.target.value)}
                    >
                      <option value="EMAIL_CONFIRMATION">Email confirmation</option>
                      <option value="ACCOUNT_AUTHENTICATION">Account authentication</option>
                      <option value="DOCUMENT_REVIEW">Document review</option>
                      <option value="MANUAL_REVIEW">Manual review</option>
                      <option value="OTHER">Other</option>
                    </select>
                  </label>

                  <label className="text-sm">
                    Expiry (optional)
                    <input
                      type="datetime-local"
                      className="mt-1 block w-full rounded-md border border-rule bg-surface p-2"
                      value={verificationExpiresAt}
                      onChange={(event) => setVerificationExpiresAt(event.target.value)}
                    />
                  </label>

                  <label className="text-sm md:col-span-2">
                    Evidence reference (optional)
                    <input
                      maxLength={500}
                      className="mt-1 block w-full rounded-md border border-rule bg-surface p-2"
                      placeholder="Internal ticket or secure evidence reference"
                      value={verificationEvidenceReference}
                      onChange={(event) => setVerificationEvidenceReference(event.target.value)}
                    />
                  </label>

                  <div className="md:col-span-2">
                    <button
                      type="submit"
                      disabled={createVerification.isPending}
                      className="rounded-md border border-rule px-4 py-2 text-sm disabled:opacity-50"
                    >
                      {createVerification.isPending ? "Submitting…" : "Submit verification attempt"}
                    </button>
                  </div>
                </form>

                {verifications.isLoading && (
                  <p className="text-sm text-muted">Loading verification history…</p>
                )}

                {verifications.isError && (
                  <p role="alert" className="text-sm text-red-700">
                    {errorMessage(verifications.error)}
                  </p>
                )}

                {!verifications.isLoading && !verifications.isError &&
                  !verifications.data?.length && (
                    <p className="text-sm text-muted">No verification attempts recorded.</p>
                  )}

                {verifications.data?.map((attempt) => (
                  <div key={attempt.id} className="space-y-3 rounded-md border border-rule p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <strong>{attempt.method.replaceAll("_", " ")}</strong>
                      <span className="font-medium">
                        {attempt.decision ?? "PENDING REVIEW"}
                      </span>
                    </div>
                    <p className="text-xs text-muted">
                      Submitted: {fmtDateTime(attempt.createdAt)}
                    </p>
                    {attempt.evidenceReference && (
                      <p className="break-all text-xs">
                        Evidence reference: {attempt.evidenceReference}
                      </p>
                    )}
                    {attempt.expiresAt && (
                      <p className="text-xs text-muted">
                        Expires: {fmtDateTime(attempt.expiresAt)}
                      </p>
                    )}
                    {attempt.decidedAt && (
                      <div className="text-xs text-muted">
                        <p>Reviewed: {fmtDateTime(attempt.decidedAt)}</p>
                        {attempt.reviewerNote && <p>Reviewer note: {attempt.reviewerNote}</p>}
                      </div>
                    )}

                    {!attempt.decision && (
                      <div className="space-y-2 border-t border-rule pt-3">
                        <label className="block text-sm">
                          Review decision
                          <select
                            className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
                            value={verificationDecision}
                            onChange={(event) =>
                              setVerificationDecision(event.target.value as "VERIFIED" | "REJECTED")
                            }
                          >
                            <option value="VERIFIED">Verified</option>
                            <option value="REJECTED">Rejected</option>
                          </select>
                        </label>
                        <label className="block text-sm">
                          Reviewer note (required)
                          <textarea
                            minLength={3}
                            maxLength={3000}
                            required
                            rows={2}
                            className="mt-1 block w-full rounded-md border border-rule bg-paper p-2"
                            value={verificationReviewerNote}
                            onChange={(event) => setVerificationReviewerNote(event.target.value)}
                          />
                        </label>
                        <button
                          disabled={
                            verificationReviewerNote.trim().length < 3 ||
                            reviewVerification.isPending
                          }
                          onClick={() =>
                            reviewVerification.mutate({
                              verificationId: attempt.id,
                              decision: verificationDecision,
                            })
                          }
                          className="rounded-md border border-rule px-3 py-2 text-sm disabled:opacity-50"
                        >
                          {reviewVerification.isPending ? "Recording…" : "Record review decision"}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </section>

              <div className="space-y-3 border-t border-rule pt-4">
                <h3 className="font-semibold">Internal notes</h3>

                {detail.data.comments?.map((item) => (
                  <div key={item.id} className="rounded-md bg-paper p-3 text-sm">
                    <p>{item.body}</p>
                    <p className="mt-1 text-xs text-muted">
                      {item.visibility} · {fmtDateTime(item.createdAt)}
                    </p>
                  </div>
                ))}

                {!detail.data.comments?.length && (
                  <p className="text-sm text-muted">No comments recorded.</p>
                )}

                <textarea
                  rows={2}
                  maxLength={5000}
                  placeholder="Add an internal note"
                  className="block w-full rounded-md border border-rule bg-paper p-2 text-sm"
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                />

                <button
                  disabled={!comment.trim() || addComment.isPending}
                  onClick={() => addComment.mutate()}
                  className="rounded-md border border-rule px-4 py-2 text-sm disabled:opacity-50"
                >
                  {addComment.isPending ? "Adding…" : "Add internal note"}
                </button>
              </div>

              <div className="space-y-3 border-t border-rule pt-4">
                <h3 className="font-semibold">Activity history</h3>
                {detail.data.events?.map((event) => (
                  <div key={event.id} className="border-l-2 border-rule pl-3 text-sm">
                    <strong>{event.type}</strong>
                    <p className="text-xs text-muted">
                      {fmtDateTime(event.createdAt)}
                    </p>
                  </div>
                ))}
                {!detail.data.events?.length && (
                  <p className="text-sm text-muted">No activity recorded.</p>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
