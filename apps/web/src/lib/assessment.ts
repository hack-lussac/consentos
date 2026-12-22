export type QType = "yes_no" | "single" | "multi" | "text" | "number" | "date" | "evidence";
export interface Q { id: string; section: string; text: string; type: QType; required: boolean; options?: string[]; allowNa?: boolean; showIf?: { q: string; in: string[] }; ref?: string; kind?: "statutory" | "contractual" | "recommended"; help?: string }
export interface Ans { v?: string | string[] | number | null; note?: string; evidenceIds?: string[] }
export type AnswerMap = Record<string, Ans>;

export function visible(q: Q, qs: Q[], a: AnswerMap): boolean {
  if (!q.showIf) return true;
  const dep = qs.find((x) => x.id === q.showIf!.q);
  if (!dep || !visible(dep, qs, a)) return false;
  const v = a[q.showIf.q]?.v;
  return Array.isArray(v) ? v.some((x) => q.showIf!.in.includes(x)) : v !== undefined && v !== null && q.showIf.in.includes(String(v));
}
const blank = (x?: Ans) => !x || x.v === undefined || x.v === null || x.v === "" || (Array.isArray(x.v) && x.v.length === 0);
export function unanswered(qs: Q[], a: AnswerMap): Q[] {
  return qs.filter((q) => q.required && visible(q, qs, a)).filter((q) => (q.type === "evidence" ? !a[q.id]?.evidenceIds?.length : a[q.id]?.v === "na" ? !q.allowNa : blank(a[q.id])));
}
export const KIND_LABEL: Record<string, string> = { statutory: "Required by the Act", contractual: "Set by your contract", recommended: "Good practice" };
export const sectionsOf = (qs: Q[]) => { const m = new Map<string, Q[]>(); for (const q of qs) m.set(q.section, [...(m.get(q.section) ?? []), q]); return [...m]; };
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
