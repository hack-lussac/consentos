import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Link } from "react-router-dom";
import { Button } from "./ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";

type Item = { key: string; ok: boolean; severity: "good" | "info" | "warning" | "serious"; title: string; fix?: string };
type Health = { score: number; items: Item[]; counts: { total: number; unclassified: number; suggestions: number; stale: number }; readyToPublish: boolean };

const tone = { good: "bg-notary", info: "bg-muted", warning: "bg-caution", serious: "bg-danger" } as const;
const label = { good: "Good", info: "Note", warning: "Fix soon", serious: "Fix now" } as const;

/** One score and a short checklist for a website's cookies, with the one-click fixes that need no thought. */
export function CookieHealth({ orgId, websiteId, onMessage }: { orgId: string; websiteId: string; onMessage: (m: string) => void }) {
  const qc = useQueryClient();
  const canManage = useCan(orgId)("website:manage");
  const q = useQuery({ queryKey: ["cookie-health", orgId, websiteId], enabled: !!websiteId, queryFn: () => api.get<Health>(`/organizations/${orgId}/websites/${websiteId}/cookie-policy/health`) });
  const refresh = async () => { for (const k of ["cookie-health", "cookies", "cookie-policy"]) await qc.invalidateQueries({ queryKey: [k] }); };
  const accept = useMutation({
    mutationFn: () => api.post<{ applied: number; pendingReview: number }>(`/organizations/${orgId}/websites/${websiteId}/cookies/accept-suggestions`, {}),
    onSuccess: async (r) => { onMessage(r.pendingReview ? `Sorted ${r.applied}. ${r.pendingReview} are waiting for a second person to approve.` : `Sorted ${r.applied} cookies from the suggestions.`); await refresh(); },
    onError: (e) => onMessage(e instanceof ApiError ? e.message : "Couldn’t apply the suggestions."),
  });
  const archive = useMutation({
    mutationFn: () => api.post<{ archived: number }>(`/organizations/${orgId}/websites/${websiteId}/cookies/archive-stale`, {}),
    onSuccess: async (r) => { onMessage(`Archived ${r.archived} cookies that have stopped appearing.`); await refresh(); },
    onError: (e) => onMessage(e instanceof ApiError ? e.message : "Couldn’t archive them."),
  });
  const h = q.data;
  if (q.isLoading) return <p className="text-sm text-muted">Checking your cookies…</p>;
  if (!h) return null;
  const open = h.items.filter((i) => !i.ok);
  const grade = h.score >= 90 ? "Healthy" : h.score >= 70 ? "Mostly fine" : h.score >= 40 ? "Needs attention" : "Needs work";
  return (
    <section className="rounded-xl border border-rule bg-surface p-5" aria-labelledby="ch-title">
      <div className="flex flex-wrap items-center gap-5">
        <div className="relative grid h-20 w-20 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(rgb(var(--notary, 27 42 74)) ${h.score * 3.6}deg, rgb(var(--rule, 226 224 218)) 0)` }} role="img" aria-label={`Cookie health ${h.score} out of 100`}>
          <div className="grid h-[3.9rem] w-[3.9rem] place-items-center rounded-full bg-surface"><span className="text-xl font-bold tabular-nums">{h.counts.total ? h.score : "–"}</span></div>
        </div>
        <div className="min-w-0 flex-1">
          <h2 id="ch-title" className="font-semibold">Cookie health{h.counts.total ? `: ${grade}` : ""}</h2>
          <p className="text-sm text-muted">{open.length ? `${open.length} thing${open.length === 1 ? "" : "s"} to look at.` : h.counts.total ? "Everything checks out." : "Scan your website to get a score."}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && h.counts.suggestions > 0 && <Button variant="secondary" disabled={accept.isPending} onClick={() => accept.mutate()}>{accept.isPending ? "Sorting…" : "Accept likely suggestions"}</Button>}
          {canManage && h.counts.stale > 0 && <Button variant="secondary" disabled={archive.isPending} onClick={() => archive.mutate()}>Archive {h.counts.stale} quiet</Button>}
          {h.readyToPublish && <Link to={`/o/${orgId}/cookie-policy`} className="inline-flex min-h-9 items-center rounded-lg bg-notary px-4 py-2 text-sm font-semibold text-white">Review and publish policy</Link>}
        </div>
      </div>
      {open.length > 0 && (
        <ul className="mt-4 grid gap-2 md:grid-cols-2">
          {open.map((i) => (
            <li key={i.key} className="flex gap-3 rounded-lg border border-rule p-3 text-sm">
              <span className={clsx("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", tone[i.severity])} aria-hidden="true" />
              <span><b className="font-semibold">{i.title}.</b> <span className="text-muted">{label[i.severity]}.</span>{i.fix && <span className="block text-muted">{i.fix}</span>}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
