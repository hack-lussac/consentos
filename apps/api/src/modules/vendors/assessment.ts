/**
 * Vendor assessments: question templates, conditional questions, evidence per answer, and scoring.
 * Pure functions, so every rule can be tested. A question is "scorable" when it has a right answer (yes/no, one choice, a number limit).
 */
export type QType = "yes_no" | "single" | "multi" | "text" | "number" | "date" | "evidence";
export type QKind = "statutory" | "contractual" | "recommended";
export interface Question {
  id: string; section: string; text: string; type: QType; required: boolean; weight: number;
  options?: string[]; good?: string[]; goodMax?: number; allowNa?: boolean;
  showIf?: { q: string; in: string[] };
  ref?: string; kind?: QKind; help?: string;
}
export interface Answer { v?: string | string[] | number | null; note?: string; evidenceIds?: string[] }
export type Answers = Record<string, Answer>;

export const MAX_QUESTIONS = 150;
const yn = (id: string, section: string, text: string, weight = 2, extra: Partial<Question> = {}): Question => ({ id, section, text, type: "yes_no", required: true, weight, good: ["yes"], allowNa: true, ...extra });
const ev = (id: string, section: string, text: string, showIf?: Question["showIf"]): Question => ({ id, section, text, type: "evidence", required: false, weight: 0, ...(showIf ? { showIf } : {}) });

const SEC: Question[] = [
  yn("gov1", "Information security governance", "Do you have a written information security policy approved by management and reviewed every year?", 3),
  yn("gov2", "Information security governance", "Is a named person responsible for information security?", 2),
  yn("gov3", "Information security governance", "Do you hold an independent certificate or audit report (for example ISO 27001 or SOC 2)?", 3),
  ev("gov3e", "Information security governance", "Attach the certificate or report.", { q: "gov3", in: ["yes", "partly"] }),
  yn("ac1", "Access control", "Is access to our data limited to staff who need it, and reviewed at least every six months?", 4),
  yn("iam1", "Identity and access management", "Is multi-factor sign-in required for administrators and for remote access?", 4),
  yn("iam2", "Identity and access management", "Is access removed the same day a person leaves or changes role?", 3),
  yn("enc1", "Encryption", "Is our data encrypted when stored?", 5),
  yn("enc2", "Encryption", "Is our data encrypted when sent over networks?", 5),
  yn("net1", "Network security", "Are firewalls and network separation used to protect systems that hold our data?", 3),
  yn("end1", "Endpoint security", "Do staff laptops have disk encryption and managed anti-malware?", 3),
  yn("cld1", "Cloud security", "Do you use a major cloud provider, with its security settings checked regularly?", 2, { type: "yes_no" }),
  yn("app1", "Application security", "Is the application tested for common web weaknesses (for example OWASP Top 10) before release?", 3),
  yn("vul1", "Vulnerability management", "Are serious security patches applied within 30 days?", 4),
  yn("pen1", "Penetration testing", "Is an independent penetration test done at least once a year?", 3),
  yn("mon1", "Security monitoring", "Are systems monitored for attacks, with alerts that someone reads?", 3),
  yn("log1", "Logging and monitoring", "Are access and admin actions logged, and are the logs kept for at least one year?", 4, { ref: "DPDP Rule 6", kind: "statutory" }),
  yn("inc1", "Incident management", "Do you have a written incident response plan that was tested in the last year?", 3),
  { id: "inc2", section: "Incident management", text: "How many hours after you learn of an incident affecting our data will you tell us?", type: "number", required: true, weight: 5, goodMax: 48, ref: "DPDP s.8(6), Rule 7", kind: "contractual", help: "You must report to the Data Protection Board within 72 hours, so you need to hear well before that." },
  yn("bak1", "Backup and recovery", "Are backups taken daily, encrypted and test-restored at least once a year?", 3),
  yn("bcp1", "Business continuity", "Do you have a business continuity plan covering this service?", 2),
  yn("dr1", "Disaster recovery", "Do you have a disaster recovery plan with set recovery times that you test?", 2),
  yn("awr1", "Security awareness", "Do all staff complete security and privacy training every year?", 2),
  yn("phy1", "Physical security", "Are offices and data centres protected by controlled access?", 2),
  yn("chg1", "Change management", "Are changes to production systems reviewed and approved before release?", 2),
  yn("sdl1", "Secure software development", "Is code reviewed, and are secrets kept out of source code?", 3),
];

