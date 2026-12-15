import { clsx } from "clsx";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMyOrgs } from "../lib/hooks";
import { visibleNav } from "../layouts/navigation";

type Item = { key: string; label: string; hint: string; where: string; to: string };
export const OPEN_SEARCH = "antimora:search";

/** Quick search: Ctrl+K (or ⌘K) opens a box that jumps to any page the person is allowed to see, or to another organization. */
export function CommandPalette({ orgId, can }: { orgId?: string | undefined; can: (permission: string) => boolean }) {
  const navigate = useNavigate();
  const { data: orgs } = useMyOrgs();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);

  const show = () => { setQ(""); setAt(0); setOpen(true); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (open) setOpen(false); else show(); }
      else if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", key);
    window.addEventListener(OPEN_SEARCH, show);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener(OPEN_SEARCH, show); };
  });

  const all = useMemo<Item[]>(() => {
    const out: Item[] = [];
    if (orgId) {
      for (const s of visibleNav(can)) {
        for (const p of s.pages) {
          const where = (s.title ?? "Start").replace(/^\d\s·\s/, "");
          if (p.children) for (const c of p.children) out.push({ key: `${p.label}/${c.label}`, label: c.label, hint: c.hint ?? "", where: `${where} · ${p.label}`, to: `/o/${orgId}${c.path}` });
          else out.push({ key: p.label, label: p.label, hint: p.hint ?? "", where, to: `/o/${orgId}${p.path}` });
        }
      }
    }
    for (const o of orgs ?? []) if (o.id !== orgId) out.push({ key: `org-${o.id}`, label: `Switch to ${o.name}`, hint: "", where: "Organizations", to: `/o/${o.id}` });
    return out;
  }, [orgId, can, orgs]);

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return all.slice(0, 8);
    const score = (i: Item) => (i.label.toLowerCase().startsWith(t) ? 0 : i.label.toLowerCase().includes(t) ? 1 : `${i.hint} ${i.where}`.toLowerCase().includes(t) ? 2 : 9);
    return all.filter((i) => score(i) < 9).sort((a, b) => score(a) - score(b)).slice(0, 8);
  }, [q, all]);

  if (!open) return null;
  const go = (i: Item | undefined) => { if (!i) return; setOpen(false); navigate(i.to); };
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-navy/60 px-4 pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div role="dialog" aria-modal="true" aria-label="Search" className="w-full max-w-xl overflow-hidden rounded-xl border border-rule bg-surface shadow-lift">
        <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} placeholder="Search pages: cookies, vendors, requests…" aria-label="Search pages"
          role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={results[at] ? `palette-${at}` : undefined}
          className="w-full border-0 border-b border-rule bg-transparent px-4 py-3.5 text-base outline-none focus:shadow-none"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setAt((v) => Math.min(v + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setAt((v) => Math.max(v - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); go(results[at]); }
          }} />
        <ul id="palette-list" role="listbox" className="max-h-80 overflow-y-auto p-1.5">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">Nothing matches “{q}”.</li>}
          {results.map((r, i) => (
            <li key={r.key} id={`palette-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onClick={() => go(r)}
              className={clsx("flex cursor-pointer items-baseline justify-between gap-3 rounded-lg px-3 py-2", i === at && "bg-notary/10")}>
              <span className="min-w-0"><span className="block truncate text-sm font-semibold">{r.label}</span>{r.hint && <span className="block truncate text-xs text-muted">{r.hint}</span>}</span>
              <span className="shrink-0 text-xs text-muted">{r.where}</span>
            </li>
          ))}
        </ul>
        <p className="border-t border-rule px-4 py-2 text-xs text-muted">↑ ↓ to move, Enter to open, Esc to close</p>
      </div>
    </div>
  );
}
