import { useEffect, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";

interface Purpose { key: string; name: string; description: string; isEssential: boolean; text: string; noticeUrl?: string | null }
interface Page { organization: string; website: string; place: string; intro: string; purposes: Purpose[] }
interface Done { receipt: string; identified: boolean; recorded: { purpose: string; action: string }[] }
const newId = () => { const b = new Uint8Array(18); crypto.getRandomValues(b); return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };

/** Public page opened from a QR code. No sign-in. The person chooses; the choice is recorded with a signed receipt. */
export function QrPublicPage() {
  const { code = "" } = useParams();
  const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");
  const [p, setP] = useState<Page | null>(null);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [visitorId] = useState(newId);
  useEffect(() => {
    let live = true;
    fetch(`/public/v1/qr/${encodeURIComponent(code)}`, { credentials: "omit" })
      .then(async (r) => {
        if (!live) return;
        if (r.status === 404 || r.status === 400) return setState("missing");
        if (!r.ok) return setState("error");
        const j = (await r.json()) as Page; setP(j);
        setPick(Object.fromEntries(j.purposes.map((x) => [x.key, x.isEssential]))); setState("ok");
      })
      .catch(() => live && setState("error"));
    return () => { live = false; };
  }, [code]);
  useEffect(() => { document.title = p ? `${p.organization} · Your choices` : "Your choices"; }, [p]);

  if (state === "loading") return <main className="mx-auto max-w-xl p-6 text-sm text-muted">Loading…</main>;
  if (state === "missing") return <main className="mx-auto max-w-xl p-6"><h1 className="text-2xl font-semibold">This code is not active</h1><p className="mt-2 text-muted">The company has switched it off, or the address is wrong. Ask the person who showed you the code.</p></main>;
  if (state === "error" || !p) return <main className="mx-auto max-w-xl p-6"><h1 className="text-2xl font-semibold">Could not load this page</h1><p className="mt-2 text-muted">Please try again in a moment.</p></main>;

  if (done) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
        <h1 className="text-2xl font-semibold">Thank you. Your choices are saved.</h1>
        <ul className="list-disc pl-5 text-sm">{done.recorded.map((r) => <li key={r.purpose}>{p.purposes.find((x) => x.key === r.purpose)?.name ?? r.purpose}: {r.action === "grant" ? "you agreed" : r.action === "withdraw" ? "you withdrew" : "you declined"}</li>)}</ul>
        <p className="text-sm">{done.identified ? "They are kept under the email or number you gave, so you can ask the company to change them." : "You gave no email or number, so the company cannot find these choices by your name. Keep the receipt below if you want to prove them later."}</p>
        <label className="flex flex-col gap-1 text-sm font-semibold">Your signed receipt
          <textarea readOnly value={done.receipt} rows={4} className="rounded-lg border border-rule bg-surface p-2 font-mono text-xs font-normal" onFocus={(e) => e.currentTarget.select()} />
        </label>
        <p className="text-xs text-muted">The company can also confirm your choices from its records. To change your mind, scan the code again.</p>
      </main>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const r = await fetch(`/public/v1/qr/${encodeURIComponent(code)}/consents`, {
        method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decisions: p.purposes.map((x) => ({ purpose: x.key, action: pick[x.key] ? "grant" : "deny" })), ...(contact.trim() ? { contact: contact.trim() } : { visitorId }) }),
      });
      if (r.status === 429) throw new Error("Too many tries. Please wait a minute and try again.");
      if (r.status === 404) throw new Error("This code has been switched off.");
      if (!r.ok) throw new Error("Your choices could not be saved. Please check them and try again.");
      setDone((await r.json()) as Done);
    } catch (x) { setErr(x instanceof Error ? x.message : "Your choices could not be saved."); } finally { setBusy(false); }
  };
  return (
    <main className="mx-auto max-w-xl p-6">
      <form onSubmit={submit} className="flex flex-col gap-5">
        <header className="flex flex-col gap-1">
          <p className="text-sm text-muted">{p.organization}{p.place ? ` · ${p.place}` : ""}</p>
          <h1 className="text-2xl font-semibold">Your privacy choices</h1>
          {p.intro && <p className="mt-1 whitespace-pre-wrap text-sm">{p.intro}</p>}
        </header>
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">Choose what you agree to</legend>
          {p.purposes.map((x) => (
            <label key={x.key} className="flex gap-3 rounded-lg border border-rule p-3 text-sm">
              <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={!!pick[x.key]} disabled={x.isEssential} onChange={(e) => setPick({ ...pick, [x.key]: e.target.checked })} />
              <span><span className="font-semibold">{x.name}{x.isEssential ? " (needed to give you the service)" : ""}</span><br />{x.text || x.description}{x.noticeUrl && /^https?:\/\//.test(x.noticeUrl) ? <> <a className="underline" href={x.noticeUrl} target="_blank" rel="noreferrer">Read more</a></> : null}</span>
            </label>
          ))}
        </fieldset>
        <label className="flex flex-col gap-1 text-sm font-semibold">Email or member number (optional)
          <input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} autoComplete="email" className="rounded-lg border border-rule bg-surface px-3 py-2 text-base font-normal" />
          <span className="text-xs font-normal text-muted">Add it if you want to find or change these choices later. Leave it empty to stay anonymous.</span>
        </label>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <button type="submit" disabled={busy} className="rounded-lg bg-brand px-4 py-3 text-base font-semibold text-white disabled:opacity-60">{busy ? "Saving…" : "Save my choices"}</button>
        <p className="text-xs text-muted">Unticked choices are recorded as declined. You can change them at any time.</p>
      </form>
    </main>
  );
}
