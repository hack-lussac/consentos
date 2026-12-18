import { useEffect, useState } from "react";
import { Button, Notice, SelectField, TextField } from "../components/ui";
import { Loading } from "../components/Loading";

type Purpose = { key: string; name: string; description: string };
type NoticeView = {
  lang: string; labels: Record<string, string>; title: string; intro: string; dataItems: { id: string; label: string; detail: string }[];
  purposes: { id: string; name: string; description: string; retention: string; dataItemIds: string[] }[];
  withdraw: string; rights: string; rightsUrl: string; complaintUrl: string; contact: { fiduciary: string; name: string; email: string; phone: string; grievanceDays: number };
};
type View = {
  orgName: string; reference: string; kind: "CHILD" | "DISABILITY"; status: string; childLabel: string; purposes: Purpose[]; granted: string[]; preVerified: boolean;
  expiresAt: string | null; notice: NoticeView | null; idTypes: Record<string, string>; authorities: Record<string, string>; returnUrl: string | null;
};
const BASE = "/public/v1/guardian";

async function call<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "omit", body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { message?: string; detail?: string }).detail ?? (data as { message?: string }).message ?? "Something went wrong. Try again.");
  return data as T;
}
const toBase64 = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(new Error("The file could not be read."));
  r.readAsDataURL(f);
});