const PRIV: Question[] = [
  { id: "pd1", section: "Personal data processing", text: "Which kinds of our personal data will you handle?", type: "multi", options: ["Names and contact details", "Government ID numbers", "Financial or payment data", "Health data", "Children's data", "Location or device data", "Other"], required: true, weight: 0 },
  yn("pp1", "Data processing purpose", "Do you use our data only to provide the service to us, and for nothing else?", 5, { ref: "DPDP s.4, s.8(2)", kind: "contractual" }),
  yn("dm1", "Data minimisation", "Do you collect only the data needed for the service?", 3),
  { id: "dr1r", section: "Data retention", text: "How long do you keep our data after the contract ends?", type: "single", options: ["Deleted at once", "Within 30 days", "Within 90 days", "Longer than 90 days", "We don't delete it"], good: ["Deleted at once", "Within 30 days", "Within 90 days"], required: true, weight: 4, ref: "DPDP s.8(7), Rule 8", kind: "statutory" },
  yn("dd1", "Data deletion", "Will you delete or return all our data at the end and confirm it in writing?", 5, { ref: "DPDP s.8(7)", kind: "statutory" }),
  yn("rts1", "Data principal rights assistance", "Will you help us answer a person's request to see, correct or delete their data within the time we set?", 4, { ref: "DPDP s.11-13", kind: "contractual" }),
  yn("con1", "Consent handling", "Do you act only on consent and instructions that we pass to you, and honour withdrawals?", 4, { ref: "DPDP s.6", kind: "statutory" }),
  yn("not1", "Privacy notices", "If you collect data from people directly for us, do you show the notice we give you?", 3, { ref: "DPDP s.5", kind: "statutory" }),
  yn("br1", "Data breach management", "Will you give us the details we need to report a breach (what, when, who is affected)?", 4, { ref: "DPDP Rule 7", kind: "contractual" }),
  yn("sp1", "Sub-processor management", "Do you list every sub-processor and ask us before adding or changing one?", 4),
  ev("sp1e", "Sub-processor management", "Attach your current sub-processor list.", { q: "sp1", in: ["yes", "partly"] }),
  yn("cb1", "Cross-border data transfers", "Is our data stored and processed only in the countries you have told us?", 4, { ref: "DPDP s.16", kind: "statutory" }),
  yn("pra1", "Privacy risk assessment", "Have you done a privacy risk assessment of this service in the last two years?", 2),
  yn("dpa1", "Data processing agreements", "Will you sign a data processing agreement that covers all of the above?", 5, { ref: "DPDP s.8(2)", kind: "statutory" }),
];

const DPDP: Question[] = [
  yn("d1", "Contract with the processor", "Is there a valid written contract covering this processing?", 5, { ref: "DPDP s.8(2)", kind: "statutory", help: "A Data Fiduciary may engage a Data Processor only under a valid contract." }),
  yn("d2", "Contract with the processor", "Does the contract allow processing only on our instructions and for the agreed purpose?", 4, { ref: "DPDP s.4, s.8(2)", kind: "contractual" }),
  yn("d3", "Security safeguards", "Is our data encrypted, masked or tokenised?", 5, { ref: "DPDP Rule 6(1)(a)", kind: "statutory" }),
  yn("d4", "Security safeguards", "Is access to systems holding our data controlled and limited?", 4, { ref: "DPDP Rule 6(1)(b)", kind: "statutory" }),
  yn("d5", "Security safeguards", "Are access logs kept, monitored and reviewed to detect and investigate problems?", 4, { ref: "DPDP Rule 6(1)(c)", kind: "statutory" }),
  yn("d6", "Security safeguards", "Can processing continue after a compromise, using backups and recovery measures?", 3, { ref: "DPDP Rule 6(1)(d)", kind: "statutory" }),
  yn("d7", "Security safeguards", "Are logs and the personal data needed to investigate kept for one year, unless another law says otherwise?", 3, { ref: "DPDP Rule 6(1)(e)", kind: "statutory" }),
  yn("d8", "Security safeguards", "Does the contract require the vendor to take reasonable security safeguards?", 4, { ref: "DPDP Rule 6(1)(f)", kind: "statutory" }),
  { id: "d9", section: "Breach cooperation", text: "Within how many hours will the vendor tell us of a breach affecting our data?", type: "number", required: true, weight: 5, goodMax: 48, ref: "DPDP s.8(6), Rule 7", kind: "contractual", help: "We must tell affected people without delay and send the Board a detailed report within 72 hours." },
  yn("d10", "Breach cooperation", "Will the vendor provide the facts we need for the Board report (nature, extent, timing, cause, steps taken)?", 4, { ref: "DPDP Rule 7", kind: "contractual" }),
  yn("d11", "Retention and erasure", "Will the vendor erase our data when we withdraw consent or the purpose is served, and confirm it?", 5, { ref: "DPDP s.8(7), Rule 8", kind: "statutory" }),
  yn("d12", "Data Principal rights", "Will the vendor help us answer requests to access, correct, update or erase data within our deadline?", 4, { ref: "DPDP s.11-13, Rule 14", kind: "contractual" }),
  yn("d13", "Data Principal rights", "Will the vendor help us handle requests to nominate another person (the right of nomination)?", 2, { ref: "DPDP s.14", kind: "contractual" }),
  yn("d14", "Grievance support", "Will the vendor help us resolve a grievance about their part of the processing?", 3, { ref: "DPDP s.13", kind: "contractual" }),
  yn("d15", "Children's data", "Does the vendor avoid tracking, behavioural monitoring and targeted advertising aimed at children?", 4, { ref: "DPDP s.9", kind: "statutory", showIf: { q: "d0", in: ["yes"] } }),
  yn("d16", "Sub-processors", "Do the same duties apply to every sub-processor, and do we approve new ones first?", 4, { kind: "contractual" }),
  yn("d17", "Transfers outside India", "Is the vendor's processing location disclosed, and kept within any limit the Central Government sets?", 3, { ref: "DPDP s.16", kind: "statutory" }),
  yn("d18", "Audit", "Can we audit the vendor, or receive an independent audit report?", 3, { kind: "recommended" }),
];
DPDP.unshift(yn("d0", "Children's data", "Does this vendor handle personal data of children (under 18)?", 0, { good: ["no"], allowNa: false, kind: "recommended" }));

