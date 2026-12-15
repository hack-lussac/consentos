import { createHash, randomBytes } from "node:crypto";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import type { OrgContext } from "../permissions/index.js";
import type { Actor, VendorService } from "./vendor.service.js";

export interface Question { key: string; text: string; critical: boolean; /** "yes" is the bad answer */ inverse?: boolean }
/** The checklist a vendor is asked to answer. Plain language, so a small supplier can answer without a lawyer. */
export const QUESTIONS: Question[] = [
  { key: "agreement", text: "Will you sign (or have you signed) a written agreement that limits how you may use our data?", critical: true },
  { key: "purpose", text: "Do you use our data only to provide the service to us, and for nothing else?", critical: true },
  { key: "encryption", text: "Is our data encrypted when stored and when sent over the internet?", critical: true },
  { key: "access", text: "Is access to our data limited to staff who need it, and is that access logged?", critical: false },
  { key: "breach", text: "Will you tell us within 24 hours of learning about a breach that affects our data?", critical: true },
  { key: "subprocessors", text: "Do you tell us which other companies handle our data on your behalf, and ask us before adding new ones?", critical: false },
  { key: "location", text: "Do you tell us in which countries our data is stored and processed?", critical: false },
  { key: "deletion", text: "When our contract ends, will you delete or return all our data and confirm it in writing?", critical: true },
  { key: "requests", text: "Will you help us answer a person's request to see, correct or delete their data in time?", critical: false },
  { key: "certification", text: "Do you hold an independent security certificate or audit report (for example ISO 27001 or SOC 2)?", critical: false },
  { key: "training", text: "Do your staff receive privacy and security training?", critical: false },
  { key: "incidents", text: "Have you had a data breach in the last three years?", critical: false, inverse: true },
];
export type Answer = "yes" | "no" | "partly" | "na";
export type Answers = Record<string, { a: Answer; note?: string }>;
const KEYS = new Set(QUESTIONS.map((q) => q.key));
const hash = (t: string) => createHash("sha256").update(t).digest();

/** Scores an answered checklist: gaps are the answers that need a conversation. */
export function assess(answers: Answers) {
  const gaps: { key: string; text: string; critical: boolean; answer: Answer; note: string }[] = [];
  let good = 0, counted = 0;
  for (const q of QUESTIONS) {
    const a = answers[q.key]; if (!a || a.a === "na") continue;
    counted++;
    const bad = q.inverse ? a.a === "yes" : a.a === "no";
    const partial = !q.inverse && a.a === "partly";
    if (bad) gaps.push({ key: q.key, text: q.text, critical: q.critical, answer: a.a, note: a.note ?? "" });
    else if (partial) { good += 0.5; gaps.push({ key: q.key, text: q.text, critical: q.critical, answer: a.a, note: a.note ?? "" }); }
    else good += 1;
  }
  const score = counted ? Math.round((good / counted) * 100) : null;
  const criticalGaps = gaps.filter((g) => g.critical).length;
  const level = score === null ? null : criticalGaps >= 2 || score < 50 ? "HIGH" : criticalGaps === 1 || score < 80 ? "MEDIUM" : "LOW";
  return { score, level: level as "HIGH" | "MEDIUM" | "LOW" | null, gaps };
}

export function cleanAnswers(input: unknown): Answers {
  if (!input || typeof input !== "object") throw new BadRequestError("Please answer the questions.");
  const out: Answers = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!KEYS.has(k)) continue;
    const a = (v as { a?: unknown })?.a;
    if (a !== "yes" && a !== "no" && a !== "partly" && a !== "na") continue;
    const note = typeof (v as { note?: unknown }).note === "string" ? ((v as { note: string }).note).trim().slice(0, 500) : "";
    out[k] = note ? { a, note } : { a };
  }
  const missing = QUESTIONS.filter((q) => !out[q.key]);
  if (missing.length) throw new BadRequestError(`Please answer every question (${missing.length} left).`);
  return out;
}

