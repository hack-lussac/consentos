import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Empty, Notice, Section } from "./ui";
import { Loading } from "./Loading";
import { api, ApiError } from "../lib/api";

const field = "w-full rounded-md border border-rule bg-surface px-3 py-2 text-sm";
type Props = { base: string; orgId: string; manage: boolean; onChanged: () => void };
const useFlash = () => { const [f, setF] = useState<{ tone: "success" | "error"; text: string } | null>(null); return { f, ok: (text: string) => setF({ tone: "success", text }), bad: (e: unknown) => setF({ tone: "error", text: e instanceof ApiError ? e.message : "Something went wrong. Try again." }) }; };
const Flash = ({ f }: { f: ReturnType<typeof useFlash>["f"] }) => (f ? <Notice tone={f.tone === "success" ? "success" : "error"}>{f.text}</Notice> : null);

// ---------------------------------------------------------------- data inventory
type Act = { id: string; name: string; purpose: string; status: string; personalData: string[]; transfers: string; retention: string };
export function DataTab({ base, orgId, manage, onChanged }: Props) {
  const qc = useQueryClient(); const { f, ok, bad } = useFlash();
  const q = useQuery({ queryKey: ["vendor-data", base], queryFn: () => api.get<{ linked: Act[]; suggested: Act[]; others: { id: string; name: string }[] }>(`${base}/data-links`) });
  const [pick, setPick] = useState("");
  const reload = () => { void qc.invalidateQueries({ queryKey: ["vendor-data", base] }); onChanged(); };
  const link = useMutation({ mutationFn: (id: string) => api.post(`${base}/data-links`, { activityId: id }), onSuccess: () => { ok("Linked. The vendor's risk now counts the data in this activity."); setPick(""); reload(); }, onError: bad });
  const unlink = useMutation({ mutationFn: (id: string) => api.del(`${base}/data-links/${id}`), onSuccess: () => { ok("Unlinked."); reload(); }, onError: bad });
  if (q.isLoading) return <Loading />;
  const d = q.data; if (!d) return <Notice tone="error">The data links could not be loaded.</Notice>;
  const row = (x: Act, action: ReactNode) => (
    <li key={x.id} className="flex flex-col gap-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><b>{x.name}</b><Badge tone={x.status === "ACTIVE" ? "good" : "neutral"}>{x.status.toLowerCase().replace("_", " ")}</Badge></div>{action}</div>
      <div className="text-sm text-muted">{x.purpose}</div>
      {!!x.personalData.length && <div className="text-sm">Data: {x.personalData.join(", ")}</div>}
      {(x.transfers || x.retention) && <div className="text-sm text-muted">{[x.transfers && `Transfers: ${x.transfers}`, x.retention && `Kept: ${x.retention}`].filter(Boolean).join(" · ")}</div>}
    </li>
  );
  return (
    <div className="flex flex-col gap-5">
      <Flash f={f} />
      <VendorBreaches orgId={orgId} base={base} />
      <Section title="Data this vendor receives" description="Processing activities from your records of processing that send data to this vendor. Their risk rating and your compliance score count this data.">
        {!d.linked.length ? <Empty title="Not linked to any processing activity">Link the activities below so the vendor's data is counted.</Empty> : <ul className="flex flex-col divide-y divide-rule">{d.linked.map((x) => row(x, manage && <Button variant="quiet" onClick={() => unlink.mutate(x.id)}>Unlink</Button>))}</ul>}
      </Section>
      {!!d.suggested.length && (
        <Section title="Suggested links" description="These activities already name this vendor.">
          <ul className="flex flex-col divide-y divide-rule">{d.suggested.map((x) => row(x, manage && <Button variant="secondary" disabled={link.isPending} onClick={() => link.mutate(x.id)}>Link</Button>))}</ul>
        </Section>
      )}
      {manage && !!d.others.length && (
        <Section title="Link another activity">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-60 flex-1 flex-col gap-1.5 text-sm font-semibold">Processing activity<select className={`${field} font-normal`} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Choose…</option>{d.others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
            <Button disabled={!pick || link.isPending} onClick={() => link.mutate(pick)}>Link</Button>
          </div>
        </Section>
      )}
    </div>
  );
}

type VB = { id: string; reference: string; title: string; stage: string; severity: string; role: "CAUSE" | "AFFECTED" | "INVOLVED"; awareAt: string };
function VendorBreaches({ orgId, base }: { orgId: string; base: string }) {
  const id = base.split("/").pop();
  const q = useQuery({ queryKey: ["vendor-breaches", base], queryFn: () => api.get<{ data: VB[] }>(`/organizations/${orgId}/vendors/${id}/breaches`) });
  if (!q.data?.data.length) return null;
  const label = { CAUSE: "Caused it", AFFECTED: "Affected", INVOLVED: "Involved" } as const;
  return (
    <Section title="Breaches this vendor was part of" description="Linked from the breach's Response tab.">
      <ul className="flex flex-col divide-y divide-rule">
        {q.data.data.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
            <span><b>{b.reference}</b> {b.title} <Badge tone={b.role === "CAUSE" ? "danger" : "neutral"}>{label[b.role]}</Badge></span>
            <a className="underline" href={`/o/${orgId}/breaches/${b.id}`}>{b.stage.replace(/_/g, " ").toLowerCase()}</a>
          </li>
        ))}
      </ul>
    </Section>
  );
}
