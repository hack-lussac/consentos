import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Badge, Button, Notice, PageHeader } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useCan } from "../lib/hooks";
import { Loading } from "../components/Loading";

interface Tpl { key: string; label: string; when: string; kind: string; body: string; custom: boolean; original: string }

/** The wording of the messages sent to people who made a privacy request. Edit once, use on every request. */
export function PrivacyTemplatesPage() {
  const { orgId = "" } = useParams();
  const qc = useQueryClient();
  const manage = useCan(orgId)("privacy_ops:manage");
  const q = useQuery({ queryKey: ["privacy-templates", orgId], queryFn: () => api.get<{ data: Tpl[] }>(`/organizations/${orgId}/privacy-templates`) });
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const done = () => qc.invalidateQueries({ queryKey: ["privacy-templates", orgId] });
  const fail = (e: unknown) => setMsg({ tone: "error", text: e instanceof ApiError ? e.message : "That did not work. Try again." });
  const save = useMutation({ mutationFn: (key: string) => api.request("PUT", `/organizations/${orgId}/privacy-templates/${key}`, { body: text }), onSuccess: () => { setMsg({ tone: "success", text: "Saved. New messages will use this wording." }); setOpen(null); return done(); }, onError: fail });
  const reset = useMutation({ mutationFn: (key: string) => api.del(`/organizations/${orgId}/privacy-templates/${key}`), onSuccess: () => { setMsg({ tone: "success", text: "Back to the standard wording." }); setOpen(null); return done(); }, onError: fail });
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Reply templates">Ready-made messages for people who ask to see, correct or delete their data. Pick one on a request and it fills in their name, reference and deadline.</PageHeader>
      <Notice tone="info">These are plain-language drafts, not legal advice. Ask your lawyer to read the ones you rely on, especially the refusals. Parts in [[double brackets]] must be written by you for each request, and a message cannot be sent until they are filled in.</Notice>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {q.isLoading ? <Loading /> : q.isError ? <Notice tone="error">Could not load the templates.</Notice> : (
        <ul className="flex flex-col gap-3">
          {q.data!.data.map((t) => (
            <li key={t.key} className="rounded-md border border-rule bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><h3 className="font-semibold">{t.label} {t.custom && <Badge tone="notary">Your wording</Badge>}</h3><p className="text-sm text-muted">{t.when}</p></div>
                {manage && open !== t.key && <Button variant="secondary" onClick={() => { setOpen(t.key); setText(t.body); setMsg(null); }}>Edit</Button>}
              </div>
              {open === t.key ? (
                <div className="mt-3 grid gap-2">
                  <label className="flex flex-col gap-1.5 text-sm font-semibold">Wording
                    <textarea className="w-full rounded-md border border-rule bg-surface px-3 py-2 text-sm font-normal" rows={12} value={text} onChange={(e) => setText(e.target.value)} />
                  </label>
                  <p className="text-xs text-muted">Filled in for you: {"{{name}} {{org}} {{type}} {{reference}} {{received_date}} {{due_date}}"}. Write [[like this]] for anything you will fill in by hand.</p>
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={save.isPending || text.trim().length < 10} onClick={() => save.mutate(t.key)}>Save</Button>
                    {t.custom && <Button variant="secondary" disabled={reset.isPending} onClick={() => reset.mutate(t.key)}>Use standard wording</Button>}
                    <Button variant="quiet" onClick={() => setOpen(null)}>Cancel</Button>
                  </div>
                </div>
              ) : <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-sm text-ink">{t.body}</pre>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