export class VendorQuestionnaireService {
  constructor(private readonly db: Db, private readonly vendors: VendorService, private readonly o: { email?: EmailSender; publicWebUrl?: string }) {}
  private tx<T>(orgId: string, a: Actor, fn: Parameters<typeof withTenant<T>>[2]) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }

  async send(ctx: OrgContext, a: Actor, vendorId: string, to: string, days: number) {
    const email = to.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestError("Enter the vendor contact's email address.");
    const token = randomBytes(32).toString("base64url");
    const { vendor, org } = await this.tx(ctx.orgId, a, async (tx) => {
      const [v] = await tx.$queryRaw<{ id: string; name: string; contact_name: string }[]>`SELECT id, name, contact_name FROM vendors WHERE organization_id = ${ctx.orgId}::uuid AND id = ${vendorId}::uuid`;
      if (!v) throw new NotFoundError("Vendor not found.");
      await tx.$executeRaw`UPDATE vendor_questionnaires SET status = 'REVOKED' WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND status = 'SENT'`;
      await tx.$executeRaw`
        INSERT INTO vendor_questionnaires (id, organization_id, vendor_id, token_hash, sent_to, sent_by, expires_at)
        VALUES (gen_random_uuid(), ${ctx.orgId}::uuid, ${vendorId}::uuid, ${hash(token)}, ${email}, ${a.userId}::uuid, now() + (${days}::int * interval '1 day'))`;
      const [o] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${ctx.orgId}::uuid`;
      return { vendor: v, org: o?.name ?? "" };
    });
    const link = `${(this.o.publicWebUrl ?? "").replace(/\/+$/, "")}/vendor-questionnaire/${token}`;
    let emailed = false;
    if (this.o.email && this.o.publicWebUrl) {
      try {
        await this.o.email.send({ template: "breach_notice", to: email, data: { name: vendor.contact_name || vendor.name, orgName: org, subject: `${org} asks ${vendor.name} to answer a short data protection checklist`,
          body: `${org} uses ${vendor.name} to handle personal data and is asking for a few answers about how that data is protected.\n\nIt takes about 10 minutes and needs no account: ${link}\n\nThe link works for ${days} days. If you are not the right person, please forward it to whoever looks after security or privacy at ${vendor.name}.` } });
        emailed = true;
      } catch { emailed = false; }
    }
    // The link is shown once so it can also be shared by hand; only its hash is stored.
    return { link, emailed, expiresInDays: days };
  }

  async list(ctx: OrgContext, a: Actor, vendorId: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; sent_to: string; status: string; sent_at: Date; expires_at: Date; answered_at: Date | null; answered_by: string | null; answers: Answers | null }[]>`
        SELECT id::text, sent_to, status, sent_at, expires_at, answered_at, answered_by, answers FROM vendor_questionnaires
        WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid ORDER BY sent_at DESC LIMIT 10`;
      return rows.map((r) => ({ id: r.id, sentTo: r.sent_to, status: r.status === "SENT" && r.expires_at < new Date() ? "EXPIRED" : r.status, sentAt: r.sent_at.toISOString(), expiresAt: r.expires_at.toISOString(), answeredAt: r.answered_at?.toISOString() ?? null, answeredBy: r.answered_by,
        answers: r.answers, assessment: r.answers ? assess(r.answers) : null }));
    });
  }

  async revoke(ctx: OrgContext, a: Actor, id: string) {
    await this.tx(ctx.orgId, a, (tx) => tx.$executeRaw`UPDATE vendor_questionnaires SET status = 'REVOKED' WHERE organization_id = ${ctx.orgId}::uuid AND id = ${id}::uuid AND status = 'SENT'`);
  }

  /** Every active vendor with its register risk and the latest answered checklist, ranked, for a printable report. */
  async report(ctx: OrgContext, a: Actor) {
    const reg = await this.vendors.list(ctx, a);
    const latest = await this.tx(ctx.orgId, a, (tx) => tx.$queryRaw<{ vendor_id: string; status: string; sent_at: Date; answered_at: Date | null; answers: Answers | null }[]>`
      SELECT DISTINCT ON (vendor_id) vendor_id::text, status, sent_at, answered_at, answers FROM vendor_questionnaires WHERE organization_id = ${ctx.orgId}::uuid
      ORDER BY vendor_id, CASE WHEN status = 'ANSWERED' THEN 0 ELSE 1 END, sent_at DESC`);
    const by = new Map(latest.map((l) => [l.vendor_id, l]));
    const rank = { HIGH: 3, MEDIUM: 2, LOW: 1 } as const;
    const org = await this.tx(ctx.orgId, a, (tx) => tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${ctx.orgId}::uuid`);
    const vendors = (reg.data as Array<{ id: string; name: string; role: string; country: string; status: string; agreementStatus: string; risk: { level: "HIGH" | "MEDIUM" | "LOW"; score: number; issues: string[] } }>)
      .filter((v) => v.status !== "OFFBOARDED").map((v) => {
        const q = by.get(v.id); const as = q?.answers ? assess(q.answers) : null;
        const combined = as?.level && rank[as.level] > rank[v.risk.level] ? as.level : v.risk.level;
        return { id: v.id, name: v.name, role: v.role, country: v.country, agreement: v.agreementStatus, registerRisk: v.risk.level, issues: v.risk.issues,
          checklist: q ? { status: q.status, answeredAt: q.answered_at?.toISOString() ?? null, score: as?.score ?? null, level: as?.level ?? null, gaps: as?.gaps ?? [] } : null, level: combined };
      }).sort((x, y) => rank[y.level] - rank[x.level] || x.name.localeCompare(y.name));
    return { generatedAt: new Date().toISOString(), organization: org[0]?.name ?? "", summary: { total: vendors.length, high: vendors.filter((v) => v.level === "HIGH").length, medium: vendors.filter((v) => v.level === "MEDIUM").length,
      noChecklist: vendors.filter((v) => !v.checklist || v.checklist.status !== "ANSWERED").length }, vendors };
  }

  /** Public side, reached with the private link only. */
  async open(token: string) {
    const [r] = await this.db.$queryRaw<{ id: string; vendor_name: string; org_name: string; status: string; expires_at: Date; answers: Answers | null }[]>`SELECT * FROM vendor_questionnaire_open(${hash(token)})`;
    if (!r) throw new NotFoundError("This link is not valid.");
    const status = r.status === "SENT" && r.expires_at < new Date() ? "EXPIRED" : r.status;
    return { vendor: r.vendor_name, organization: r.org_name, status, expiresAt: r.expires_at.toISOString(), questions: QUESTIONS.map((q) => ({ key: q.key, text: q.text })) };
  }
  async submit(token: string, answers: unknown, by: unknown) {
    const clean = cleanAnswers(answers);
    const name = typeof by === "string" ? by.trim().slice(0, 120) : "";
    if (name.length < 2) throw new BadRequestError("Please enter your name.");
    const [r] = await this.db.$queryRaw<{ ok: boolean }[]>`SELECT vendor_questionnaire_submit(${hash(token)}, ${JSON.stringify(clean)}::jsonb, ${name}) AS ok`;
    if (!r?.ok) throw new BadRequestError("This link has already been used or has expired. Ask for a new one.");
    return { received: true };
  }
}
