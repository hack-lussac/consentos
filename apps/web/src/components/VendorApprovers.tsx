import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Notice, Section } from "./ui";
import { Loading } from "./Loading";
import { ScannerStatus } from "./ScannerStatus";
import { api, ApiError } from "../lib/api";

type Data = { steps: { step: string; label: string; userIds: string[] }[]; members: { id: string; name: string; email: string }[]; separationOfDuties: boolean };

/** Who may decide each approval step. Leave a step empty and anyone whose role allows it can decide. */
export function VendorApprovers({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["vendor-approvers", orgId], queryFn: () => api.get<Data>(`/organizations/${orgId}/vendor-risk/approvers`) });
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const save = useMutation({
    mutationFn: ({ step, userIds }: { step: string; userIds: string[] }) => api.put(`/organizations/${orgId}/vendor-risk/approvers/${step}`, { userIds }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["vendor-approvers", orgId] }); setMsg({ tone: "success", text: "Saved." }); },
    onError: (e) => setMsg({ tone: "error", text: e instanceof ApiError ? e.message : "Could not save. Try again." }),
  });
  const sod = useMutation({
    mutationFn: (on: boolean) => api.put(`/organizations/${orgId}/vendor-risk/separation`, { on }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["vendor-approvers", orgId] }); setMsg({ tone: "success", text: "Saved." }); },
    onError: (e) => setMsg({ tone: "error", text: e instanceof ApiError ? e.message : "Could not save. Try again." }),
  });
  if (q.isLoading) return <Loading />;
  if (!q.data) return null;
  const name = (id: string) => q.data!.members.find((m) => m.id === id)?.name ?? "Former member";
  return (
    <Section title="Who approves vendors" description="Each step needs the matching permission (set on the Roles page). You can also name the people who decide a step. Leave it empty to let anyone with the permission decide.">
      {msg && <Notice tone={msg.tone === "success" ? "success" : "error"}>{msg.text}</Notice>}
      <ScannerStatus orgId={orgId} />
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1" checked={q.data.separationOfDuties} disabled={!canEdit || sod.isPending} onChange={(e) => sod.mutate(e.target.checked)} />
        <span><b>Keep approvals independent.</b> The person who starts an approval and the vendor's owner can't approve it themselves.{!canEdit && " Only people who can manage roles can change this."}</span>
      </label>
      <ul className="flex flex-col divide-y divide-rule">
        {q.data.steps.map((s) => (
          <li key={s.step} className="flex flex-col gap-2 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b>{s.label}</b>
              <span className="text-sm text-muted">{s.userIds.length ? s.userIds.map(name).join(", ") : "Anyone with the permission"}</span>
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2" role="group" aria-label={`Approvers for ${s.label}`}>
                {q.data!.members.map((m) => {
                  const on = s.userIds.includes(m.id);
                  return (
                    <label key={m.id} className={`cursor-pointer rounded-md border px-3 py-1.5 text-sm ${on ? "border-notary bg-notary/10 font-semibold" : "border-rule"}`}>
                      <input type="checkbox" className="sr-only" checked={on} disabled={save.isPending} onChange={() => save.mutate({ step: s.step, userIds: on ? s.userIds.filter((x) => x !== m.id) : [...s.userIds, m.id] })} />{m.name}
                    </label>
                  );
                })}
                {!!s.userIds.length && <Button variant="quiet" disabled={save.isPending} onClick={() => save.mutate({ step: s.step, userIds: [] })}>Allow anyone with the permission</Button>}
              </div>
            )}
          </li>
        ))}
      </ul>
      {!canEdit && <p className="text-sm text-muted">Only people who can manage roles can change this.</p>}
    </Section>
  );
}
