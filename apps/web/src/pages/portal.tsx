import { useState, type FormEvent } from "react";
import { Badge, Button, Notice, TextField } from "../components/ui";

/**
 * Data-subject request portal (public; no staff session).
 *  - The invitation token arrives in the URL fragment, which browsers never send to servers; it is
 *    removed from the address bar immediately and kept only in memory.
 *  - Sign-in needs the link AND a one-time code emailed to the address on the request.
 *  - The 30-minute session token lives only in memory: closing or reloading the tab signs out.
 */
interface View {
  organizationName: string;
  request: { type: string; receivedAt: string; status: string };
  workflow: { stage: string; dueAt: string; completed: boolean };
  identityVerification: "NOT_REQUIRED" | "VERIFIED" | "REJECTED" | "PENDING";
  messages: Array<{ id: string; from: "ORGANIZATION" | "YOU"; kind: string; body: string; sentAt: string }>;
  downloads: Array<{ grantId: string; fileName: string; mimeType: string; sizeBytes: number; expiresAt: string; downloadsRemaining: number }>;
  canReply: boolean;
}

const BASE = "/public/v1/dsr-portal";
const STAGE_TEXT: Record<string, string> = {
  INTAKE_VERIFIED: "Received and verified",
  DISCOVERY: "Searching our systems",
  AWAITING_SUBJECT_INFO: "Waiting for information from you",
  FULFILLMENT: "Preparing the response",
  PENDING_APPROVAL: "Response under review",
  PENDING_REJECTION_APPROVAL: "Under review",
  APPROVED: "Response approved",
  REJECTED: "Decision made",
  RESPONDED: "Response sent",
  CLOSED: "Closed",
};
const TYPE_TEXT: Record<string, string> = {
  ACCESS: "Access to your data", DATA_PORTABILITY: "Copy of your data (portability)", RECTIFICATION: "Correction of your data",
  ERASURE: "Deletion of your data", RESTRICTION: "Restriction of processing", OBJECTION: "Objection to processing", GRIEVANCE: "Complaint",
};

class PortalError extends Error {
  constructor(public status: number, message: string, public details?: Record<string, unknown>) { super(message); }
}
async function call<T>(method: string, path: string, opts: { session?: string; body?: unknown; blob?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.session) headers.Authorization = `Bearer ${opts.session}`;
  const res = await fetch(`${BASE}${path}`, { method, headers, credentials: "omit", ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) });
  if (!res.ok) {
    let msg = res.status === 429 ? "Too many attempts. Please wait and try again." : "Something went wrong. Please try again.";
    let details: Record<string, unknown> | undefined;
    try { const p = (await res.json()) as { error?: { message?: string; details?: Record<string, unknown> } }; msg = p.error?.message ?? msg; details = p.error?.details; } catch { /* non-JSON error */ }
    throw new PortalError(res.status, msg, details);
  }
  if (opts.blob) return (await res.blob()) as T;
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function readInvite(): string | null {
  const m = /^#token=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})$/i.exec(window.location.hash);
  if (m) window.history.replaceState(null, "", window.location.pathname);
  return m ? m[1]! : null;
}