export const BUILT_IN: { name: string; description: string; questions: Question[] }[] = [
  { name: "Information security", description: "Twenty areas of security, from governance to secure development.", questions: SEC },
  { name: "Privacy", description: "How the vendor handles personal data, rights, breaches and sub-processors.", questions: PRIV },
  { name: "DPDP Act and Rules", description: "Duties under the Digital Personal Data Protection Act, 2023 and the DPDP Rules, 2025 that reach a vendor through your contract. Most duties apply from 13 May 2027. Each question says whether the law puts the duty on you (statutory) or you set it by contract.", questions: DPDP },
];

export function validateQuestions(qs: unknown): Question[] {
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > MAX_QUESTIONS) throw new Error(`A template needs 1 to ${MAX_QUESTIONS} questions.`);
  const ids = new Set<string>();
  return qs.map((raw, i) => {
    const q = raw as Partial<Question>;
    if (!q || typeof q !== "object") throw new Error(`Question ${i + 1} is not valid.`);
    const id = String(q.id ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,30}$/.test(id)) throw new Error(`Question ${i + 1} needs a short id of letters and numbers.`);
    if (ids.has(id)) throw new Error(`Two questions share the id “${id}”.`);
    ids.add(id);
    const text = String(q.text ?? "").trim(); if (!text || text.length > 400) throw new Error(`Question ${id} needs text of up to 400 characters.`);
    const type = q.type as QType; if (!["yes_no", "single", "multi", "text", "number", "date", "evidence"].includes(type)) throw new Error(`Question ${id} has an unknown type.`);
    const options = (type === "single" || type === "multi") ? (q.options ?? []).map((o) => String(o).trim()).filter(Boolean).slice(0, 12) : undefined;
    if ((type === "single" || type === "multi") && (!options || options.length < 2)) throw new Error(`Question ${id} needs at least two options.`);
    const good = q.good ? q.good.map(String) : undefined;
    if (good && options && good.some((g) => !options.includes(g))) throw new Error(`Question ${id} lists a correct answer that isn’t an option.`);
    const showIf = q.showIf && ids.has(q.showIf.q) ? { q: q.showIf.q, in: q.showIf.in.map(String).slice(0, 12) } : undefined;
    if (q.showIf && !showIf) throw new Error(`Question ${id} depends on a question that must come before it.`);
    return { id, section: String(q.section ?? "General").trim().slice(0, 80) || "General", text, type, required: type === "evidence" ? q.required === true : q.required !== false, weight: Math.min(5, Math.max(0, Math.round(Number(q.weight ?? 1)))),
      ...(options ? { options } : {}), ...(good ? { good } : {}), ...(typeof q.goodMax === "number" ? { goodMax: q.goodMax } : {}), allowNa: q.allowNa === true, ...(showIf ? { showIf } : {}),
      ...(q.ref ? { ref: String(q.ref).slice(0, 60) } : {}), ...(q.kind && ["statutory", "contractual", "recommended"].includes(q.kind) ? { kind: q.kind } : {}), ...(q.help ? { help: String(q.help).slice(0, 300) } : {}) };
  });
}

