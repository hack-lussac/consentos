import type { Answer, Answers, Question } from "./assessment.js";
/** Same question = same id, text, type and options. Anything reworded is asked again. */
const sameQuestion = (a: Question, b: Question) => a.id === b.id && a.text === b.text && a.type === b.type && JSON.stringify(a.options ?? []) === JSON.stringify(b.options ?? []);

export interface PriorAssessment { id: string; at: string; questions: Question[]; answers: Answers }

/**
 * Pre-fills a new assessment from this vendor's earlier answers (newest first).
 * Only unchanged questions are carried; "not applicable" only where the new question allows it;
 * evidence is kept only if it is still on the usable list. `carried` records where each answer came from.
 */
export function carryOver(qs: Question[], prior: PriorAssessment[], usableEvidence: Set<string>) {
  const answers: Answers = {}; const carried: Record<string, { from: string; at: string; v: Answer["v"] }> = {};
  for (const q of qs) {
    for (const p of prior) {
      const old = p.questions.find((x) => sameQuestion(x, q)); const a = old ? p.answers[q.id] : undefined; if (!old || !a) continue;
      const ids = (a.evidenceIds ?? []).filter((x) => usableEvidence.has(x));
      const hasValue = a.v !== undefined && a.v !== null && a.v !== "" && !(Array.isArray(a.v) && !a.v.length);
      if (q.type === "evidence") { if (!ids.length) continue; answers[q.id] = { evidenceIds: ids }; carried[q.id] = { from: p.id, at: p.at, v: undefined }; break; }
      if (!hasValue || (a.v === "na" && !q.allowNa)) continue;
      answers[q.id] = { v: a.v, ...(a.note ? { note: a.note } : {}), ...(ids.length ? { evidenceIds: ids } : {}) };
      carried[q.id] = { from: p.id, at: p.at, v: a.v };
      break;
    }
  }
  return { answers, carried, count: Object.keys(carried).length };
}

/** Which carried answers are still exactly as carried (the vendor has not changed them). */
export function stillCarried(carried: Record<string, { at: string; v: unknown }> | undefined, answers: Answers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, c] of Object.entries(carried ?? {})) {
    const a = answers[id]; if (!a) continue;
    if (c.v === undefined ? !a.v : JSON.stringify(a.v) === JSON.stringify(c.v)) out[id] = c.at;
  }
  return out;
}
