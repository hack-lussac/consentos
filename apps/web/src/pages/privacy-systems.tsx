import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Notice } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { useConnections } from "./data-connections";
import { fmtDateTime } from "../lib/format";

type Found = { kind: string; id: string; label: string; fields: Record<string, string | number | null> };
type FindResult = { connectionId: string; providerName: string; name: string; status: "found" | "not_found" | "error"; records: Found[]; error: string | null };
type EraseResult = { connectionId: string; providerName: string; name: string; status: "done" | "queued" | "not_found" | "error"; erased: { kind: string; id: string }[]; note: string | null; error: string | null };
type Run = { id: string; action: "find" | "erase"; status: string; provider: string; connectionName: string; summary: { count?: number; erased?: unknown[] }; error: string | null; createdAt: string; actorName: string | null };
/** Every field any record has, in first-seen order (a Lead has Company, a Contact doesn't). */
const columns = (records: Found[]) => [...new Set(records.flatMap((r) => Object.keys(r.fields)))];
const msg = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached. Try again.");
const STATUS: Record<string, { label: string; tone: "notary" | "caution" | "danger" | "neutral" }> = {
  found: { label: "Data found", tone: "caution" }, not_found: { label: "Nothing found", tone: "notary" }, error: { label: "Failed", tone: "danger" },
  done: { label: "Deleted", tone: "notary" }, queued: { label: "Deletion requested", tone: "notary" },
};