export function isVisible(q: Question, answers: Answers, byId: Map<string, Question>): boolean {
  if (!q.showIf) return true;
  const dep = byId.get(q.showIf.q); if (!dep || !isVisible(dep, answers, byId)) return false;
  const v = answers[q.showIf.q]?.v;
  return Array.isArray(v) ? v.some((x) => q.showIf!.in.includes(x)) : v !== undefined && v !== null && q.showIf.in.includes(String(v));
}
const blank = (a: Answer | undefined) => !a || a.v === undefined || a.v === null || a.v === "" || (Array.isArray(a.v) && a.v.length === 0);

/** What still has to be answered. Hidden questions never count. */
export function missingAnswers(qs: Question[], answers: Answers): { id: string; text: string }[] {
  const byId = new Map(qs.map((q) => [q.id, q]));
  return qs.filter((q) => isVisible(q, answers, byId) && q.required).filter((q) => {
    const a = answers[q.id];
    if (q.type === "evidence") return !a?.evidenceIds?.length;
    if (a?.v === "na") return !q.allowNa;
    return blank(a);
  }).map((q) => ({ id: q.id, text: q.text }));
}

export type Verdict = "good" | "partial" | "bad";
export function judge(q: Question, a: Answer | undefined): Verdict | null {
  if (!a || blank(a) || a.v === "na") return null;
  if (q.type === "yes_no") return q.good?.includes(String(a.v)) ? "good" : a.v === "partly" ? "partial" : "bad";
  if (q.type === "single" && q.good) return q.good.includes(String(a.v)) ? "good" : "bad";
  if (q.type === "number" && typeof q.goodMax === "number") return Number(a.v) <= q.goodMax ? "good" : "bad";
  return null;
}
export function scoreAssessment(qs: Question[], answers: Answers) {
  const byId = new Map(qs.map((q) => [q.id, q]));
  let earned = 0, possible = 0; const gaps: { id: string; section: string; text: string; verdict: Verdict; weight: number; ref?: string; kind?: QKind; answer: string }[] = [];
  const bySection = new Map<string, { earned: number; possible: number }>();
  for (const q of qs) {
    if (!isVisible(q, answers, byId) || q.weight <= 0) continue;
    const v = judge(q, answers[q.id]); if (!v) continue;
    const pts = v === "good" ? 1 : v === "partial" ? 0.5 : 0;
    earned += pts * q.weight; possible += q.weight;
    const s = bySection.get(q.section) ?? { earned: 0, possible: 0 }; s.earned += pts * q.weight; s.possible += q.weight; bySection.set(q.section, s);
    if (v !== "good") gaps.push({ id: q.id, section: q.section, text: q.text, verdict: v, weight: q.weight, ...(q.ref ? { ref: q.ref } : {}), ...(q.kind ? { kind: q.kind } : {}), answer: String(answers[q.id]?.v ?? "") });
  }
  const score = possible ? Math.round((earned / possible) * 100) : null;
  gaps.sort((a, b) => b.weight - a.weight);
  return { score, gaps, sections: [...bySection].map(([section, s]) => ({ section, score: Math.round((s.earned / s.possible) * 100) })) };
}
export const severityFor = (weight: number) => (weight >= 5 ? "HIGH" : weight >= 3 ? "MEDIUM" : "LOW");

/** Cleans what a vendor sent: only known visible questions, right types, bounded text. */
export function cleanAnswers(qs: Question[], input: unknown): Answers {
  if (!input || typeof input !== "object") return {};
  const byId = new Map(qs.map((q) => [q.id, q])); const out: Answers = {};
  for (const [id, raw] of Object.entries(input as Record<string, unknown>)) {
    const q = byId.get(id); if (!q || !raw || typeof raw !== "object") continue;
    const r = raw as Answer; const a: Answer = {};
    const note = typeof r.note === "string" ? r.note.slice(0, 1000) : ""; if (note) a.note = note;
    if (r.v === "na" && q.allowNa) a.v = "na";
    else if (q.type === "yes_no" && ["yes", "no", "partly"].includes(String(r.v))) a.v = String(r.v);
    else if (q.type === "single" && q.options?.includes(String(r.v))) a.v = String(r.v);
    else if (q.type === "multi" && Array.isArray(r.v)) a.v = r.v.map(String).filter((x) => q.options?.includes(x));
    else if (q.type === "text" && typeof r.v === "string") a.v = r.v.slice(0, 2000);
    else if (q.type === "number" && r.v !== "" && r.v !== null && Number.isFinite(Number(r.v))) a.v = Math.max(0, Math.min(1_000_000, Number(r.v)));
    else if (q.type === "date" && typeof r.v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.v)) a.v = r.v;
    if (Array.isArray(r.evidenceIds)) a.evidenceIds = r.evidenceIds.filter((x) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 10);
    if (a.v !== undefined || a.note || a.evidenceIds?.length) out[id] = a;
  }
  return out;
}
