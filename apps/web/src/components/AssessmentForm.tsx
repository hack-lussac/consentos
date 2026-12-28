import { Fragment } from "react";
import { Badge } from "./ui";
import { KIND_LABEL, sectionsOf, visible, type AnswerMap, type Q } from "../lib/assessment";

export type Doc = { id: string; title: string; kind: string; validUntil: string | null; status?: string };
const input = "w-full rounded-md border border-rule bg-surface px-3 py-2 text-sm";

/** One assessment, shown section by section. Used by the vendor in the portal (editable) and by staff when reviewing (read-only, with comments). */
export function AssessmentForm({ qs, answers, onChange, docs, editable, comments = {}, reviewerComments, onComment, results, carried }: {
  qs: Q[]; answers: AnswerMap; onChange?: (a: AnswerMap) => void; docs: Doc[]; editable: boolean;
  comments?: Record<string, string>; reviewerComments?: Record<string, string>; onComment?: (id: string, text: string) => void; results?: Record<string, "good" | "partial" | "bad" | null>; carried?: Record<string, string>;
}) {
  const set = (id: string, patch: Partial<AnswerMap[string]>) => onChange?.({ ...answers, [id]: { ...answers[id], ...patch } });
  let n = 0;
  return (
    <div className="flex flex-col gap-6">
      {sectionsOf(qs).map(([section, items]) => {
        const shown = items.filter((q) => visible(q, qs, answers));
        if (!shown.length) return null;
        return (
          <section key={section} aria-label={section} className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold text-muted">{section}</h3>
            {shown.map((q) => {
              n++; const a = answers[q.id] ?? {}; const id = `q-${q.id}`; const res = results?.[q.id];
              return (
                <div key={q.id} className={`rounded-xl border bg-surface p-4 ${res === "bad" ? "border-danger/60" : res === "partial" ? "border-caution/60" : "border-rule"}`}>
                  <fieldset disabled={!editable} className="min-w-0">
                    <legend className="font-medium" id={id}>{n}. {q.text}{q.required && q.type !== "evidence" ? <span className="text-danger" aria-label="required"> *</span> : null}</legend>
                    {(q.kind || q.ref || q.help) && (
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                        {q.kind && <Badge tone={q.kind === "statutory" ? "notary" : "neutral"}>{KIND_LABEL[q.kind]}</Badge>}
                        {q.ref && <span>{q.ref}</span>}{q.help && <span>{q.help}</span>}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {q.type === "yes_no" && ([["yes", "Yes"], ["partly", "Partly"], ["no", "No"], ...(q.allowNa ? [["na", "Does not apply"]] : [])] as [string, string][]).map(([v, l]) => (
                        <label key={v} className={`rounded-md border px-3 py-1.5 text-sm ${editable ? "cursor-pointer" : ""} ${a.v === v ? "border-notary bg-notary/10 font-semibold" : "border-rule"}`}>
                          <input type="radio" className="sr-only" name={id} checked={a.v === v} onChange={() => set(q.id, { v })} />{l}
                        </label>
                      ))}
                      {q.type === "single" && q.options?.map((o) => (
                        <label key={o} className={`rounded-md border px-3 py-1.5 text-sm ${editable ? "cursor-pointer" : ""} ${a.v === o ? "border-notary bg-notary/10 font-semibold" : "border-rule"}`}>
                          <input type="radio" className="sr-only" name={id} checked={a.v === o} onChange={() => set(q.id, { v: o })} />{o}
                        </label>
                      ))}
                      {q.type === "multi" && q.options?.map((o) => {
                        const cur = Array.isArray(a.v) ? a.v : [];
                        return (
                          <label key={o} className={`rounded-md border px-3 py-1.5 text-sm ${editable ? "cursor-pointer" : ""} ${cur.includes(o) ? "border-notary bg-notary/10 font-semibold" : "border-rule"}`}>
                            <input type="checkbox" className="sr-only" checked={cur.includes(o)} onChange={() => set(q.id, { v: cur.includes(o) ? cur.filter((x) => x !== o) : [...cur, o] })} />{o}
                          </label>
                        );
                      })}
                    </div>
                    {q.type === "text" && <textarea aria-labelledby={id} className={`${input} mt-2 min-h-20`} maxLength={2000} value={typeof a.v === "string" ? a.v : ""} onChange={(e) => set(q.id, { v: e.target.value })} />}
                    {q.type === "number" && <input aria-labelledby={id} type="number" min={0} className={`${input} mt-2 max-w-40`} value={a.v === undefined || a.v === null ? "" : String(a.v)} onChange={(e) => set(q.id, { v: e.target.value === "" ? null : Number(e.target.value) })} />}
                    {q.type === "date" && <input aria-labelledby={id} type="date" className={`${input} mt-2 max-w-48`} value={typeof a.v === "string" ? a.v : ""} onChange={(e) => set(q.id, { v: e.target.value })} />}
                    {q.type === "evidence" && (
                      <div className="mt-2 flex flex-col gap-1">
                        {!docs.length && <p className="text-sm text-muted">{editable ? "Upload the document in the Documents tab first, then attach it here." : "No document attached."}</p>}
                        {docs.map((d) => {
                          const on = a.evidenceIds?.includes(d.id) ?? false;
                          return (
                            <label key={d.id} className="flex items-center gap-2 text-sm">
                              <input type="checkbox" checked={on} onChange={() => set(q.id, { evidenceIds: on ? (a.evidenceIds ?? []).filter((x) => x !== d.id) : [...(a.evidenceIds ?? []), d.id] })} />
                              <span>{d.title}</span><span className="text-xs text-muted">{d.kind.replace("_", " ").toLowerCase()}{d.validUntil ? ` · valid until ${d.validUntil}` : ""}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                    {q.type !== "evidence" && (editable || a.note) && (
                      <input aria-label="Add a short note" className={`${input} mt-2`} placeholder={editable ? "Add a short note (optional)" : ""} maxLength={1000} value={a.note ?? ""} readOnly={!editable} onChange={(e) => set(q.id, { note: e.target.value })} />
                    )}
                  </fieldset>
                  {carried?.[q.id] && <p className="mt-2 rounded-md border border-rule px-3 py-2 text-sm text-muted">Filled in from your answer of {carried[q.id]}. Please check it is still right; change it if not.</p>}
                  {reviewerComments?.[q.id] && <p className="mt-2 rounded-md bg-caution/15 px-3 py-2 text-sm"><b>Reviewer:</b> {reviewerComments[q.id]}</p>}
                  {onComment && (
                    <Fragment><input aria-label="Comment for the vendor" className={`${input} mt-2`} placeholder="Comment for the vendor (optional)" maxLength={600} value={comments[q.id] ?? ""} onChange={(e) => onComment(q.id, e.target.value)} /></Fragment>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