/** On a privacy request: look the person up in the organization's connected systems, and delete them for an erasure. */
export function CustomerSystemsPanel({ orgId, requestId, requestType, email }: { orgId: string; requestId: string; requestType: string; email: string }) {
  const can = useCan(orgId);
  const conns = useConnections(orgId, can("privacy_ops:read"));
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/privacy/requests/${requestId}/data-connections`;
  const runs = useQuery({ queryKey: ["dc-runs", orgId, requestId], queryFn: () => api.get<{ data: Run[] }>(`${base}/runs`).then((r) => r.data), enabled: can("privacy_ops:read") });
  const [found, setFound] = useState<FindResult[] | null>(null);
  const [erased, setErased] = useState<EraseResult[] | null>(null);
  const [pick, setPick] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const after = () => qc.invalidateQueries({ queryKey: ["dc-runs", orgId, requestId] });

  const find = useMutation({
    mutationFn: () => api.post<{ results: FindResult[] }>(`${base}/find`),
    onSuccess: (r) => { setErr(null); setErased(null); setFound(r.results); setPick(r.results.filter((x) => x.status === "found").map((x) => x.connectionId)); void after(); },
    onError: (e) => setErr(msg(e)),
  });
  const erase = useMutation({
    mutationFn: () => api.post<{ results: EraseResult[] }>(`${base}/erase`, { connectionIds: pick, confirm: true }),
    onSuccess: (r) => { setErr(null); setErased(r.results); void after(); },
    onError: (e) => setErr(msg(e)),
  });

  const pack = useMutation({
    mutationFn: () => api.post<unknown>(`/organizations/${orgId}/privacy/requests/${requestId}/access-package`),
    onSuccess: (r) => {
      setErr(null);
      const url = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = `access-package-${requestId.slice(0, 8)}.json`; a.click();
      URL.revokeObjectURL(url);
      void after();
    },
    onError: (e) => setErr(msg(e)),
  });

  if (!can("privacy_ops:read")) return null;
  const list = conns.data ?? [];
  const isErasure = requestType === "ERASURE";
  const canErase = isErasure && can("privacy_ops:manage") && can("dsr:erasure_confirm");

  return (
    <section className="space-y-3 rounded-md border border-rule p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">Customer systems</h3>
          <p className="text-sm text-muted">Look up {email} in {list.length ? list.map((c) => `${c.providerName} (${c.name})`).join(", ") : "your connected systems"}.</p>
        </div>
        {can("privacy_ops:manage") && (requestType === "ACCESS" || requestType === "DATA_PORTABILITY") && (
          <Button variant="secondary" disabled={pack.isPending} onClick={() => pack.mutate()}>{pack.isPending ? "Compiling…" : "Compile access package"}</Button>
        )}
        {can("privacy_ops:manage") && list.length > 0 && (
          <Button variant="secondary" disabled={find.isPending} onClick={() => find.mutate()}>{find.isPending ? "Searching…" : "Find this person's data"}</Button>
        )}
      </div>
      {!conns.isLoading && !list.length && (
        <p className="text-sm text-muted">No systems connected. <Link className="font-semibold text-notary underline" to={`/o/${orgId}/data-connections`}>Connect Shopify, HubSpot or Salesforce</Link>.</p>
      )}
      {err && <Notice tone="error">{err}</Notice>}

      {found && (
        <ul className="space-y-3">
          {found.map((r) => (
            <li key={r.connectionId} className="rounded-md bg-paper p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                {canErase && r.status === "found" && (
                  <input type="checkbox" aria-label={`Delete in ${r.providerName}: ${r.name}`} checked={pick.includes(r.connectionId)}
                    onChange={(e) => setPick(e.target.checked ? [...pick, r.connectionId] : pick.filter((x) => x !== r.connectionId))} />
                )}
                <span className="font-semibold">{r.providerName}: {r.name}</span>
                <Badge tone={STATUS[r.status]!.tone}>{STATUS[r.status]!.label}{r.records.length ? ` (${r.records.length})` : ""}</Badge>
              </div>
              {r.error && <p className="mt-1 text-danger">{r.error}</p>}
              {r.records.length > 0 && (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[28rem] text-left">
                    <thead className="text-xs text-muted"><tr><th className="py-1 pr-3 font-medium">Record</th>{columns(r.records).map((k) => <th key={k} className="py-1 pr-3 font-medium">{k}</th>)}</tr></thead>
                    <tbody>
                      {r.records.map((x) => (
                        <tr key={x.id} className="border-t border-rule">
                          <td className="py-1 pr-3">{x.kind}: {x.label}</td>
                          {columns(r.records).map((k) => <td key={k} className="py-1 pr-3">{x.fields[k] ?? "–"}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {found && isErasure && found.some((r) => r.status === "found") && (
        canErase ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-rule pt-3">
            <Button variant="danger" disabled={!pick.length || erase.isPending || erased !== null}
              onClick={() => { if (window.confirm(`Delete ${email} in ${pick.length} system(s)? This cannot be undone.`)) erase.mutate(); }}>
              {erase.isPending ? "Deleting…" : `Delete in ${pick.length} system${pick.length === 1 ? "" : "s"}`}
            </Button>
            <span className="text-xs text-muted">Needs a verified identity when the request asks for one, and an approved erasure when the request has a workflow.</span>
          </div>
        ) : <p className="text-xs text-muted">Deleting in connected systems needs a role with “confirm erasure”.</p>
      )}
      {found && !isErasure && found.some((r) => r.status === "found") && (
        <p className="text-xs text-muted">Use these records to answer the request. Deleting is only offered on erasure requests.</p>
      )}

      {erased && (
        <Notice tone={erased.some((r) => r.status === "error") ? "warning" : "success"}>
          <ul className="space-y-1">
            {erased.map((r) => (
              <li key={r.connectionId}><strong>{r.providerName}: {r.name}</strong>: {STATUS[r.status]!.label}{r.erased.length ? ` (${r.erased.length} record${r.erased.length === 1 ? "" : "s"})` : ""}{r.error ? `: ${r.error}` : r.note ? `. ${r.note}` : ""}</li>
            ))}
          </ul>
          <p className="mt-2">Record the deletion in the request workflow (Fulfilment › Confirm deletion) so the evidence is complete.</p>
        </Notice>
      )}

      {runs.data && runs.data.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">History ({runs.data.length})</summary>
          <ul className="mt-2 space-y-1">
            {runs.data.map((r) => (
              <li key={r.id} className="text-muted">
                {fmtDateTime(r.createdAt)}: {r.action === "find" ? "Search" : "Deletion"} in {r.connectionName}: {STATUS[r.status]?.label ?? r.status}
                {r.action === "find" && typeof r.summary.count === "number" ? ` (${r.summary.count})` : ""}{r.actorName ? `, by ${r.actorName}` : ""}{r.error ? `: ${r.error}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
