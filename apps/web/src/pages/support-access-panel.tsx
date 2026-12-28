import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loading } from "../components/Loading";
import { Badge, Button, Empty, Notice, Section, SelectField, Table } from "../components/ui";
import { api, ApiError } from "../lib/api";

interface Item { id: string; who: string; email: string; role: string | null; reason: string; level: string; status: string; requestedAt: string; decidedAt: string | null; expiresAt: string | null; lastUsedAt: string | null }
const message = (e: unknown) => (e instanceof ApiError ? e.message : "The service could not be reached. Check your connection and try again.");
const when = (s: string | null) => (s ? new Date(s).toLocaleString() : "-");
const label: Record<string, string> = { requested: "Waiting for you", approved: "Approved", denied: "Declined", revoked: "Revoked", ended: "Ended", expired: "Expired" };

/** The company decides who from the product team may look into its workspace, for how long, and can end it at any time. */
export function SupportAccessPanel({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const [hours, setHours] = useState("24");
  const q = useQuery({ queryKey: ["support-access", orgId], queryFn: () => api.get<{ items: Item[] }>(`/organizations/${orgId}/support-access`), refetchInterval: 30_000 });
  const decide = useMutation({
    mutationFn: (v: { id: string; action: "approve" | "deny" | "revoke"; level?: string }) =>
      api.request("POST", `/organizations/${orgId}/support-access/${v.id}/${v.action}`, v.action === "approve" ? { hours: Number(hours), level: v.level } : {}),
    onSuccess: () => { setErr(null); void qc.invalidateQueries({ queryKey: ["support-access", orgId] }); },
    onError: (e) => setErr(message(e)),
  });
  if (q.isLoading) return <Loading />;
  const items = q.data?.items ?? [];
  const waiting = items.filter((i) => i.status === "requested").length;
  return (
    <Section
      title="Support access"
      description="Our team can open your workspace only if you approve it here. Approval lasts a limited time, you can end it at any moment, and everything they do is recorded in your audit log."
      actions={waiting ? <Badge tone="caution">{waiting} waiting</Badge> : undefined}
    >
      {err && <Notice tone="error">{err}</Notice>}
      {q.isError ? <Notice tone="error">{message(q.error)}</Notice> : !items.length ? <Empty title="No requests">Nobody from our team has asked for access.</Empty> : (
        <>
          {waiting > 0 && (
            <div className="max-w-xs">
              <SelectField label="Approve for" value={hours} onChange={(e) => setHours(e.target.value)}>
                {[1, 4, 8, 24, 48, 72].map((h) => <option key={h} value={h}>{h} {h === 1 ? "hour" : "hours"}</option>)}
              </SelectField>
            </div>
          )}
          <Table caption="Support access requests" head={["Who", "Level", "Status", "Ends", "Reason", ""]}>
            {items.map((g) => (
              <tr key={g.id}>
                <td><span className="font-medium">{g.who}</span><br /><span className="text-xs text-muted">{g.email}</span></td>
                <td>{g.level === "manage" ? "View and change" : "View only"}</td>
                <td><Badge tone={g.status === "approved" ? "good" : g.status === "requested" ? "caution" : "neutral"}>{label[g.status] ?? g.status}</Badge></td>
                <td className="whitespace-nowrap">{g.status === "approved" ? when(g.expiresAt) : "-"}{g.lastUsedAt && g.status === "approved" ? <><br /><span className="text-xs text-muted">last used {when(g.lastUsedAt)}</span></> : null}</td>
                <td className="max-w-xs text-xs text-muted">{g.reason}</td>
                <td>
                  <div className="flex justify-end gap-2">
                    {g.status === "requested" && <Button disabled={decide.isPending} onClick={() => decide.mutate({ id: g.id, action: "approve", level: g.level })}>Approve</Button>}
                    {g.status === "requested" && <Button variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate({ id: g.id, action: "deny" })}>Decline</Button>}
                    {g.status === "approved" && <Button variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate({ id: g.id, action: "revoke" })}>End access now</Button>}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Section>
  );
}
