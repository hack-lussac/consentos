import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button, Notice } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { fmtDate } from "../lib/format";
import { Loading } from "../components/Loading";

interface Open { vendor: string; organization: string; status: "SENT" | "ANSWERED" | "REVOKED" | "EXPIRED"; expiresAt: string; questions: { key: string; text: string }[] }
type A = "yes" | "no" | "partly" | "na";
const CHOICES: [A, string][] = [["yes", "Yes"], ["partly", "Partly"], ["no", "No"], ["na", "Does not apply"]];

/** The page a vendor sees from the private link. No account, no menu, nothing but the questions. */
export function VendorQuestionnairePage() {
  const { token = "" } = useParams();
  const q = useQuery({ queryKey: ["vq-public", token], queryFn: () => api.get<Open>(`/public/vendor-questionnaire/${token}`), retry: false });
  const [ans, setAns] = useState<Record<string, { a: A; note: string }>>({});
  const [by, setBy] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => { document.title = "Data protection checklist"; }, []);
  const left = q.data ? q.data.questions.filter((x) => !ans[x.key]).length : 0;
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      await api.post(`/public/vendor-questionnaire/${token}`, { answers: Object.fromEntries(Object.entries(ans).map(([k, v]) => [k, v.note.trim() ? { a: v.a, note: v.note.trim() } : { a: v.a }])), by });
      setDone(true);
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Could not send your answers. Try again."); } finally { setBusy(false); }
  };
  const d = q.data;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-5 px-4 py-8">
      {q.isLoading && <Loading />}
      {q.isError && <Notice tone="error">This link is not valid. Ask the person who sent it for a new one.</Notice>}
      {d && d.status !== "SENT" && <Notice tone={d.status === "ANSWERED" ? "success" : "warning"}>{d.status === "ANSWERED" ? "Thank you. These answers have already been received." : d.status === "EXPIRED" ? "This link has expired. Ask for a new one." : "This link was cancelled. Ask for a new one."}</Notice>}
      {done && <Notice tone="success">Thank you. Your answers have been sent to {d?.organization}. You can close this page.</Notice>}
      {d && d.status === "SENT" && !done && (
        <>
          <header>
            <p className="text-sm text-muted">{d.organization} asks {d.vendor}</p>
            <h1 className="text-display">Data protection checklist</h1>
            <p className="mt-2 text-sm text-muted">{d.organization} uses {d.vendor} to handle personal data. Please answer these twelve questions as honestly as you can. “Partly” or “No” is fine: it starts a conversation, it does not end one. This link works until {fmtDate(d.expiresAt)}.</p>
          </header>
          <ol className="flex flex-col gap-4">
            {d.questions.map((x, i) => (
              <li key={x.key} className="rounded-xl border border-rule bg-surface p-4">
                <fieldset>
                  <legend className="font-medium">{i + 1}. {x.text}</legend>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {CHOICES.map(([v, l]) => (
                      <label key={v} className={`cursor-pointer rounded-md border px-3 py-1.5 text-sm ${ans[x.key]?.a === v ? "border-notary bg-notary/10 font-semibold" : "border-rule"}`}>
                        <input type="radio" className="sr-only" name={x.key} checked={ans[x.key]?.a === v} onChange={() => setAns({ ...ans, [x.key]: { a: v, note: ans[x.key]?.note ?? "" } })} />{l}
                      </label>
                    ))}
                  </div>
                  {ans[x.key] && <input className="mt-2 w-full rounded-md border border-rule bg-surface px-3 py-2 text-sm" placeholder="Add a short note (optional)" maxLength={500} value={ans[x.key]!.note} onChange={(e) => setAns({ ...ans, [x.key]: { a: ans[x.key]!.a, note: e.target.value } })} aria-label={`Note for question ${i + 1}`} />}
                </fieldset>
              </li>
            ))}
          </ol>
          <label className="flex flex-col gap-1.5 text-sm font-semibold">Your name
            <input className="w-full rounded-md border border-rule bg-surface px-3 py-2 text-sm font-normal" value={by} onChange={(e) => setBy(e.target.value)} maxLength={120} autoComplete="name" />
          </label>
          {err && <Notice tone="error">{err}</Notice>}
          <div className="flex items-center gap-3"><Button disabled={busy || left > 0 || by.trim().length < 2} onClick={() => void submit()}>{busy ? "Sending…" : "Send my answers"}</Button>{left > 0 && <span className="text-sm text-muted">{left} question{left === 1 ? "" : "s"} left</span>}</div>
        </>
      )}
    </main>
  );
}