export function SubjectPortalPage() {
  const [invite] = useState(readInvite);
  const [challenge, setChallenge] = useState<string | null>(null);
  const [session, setSession] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [code, setCode] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const load = async (s: string) => {
    try { setView(await call<View>("GET", "/me", { session: s })); }
    catch (e) { if (e instanceof PortalError && e.status === 401) { setSession(null); setView(null); } setError((e as Error).message); }
  };

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null); setInfo(null);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const sendCode = () => guard(async () => {
    const r = await call<{ challenge: string }>("POST", "/start", { body: { invite } });
    setChallenge(r.challenge); setCode("");
    setInfo("We emailed a 6-digit code to the address on your request. It expires in 10 minutes.");
  });
  const verify = (e: FormEvent) => { e.preventDefault(); void guard(async () => {
    try {
      const r = await call<{ session: string }>("POST", "/verify", { body: { challenge, code } });
      setSession(r.session); setChallenge(null);
      await load(r.session);
    } catch (err) {
      if (err instanceof PortalError && typeof err.details?.attemptsRemaining === "number") throw new Error(`${err.message} ${err.details.attemptsRemaining} attempt(s) left.`);
      if (err instanceof PortalError && err.status === 429) setChallenge(null);
      throw err;
    }
  }); };
  const send = (e: FormEvent) => { e.preventDefault(); void guard(async () => {
    await call("POST", "/messages", { session: session!, body: { body: reply } });
    setReply(""); setInfo("Your message was sent."); await load(session!);
  }); };
  const download = (d: View["downloads"][number]) => guard(async () => {
    const blob = await call<Blob>("GET", `/downloads/${d.grantId}`, { session: session!, blob: true });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = d.fileName; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    await load(session!);
  });
  const signOut = () => guard(async () => {
    await call("POST", "/logout", { session: session! }).catch(() => undefined);
    setSession(null); setView(null); setInfo("You have signed out.");
  });

  return (
    <main id="main" className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 px-5 py-10">
      <header>
        <p className="text-sm font-semibold text-notary">Privacy request portal</p>
        <h1 className="text-display">{view?.organizationName || "Your privacy request"}</h1>
      </header>
      {error && <Notice tone="error">{error}</Notice>}
      {info && <Notice tone="success">{info}</Notice>}

      {!session && !invite && (
        <Notice tone="info">Open this page from the link in the email the organization sent you. For your security, links expire and each sign-in needs a one-time code.</Notice>
      )}
      {!session && invite && !challenge && (
        <section className="flex flex-col gap-3">
          <p>To protect your information we will send a one-time code to the email address on your request.</p>
          <div><Button disabled={busy} onClick={() => void sendCode()}>{busy ? "Sending…" : "Email me a code"}</Button></div>
        </section>
      )}
      {!session && challenge && (
        <form className="flex max-w-xs flex-col gap-3" onSubmit={verify}>
          <TextField label="6-digit code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          <div className="flex gap-2">
            <Button disabled={busy || code.length !== 6}>Sign in</Button>
            <Button type="button" variant="quiet" disabled={busy} onClick={() => void sendCode()}>Send a new code</Button>
          </div>
        </form>
      )}

      {session && view && (
        <>
          <section className="rounded-md border border-rule bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">{TYPE_TEXT[view.request.type] ?? view.request.type}</h2>
              <Badge tone={view.workflow.completed ? "notary" : "neutral"}>{STAGE_TEXT[view.workflow.stage] ?? view.workflow.stage}</Badge>
            </div>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div><dt className="text-muted">Received</dt><dd>{new Date(view.request.receivedAt).toLocaleDateString()}</dd></div>
              <div><dt className="text-muted">Response due by</dt><dd>{new Date(view.workflow.dueAt).toLocaleDateString()}</dd></div>
              <div><dt className="text-muted">Identity check</dt><dd>{{ NOT_REQUIRED: "Not required", VERIFIED: "Completed", REJECTED: "Could not be completed", PENDING: "In progress" }[view.identityVerification]}</dd></div>
            </dl>
          </section>
          {view.downloads.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-lg font-semibold">Files for you</h2>
              {view.downloads.map((d) => (
                <div key={d.grantId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rule bg-surface p-3 text-sm">
                  <div><p className="font-medium">{d.fileName}</p><p className="text-xs text-muted">{(d.sizeBytes / 1024).toFixed(1)} KB · available until {new Date(d.expiresAt).toLocaleDateString()} · {d.downloadsRemaining} download(s) left</p></div>
                  <Button variant="secondary" disabled={busy} onClick={() => void download(d)}>Download</Button>
                </div>
              ))}
            </section>
          )}
          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">Messages</h2>
            {view.messages.length === 0 ? <p className="text-sm text-muted">No messages yet.</p> : (
              <ol className="flex flex-col gap-2">
                {view.messages.map((m) => (
                  <li key={m.id} className={m.from === "YOU" ? "ml-8 rounded-md border border-notary/40 bg-notary/5 p-3 text-sm" : "mr-8 rounded-md border border-rule bg-surface p-3 text-sm"}>
                    <p className="text-xs text-muted">{m.from === "YOU" ? "You" : view.organizationName} · {new Date(m.sentAt).toLocaleString()}</p>
                    <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
                  </li>
                ))}
              </ol>
            )}
            {view.canReply && (
              <form className="flex flex-col gap-2" onSubmit={send}>
                <label className="flex flex-col gap-1.5 text-sm font-semibold">Reply
                  <textarea className="rounded-md border border-rule bg-surface px-3 py-2 text-sm font-normal" rows={4} maxLength={10000} value={reply} onChange={(e) => setReply(e.target.value)} />
                </label>
                <div><Button disabled={busy || !reply.trim()}>Send message</Button></div>
              </form>
            )}
          </section>
          <div><Button variant="quiet" onClick={() => void signOut()}>Sign out</Button></div>
          <p className="text-xs text-muted">Your session ends after 30 minutes or when you close this tab.</p>
        </>
      )}
    </main>
  );
}
