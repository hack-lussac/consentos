import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

interface Page {
  organization: string; headline: string; about: string; contactEmail: string; officerName: string; rightsKey: string | null; updatedAt: string | null;
  vendors: { name: string; service: string; country: string }[];
  documents: { id: string; title: string; category: string; description: string; validUntil: string | null; version: number; updatedAt: string; fileName: string; size: number }[];
}
const CATS: Record<string, string> = { policy: "Policies", agreement: "Agreements", certificate: "Certificates", audit_evidence: "Audit evidence", notice: "Notices", other: "Other documents" };
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Public page, no sign-in. Shows only what the company chose to publish. */
export function TrustPublicPage() {
  const { slug = "" } = useParams();
  const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");
  const [p, setP] = useState<Page | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/public/v1/trust/${encodeURIComponent(slug)}`, { credentials: "omit" })
      .then(async (r) => {
        if (!live) return;
        if (r.status === 404) return setState("missing");
        if (!r.ok) return setState("error");
        setP((await r.json()) as Page); setState("ok");
      })
      .catch(() => live && setState("error"));
    return () => { live = false; };
  }, [slug]);
  useEffect(() => { document.title = p ? `${p.organization} · Trust Center` : "Trust Center"; }, [p]);

  if (state === "loading") return <main className="mx-auto max-w-3xl p-8 text-sm text-muted">Loading…</main>;
  if (state === "missing") return <main className="mx-auto max-w-3xl p-8"><h1 className="text-2xl font-semibold">This page is not available</h1><p className="mt-2 text-muted">The company has not published a Trust Center at this address.</p></main>;
  if (state === "error" || !p) return <main className="mx-auto max-w-3xl p-8"><h1 className="text-2xl font-semibold">Could not load this page</h1><p className="mt-2 text-muted">Please try again in a moment.</p></main>;
  const groups = Object.keys(CATS).map((k) => ({ k, items: p.documents.filter((d) => d.category === k) })).filter((g) => g.items.length);
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-10 p-6 md:p-10">
      <header className="flex flex-col gap-2 border-b border-rule pb-6">
        <p className="text-sm text-muted">{p.organization} · Trust Center</p>
        <h1 className="text-3xl font-semibold">{p.headline || "How we protect your personal data"}</h1>
        {p.about && <p className="mt-2 whitespace-pre-wrap leading-7">{p.about}</p>}
      </header>

      {p.rightsKey && (
        <section aria-labelledby="rights" className="flex flex-col gap-2">
          <h2 id="rights" className="text-xl font-semibold">Your rights</h2>
          <p>You can ask to see, correct or erase your personal data, or raise a complaint.</p>
          <Link to={`/privacy-request/${p.rightsKey}`} className="w-fit rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">Make a privacy request</Link>
        </section>
      )}

      {groups.length > 0 && (
        <section aria-labelledby="docs" className="flex flex-col gap-4">
          <h2 id="docs" className="text-xl font-semibold">Documents</h2>
          {groups.map((g) => (
            <div key={g.k} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-muted">{CATS[g.k]}</h3>
              <ul className="flex flex-col gap-2">
                {g.items.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule p-3">
                    <div>
                      <p className="font-medium">{d.title}</p>
                      <p className="text-xs text-muted">Version {d.version} · updated {new Date(d.updatedAt).toLocaleDateString()}{d.validUntil ? ` · valid until ${d.validUntil}` : ""} · {size(d.size)}</p>
                      {d.description && <p className="mt-1 text-sm text-muted">{d.description}</p>}
                    </div>
                    <a className="text-sm font-semibold text-brand underline" href={`/public/v1/trust/${encodeURIComponent(slug)}/documents/${d.id}`}>Download</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {p.vendors.length > 0 && (
        <section aria-labelledby="vendors" className="flex flex-col gap-3">
          <h2 id="vendors" className="text-xl font-semibold">Who helps us handle data</h2>
          <p className="text-sm text-muted">Companies that process personal data for us.</p>
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Vendors</caption>
            <thead><tr className="border-b border-rule"><th scope="col" className="py-2 pr-3">Company</th><th scope="col" className="py-2 pr-3">What they do</th><th scope="col" className="py-2">Country</th></tr></thead>
            <tbody>{p.vendors.map((v) => <tr key={v.name} className="border-b border-rule"><td className="py-2 pr-3 font-medium">{v.name}</td><td className="py-2 pr-3">{v.service || "-"}</td><td className="py-2">{v.country || "-"}</td></tr>)}</tbody>
          </table>
        </section>
      )}

      {(p.contactEmail || p.officerName) && (
        <section aria-labelledby="contact" className="flex flex-col gap-1">
          <h2 id="contact" className="text-xl font-semibold">Contact</h2>
          {p.officerName && <p>{p.officerName}</p>}
          {p.contactEmail && <p><a className="text-brand underline" href={`mailto:${p.contactEmail}`}>{p.contactEmail}</a></p>}
        </section>
      )}
      <footer className="border-t border-rule pt-4 text-xs text-muted">{p.updatedAt ? `Last updated ${new Date(p.updatedAt).toLocaleDateString()}. ` : ""}Powered by ANTIMORA.</footer>
    </main>
  );
}
