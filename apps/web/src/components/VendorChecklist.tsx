import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Notice, Section, TextField } from "./ui";
import { api, ApiError } from "../lib/api";
import { fmtDate } from "../lib/format";

interface Gap { key: string; text: string; critical: boolean; answer: string; note: string }
interface Q { id: string; sentTo: string; status: "SENT" | "ANSWERED" | "REVOKED" | "EXPIRED"; sentAt: string; expiresAt: string; answeredAt: string | null; answeredBy: string | null; assessment: { score: number | null; level: "HIGH" | "MEDIUM" | "LOW" | null; gaps: Gap[] } | null }
const LEVEL = { HIGH: "danger", MEDIUM: "caution", LOW: "notary" } as const;
const WORD = { HIGH: "High risk", MEDIUM: "Medium risk", LOW: "Low risk" } as const;
const STATUS = { SENT: "Waiting for answers", ANSWERED: "Answered", REVOKED: "Cancelled", EXPIRED: "Link expired" } as const;

/** Ask a vendor to answer a short data protection checklist through a private link, and see their answers. */
export function VendorChecklist({ orgId, vendorId, defaultEmail, manage }: { orgId: string; vendorId: string; defaultEmail: string; manage: boolean }) {
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/vendors/${vendorId}/questionnaires`;
  const [to, setTo] = useState(defaultEmail);
  const [out, setOut] = useState<{ link: string; emailed: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = useQuery({ queryKey: ["vendor-q", orgId, vendorId], queryFn: () => api.get<{ data: Q[] }>(base) });
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["vendor-q", orgId, vendorId] }), qc.invalidateQueries({ queryKey: ["vendors", orgId] })]);
  const fail = (e: unknown) => setErr(e instanceof ApiError ? e.message : "That did not work. Try again.");
  const send = useMutation({ mutationFn: () => api.post<{ link: string; emailed: boolean }>(base, { to, days: 21 }), onSuccess: async (r) => { setErr(null); setOut(r); await refresh(); }, onError: fail });
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`${base}/${id}`), onSuccess: () => { setOut(null); return refresh(); }, onError: fail });
  return (
    <Section title="Ask the vendor to answer a checklist" description="Twelve plain questions: agreement, encryption, breach notice, deletion and more. The vendor answers through a private link, with no account. Their answers feed the vendor's risk level.">
      {manage && (
        <div className="flex flex-wrap items-end gap-2">
          <TextField label="Send to" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="security@vendor.com" className="min-w-64" />
          <Button disabled={send.isPending || !to.includes("@")} onClick={() => send.mutate()}>{send.isPending ? "Sending…" : "Send the checklist"}</Button>
        </div>
      )}
      {err && <Notice tone="error">{err}</Notice>}
      {out && (
        <Notice tone="success">
          {out.emailed ? `Sent to ${to}.` : "Email could not be sent from here."} The private link is shown only now. You can also send it yourself:
          <span className="mt-1 block break-all font-mono text-xs">{out.link}</span>
        </Notice>
      )}
      {list.isLoading ? <p className="text-sm text-muted">Loading…</p> : (list.data?.data.length ?? 0) === 0 ? <p className="text-sm text-muted">No checklist has been sent to this vendor yet.</p> : (
        <ul className="divide-y divide-rule text-sm">
          {list.data!.data.map((q) => (
            <li key={q.id} className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><b>{STATUS[q.status]}</b> <span className="text-muted">· sent to {q.sentTo} on {fmtDate(q.sentAt)}{q.answeredAt ? ` · answered ${fmtDate(q.answeredAt)}${q.answeredBy ? ` by ${q.answeredBy}` : ""}` : q.status === "SENT" ? ` · link works until ${fmtDate(q.expiresAt)}` : ""}</span></span>
                <span className="flex items-center gap-2">
                  {q.assessment?.level && <Badge tone={LEVEL[q.assessment.level]}>{WORD[q.assessment.level]}{q.assessment.score !== null ? ` · ${q.assessment.score}%` : ""}</Badge>}
                  {manage && q.status === "SENT" && <Button variant="quiet" disabled={revoke.isPending} onClick={() => revoke.mutate(q.id)}>Cancel the link</Button>}
                </span>
              </div>
              {q.assessment && (q.assessment.gaps.length === 0 ? <p className="text-muted">No gaps: every answer was satisfactory.</p> : (
                <ul className="flex flex-col gap-1.5">
                  {q.assessment.gaps.map((g) => <li key={g.key} className="flex items-start gap-2"><Badge tone={g.critical ? "danger" : "caution"}>{g.critical ? "Important" : "Follow up"}</Badge><span>{g.text} <b>{g.answer === "partly" ? "Partly." : g.answer === "yes" ? "Yes." : "No."}</b>{g.note ? ` “${g.note}”` : ""}</span></li>)}
                </ul>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
