import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, Notice } from "./ui";
import { api, ApiError } from "../lib/api";

interface Result { added: number; skipped: number; problems: { line: number; message: string }[]; unknownColumns: string[] }

/** Add many vendors at once from a spreadsheet saved as CSV. Works with the file from "Download (CSV)" too. */
export function VendorImport({ orgId, onDone, onClose }: { orgId: string; onDone: () => void; onClose: () => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const go = useMutation({
    mutationFn: () => api.post<Result>(`/organizations/${orgId}/vendors/import-csv`, { csv: text }),
    onSuccess: onDone, onError: (e) => setErr(e instanceof ApiError ? e.message : "Could not import the file."),
  });
  const template = async () => {
    try {
      const blob = await api.getBlob(`/organizations/${orgId}/vendors/template.csv`);
      const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "vendor-template.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setErr("Could not download the template."); }
  };
  const read = async (f: File | undefined) => {
    setErr(null); go.reset();
    if (!f) return;
    if (f.size > 250_000) { setErr("That file is over 250 KB. Split it into smaller files."); return; }
    setName(f.name); setText(await f.text());
  };
  const r = go.data;
  return (
    <section aria-label="Import vendors" className="flex flex-col gap-3 rounded-xl border border-rule bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Import vendors from a spreadsheet</h2>
          <p className="text-sm text-muted">Save your sheet as CSV. The first row names the columns; only “Vendor” is required. Companies already listed are skipped.</p>
        </div>
        <Button variant="secondary" onClick={onClose}>Close</Button>
      </div>
      {err && <Notice tone="error">{err}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <input ref={pick} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Choose a CSV file" onChange={(e) => void read(e.target.files?.[0])} />
        <Button variant="secondary" onClick={() => pick.current?.click()}>Choose CSV file</Button>
        <Button variant="secondary" onClick={() => void template()}>Download a template</Button>
        {name && <span className="text-sm text-muted">{name}</span>}
        <Button disabled={!text || go.isPending} onClick={() => { setErr(null); go.mutate(); }}>{go.isPending ? "Importing…" : "Import"}</Button>
      </div>
      {r && (
        <div className="flex flex-col gap-2">
          <Notice tone={r.added ? "success" : "info"}>{r.added} added{r.skipped ? `, ${r.skipped} already in the list` : ""}.</Notice>
          {r.unknownColumns.length > 0 && <p className="text-sm text-muted">Ignored columns: {r.unknownColumns.join(", ")}.</p>}
          {r.problems.length > 0 && (
            <ul className="list-disc pl-5 text-sm">{r.problems.map((p, i) => <li key={i}>Line {p.line}: {p.message}</li>)}</ul>
          )}
        </div>
      )}
    </section>
  );
}