/** The page a parent or lawful guardian opens from their private link (token in the URL fragment, never sent to a server log). */
export function GuardianPage() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const [granted, setGranted] = useState<string[]>([]);
  const [f, setF] = useState({ fullName: "", dateOfBirth: "", relationship: "PARENT", idType: "", idLast4: "", authority: "", orderNumber: "", orderDate: "", declaration: false });
  const [file, setFile] = useState<File | null>(null);
  const load = () => call<View>("/view", { token, lang: navigator.language?.split("-")[0] ?? "en" }).then((v) => { setView(v); setGranted(v.granted.length ? v.granted : v.purposes.map((p) => p.key)); }, (e) => setError(e.message));
  useEffect(() => {
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) { setError("This link is not complete. Open it again from the email or message you received."); return; }
    history.replaceState(null, "", window.location.pathname); // keep the token out of the address bar and history
    void load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (decision: "GRANT" | "REFUSE") => {
    setBusy(true); setError("");
    try {
      const needId = !view!.preVerified || view!.kind === "DISABILITY";
      const body: Record<string, unknown> = { token, decision };
      if (decision === "GRANT") {
        Object.assign(body, { granted, declaration: f.declaration });
        if (needId) {
          Object.assign(body, { fullName: f.fullName, dateOfBirth: f.dateOfBirth });
          if (view!.kind === "CHILD") Object.assign(body, { relationship: f.relationship, idType: f.idType || undefined, idLast4: f.idLast4 });
          else Object.assign(body, { authority: f.authority || undefined, orderNumber: f.orderNumber, orderDate: f.orderDate });
        }
        if (file) {
          if (file.size > 5 * 1024 * 1024) throw new Error("The document must be at most 5 MB.");
          body.file = { name: file.name, type: file.type, data: await toBase64(file) };
        }
      }
      const r = await call<{ status: string; returnUrl: string | null }>("/submit", body);
      setDone(r.status === "VERIFIED" ? "Thank you. Your consent is recorded." : r.status === "SUBMITTED" ? "Thank you. The service will check your details and then your consent takes effect." : "Your answer is recorded: you refused consent.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(false); }
  };
  const withdraw = async () => {
    setBusy(true); setError("");
    try { await call("/withdraw", { token }); setDone("Your consent is withdrawn. The service has been told."); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(false); }
  };

  const n = view?.notice;
  const who = view?.kind === "CHILD" ? "parent" : "lawful guardian";
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-5 px-5 py-10">
      {!view && !error && <Loading />}
      {error && <Notice tone="error">{error}</Notice>}
      {done && <Notice tone="success">{done}</Notice>}
      {view && (
        <>
          <header className="flex flex-col gap-1">
            <p className="text-sm text-muted">{view.orgName} · {view.reference}</p>
            <h1 className="text-2xl font-semibold">Consent as {who}{view.childLabel ? ` of ${view.childLabel}` : ""}</h1>
            <p className="text-sm text-muted">
              {view.orgName} needs the consent of {view.kind === "CHILD" ? "a parent before it processes a child's personal data" : "the lawful guardian before it processes the personal data of a person with a disability"}.
              Read what will be processed and why, then choose.
            </p>
          </header>

          <section className="flex flex-col gap-2 rounded-xl border border-rule bg-surface p-5">
            <h2 className="font-semibold">What you are asked to agree to</h2>
            {view.purposes.map((p) => (
              <label key={p.key} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" disabled={view.status !== "SENT"} checked={granted.includes(p.key)}
                  onChange={(e) => setGranted(e.target.checked ? [...granted, p.key] : granted.filter((k) => k !== p.key))} />
                <span><strong>{p.name}</strong><span className="block text-muted">{p.description}</span></span>
              </label>
            ))}
          </section>

          {n && (
            <details className="rounded-xl border border-rule bg-surface p-5 text-sm" lang={n.lang}>
              <summary className="cursor-pointer font-semibold">{n.title}: what personal data {view.orgName} processes and your rights</summary>
              <p className="mt-3 whitespace-pre-line">{n.intro}</p>
              <h3 className="mt-3 font-semibold">{n.labels.data}</h3>
              <ul className="list-disc pl-5">{n.dataItems.map((x) => <li key={x.id}>{x.label}{x.detail ? ` – ${x.detail}` : ""}</li>)}</ul>
              <h3 className="mt-3 font-semibold">{n.labels.purposes}</h3>
              <ul className="list-disc pl-5">{n.purposes.map((p) => <li key={p.id}><strong>{p.name}</strong>: {p.description}{p.retention ? ` (${n.labels.retention}: ${p.retention})` : ""}</li>)}</ul>
              <h3 className="mt-3 font-semibold">{n.labels.withdraw}</h3><p className="whitespace-pre-line">{n.withdraw}</p>
              <h3 className="mt-3 font-semibold">{n.labels.rights}</h3><p className="whitespace-pre-line">{n.rights}</p>
              <h3 className="mt-3 font-semibold">{n.labels.complaints}</h3>
              <p>{(n.labels.grievance ?? "").replace("{days}", String(n.contact.grievanceDays))} {n.contact.name} {n.contact.email} {n.contact.phone}</p>
              <p>{n.labels.board} <a className="underline" href={n.complaintUrl} rel="noopener noreferrer">{n.complaintUrl}</a></p>
            </details>
          )}

          {view.status === "SENT" && (
            <section className="flex flex-col gap-4 rounded-xl border border-rule bg-surface p-5">
              {(!view.preVerified || view.kind === "DISABILITY") && (
                <>
                  <h2 className="font-semibold">About you</h2>
                  <p className="text-sm text-muted">
                    {view.kind === "CHILD"
                      ? "The law asks the service to check that consent comes from an identifiable adult. Give your name, date of birth and the last 4 characters of a government ID. Don't enter the full ID number."
                      : "The law asks the service to check that you were appointed guardian by a court, a designated authority or a local level committee. Upload the order."}
                  </p>
                  <div className="grid gap-3 md:grid-cols-2">
                    <TextField label="Full name" value={f.fullName} maxLength={200} autoComplete="name" onChange={(e) => setF({ ...f, fullName: e.target.value })} />
                    <TextField label="Date of birth" type="date" value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} />
                    {view.kind === "CHILD" ? (
                      <>
                        <SelectField label="You are" value={f.relationship} onChange={(e) => setF({ ...f, relationship: e.target.value })}>
                          <option value="PARENT">The child's parent</option><option value="LAWFUL_GUARDIAN">The child's lawful guardian</option>
                        </SelectField>
                        <SelectField label="ID type" value={f.idType} onChange={(e) => setF({ ...f, idType: e.target.value })}>
                          <option value="">Choose…</option>{Object.entries(view.idTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </SelectField>
                        <TextField label="Last 4 characters of the ID" value={f.idLast4} maxLength={4} onChange={(e) => setF({ ...f, idLast4: e.target.value.replace(/[^A-Za-z0-9]/g, "") })} />
                      </>
                    ) : (
                      <>
                        <SelectField label="Appointed by" value={f.authority} onChange={(e) => setF({ ...f, authority: e.target.value })}>
                          <option value="">Choose…</option>{Object.entries(view.authorities).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </SelectField>
                        <TextField label="Order or certificate number" value={f.orderNumber} maxLength={100} onChange={(e) => setF({ ...f, orderNumber: e.target.value })} />
                        <TextField label="Date of the order" type="date" value={f.orderDate} onChange={(e) => setF({ ...f, orderDate: e.target.value })} />
                      </>
                    )}
                    <label className="flex flex-col gap-1.5 text-sm md:col-span-2">
                      <span className="font-semibold">{view.kind === "CHILD" ? "A document that shows your identity (optional)" : "The guardianship order (PDF or photo, up to 5 MB)"}</span>
                      <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                    </label>
                  </div>
                </>
              )}
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={f.declaration} onChange={(e) => setF({ ...f, declaration: e.target.checked })} />
                <span>I am the {who}{view.childLabel ? ` of ${view.childLabel}` : ""}, I am 18 or older, and the details I gave are true.</span>
              </label>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy || !granted.length || !f.declaration} onClick={() => submit("GRANT")}>Give consent</Button>
                <Button variant="secondary" disabled={busy} onClick={() => submit("REFUSE")}>Refuse</Button>
              </div>
            </section>
          )}

          {(view.status === "VERIFIED" || view.status === "SUBMITTED") && (
            <section className="flex flex-col gap-3 rounded-xl border border-rule bg-surface p-5 text-sm">
              <p>{view.status === "VERIFIED" ? "Your consent is in effect." : "Your details are being checked."} You can withdraw it at any time with this link; keep the email or message you received.</p>
              <div><Button variant="danger" disabled={busy} onClick={withdraw}>Withdraw consent</Button></div>
            </section>
          )}
          {["REFUSED", "REJECTED", "WITHDRAWN"].includes(view.status) && !done && (
            <Notice tone="info">{view.status === "REFUSED" ? "You refused consent." : view.status === "WITHDRAWN" ? "Consent was withdrawn." : "The service could not accept the details given. Ask it for a new link."}</Notice>
          )}
          {view.returnUrl && view.status !== "SENT" && <a className="text-sm font-semibold text-notary underline" href={view.returnUrl}>Back to {view.orgName}</a>}
        </>
      )}
    </main>
  );
}
