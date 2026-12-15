import { useEffect, useState, type FormEvent } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { LANGUAGES, TEXT } from "../lib/privacy-request-text";
import { api, ApiError } from "../lib/api";

const TYPES = ["ACCESS", "RECTIFICATION", "ERASURE", "DATA_PORTABILITY", "RESTRICTION", "OBJECTION", "GRIEVANCE", "NOMINATION", "OTHER"];

const initialLang = () => {
  const saved = (typeof navigator !== "undefined" ? navigator.language : "en").slice(0, 2).toLowerCase();
  return saved in LANGUAGES ? saved : "en";
};

/** Public page: no account. A visitor asks an organization about their data and confirms the request by email. */
export function PrivacyRequestPage() {
  const { key = "" } = useParams();
  const [params] = useSearchParams();
  const token = params.get("confirm");
  const [lang, setLang] = useState(params.get("lang") && (params.get("lang") as string) in LANGUAGES ? (params.get("lang") as string) : initialLang());
  const t = TEXT[lang] ?? TEXT.en!;
  const [org, setOrg] = useState("");
  const [state, setState] = useState<"form" | "sending" | "sent" | "confirming" | "done" | "bad" | "error">(token ? "confirming" : "form");
  const [ref, setRef] = useState("");
  const [f, setF] = useState({ type: "ACCESS", name: "", email: "", description: "", website: "" });
  const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");

  useEffect(() => {
    api.get<{ organization: string }>(`/public/privacy-request/${key}`).then((j) => setOrg(j.organization)).catch(() => undefined);
  }, [key]);
  useEffect(() => {
    document.documentElement.lang = lang;
    return () => { document.documentElement.lang = "en"; };
  }, [lang]);
  useEffect(() => {
    if (!token) return;
    api.post<{ reference: string; organization: string }>(`/public/privacy-request/${key}/confirm`, { token })
      .then((j) => { setRef(j.reference); setOrg(j.organization); setState("done"); })
      .catch((e) => setState(e instanceof ApiError && e.status === 404 ? "bad" : "error"));
  }, [key, token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState("sending");
    try {
      await api.post(`/public/privacy-request/${key}`, { ...f, lang });
      setState("sent");
    } catch { setState("error"); }
  };
  const input = "mt-1 block w-full rounded-md border border-rule bg-surface px-3 py-2";
  const v = { org: org || "…", email: f.email, ref };

  return (
    <main className="mx-auto max-w-xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t.title}</h1>
        <label className="text-sm">
          <span className="sr-only">{t.language}</span>
          <select aria-label={t.language} className="rounded-md border border-rule bg-surface px-2 py-1" value={lang} onChange={(e) => setLang(e.target.value)}>
            {Object.entries(LANGUAGES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
          </select>
        </label>
      </div>

      {state === "confirming" && <p>{t.confirming}</p>}
      {state === "bad" && <p role="alert" className="rounded-md border border-rule p-4">{t.bad}</p>}
      {state === "sent" && (
        <section className="rounded-lg border border-rule p-5"><h2 className="font-semibold">{t.sentTitle}</h2><p className="mt-2 text-sm">{fill(t.sentBody!, v)}</p></section>
      )}
      {state === "done" && (
        <section className="rounded-lg border border-rule p-5"><h2 className="font-semibold">{t.doneTitle}</h2><p className="mt-2 text-sm">{fill(t.doneBody!, v)}</p></section>
      )}
      {(state === "form" || state === "sending" || state === "error") && (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-muted">{fill(t.intro!, v)}</p>
          {state === "error" && <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">{t.error}</p>}
          <label className="block text-sm">{t.what}
            <select className={input} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              {TYPES.map((k) => <option key={k} value={k}>{t[k]}</option>)}
            </select>
          </label>
          <label className="block text-sm">{t.name}<input required maxLength={160} className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" /></label>
          <label className="block text-sm">{t.email}<input required type="email" maxLength={254} className={input} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></label>
          <label className="block text-sm">{t.details}<textarea required minLength={10} maxLength={5000} rows={5} className={input} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
          {/* Hidden from people; bots fill it. */}
          <div aria-hidden="true" style={{ position: "absolute", left: "-9999px" }}><label>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></label></div>
          <button disabled={state === "sending"} className="rounded-md bg-notary px-5 py-2 font-semibold text-white disabled:opacity-60">{state === "sending" ? t.sending : t.send}</button>
        </form>
      )}
    </main>
  );
}
