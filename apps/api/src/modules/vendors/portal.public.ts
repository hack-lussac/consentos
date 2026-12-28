import { createHash } from "node:crypto";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import { stillCarried } from "./carry-over.js";
import { cleanAnswers, missingAnswers, scoreAssessment, type Answers, type Question } from "./assessment.js";
import { EVIDENCE_KINDS } from "./portal.service.js";
import { sniffEvidence } from "./xlsx.js";
import { scanUpload, type ClamOptions } from "./scan.js";

type Row = Record<string, unknown>;
const hash = (t: string) => createHash("sha256").update(t).digest();

/**
 * The vendor's side. There is no account: a private link names one vendor in one organization.
 * Every query below filters by BOTH the organization and that vendor, so a link can never reach another vendor's records.
 */
export class VendorPortalPublic {
  constructor(private readonly db: Db, private readonly clam?: ClamOptions) {}
  private async scope(token: string): Promise<{ orgId: string; vendorId: string }> {
    const rows = await this.db.$queryRaw<{ organization_id: string; vendor_id: string }[]>`SELECT organization_id, vendor_id FROM vendor_portal_resolve(${hash(token)})`;
    const r = rows[0]; if (!r) throw new NotFoundError("This link is not valid any more. Ask your contact for a new one.");
    return { orgId: r.organization_id, vendorId: r.vendor_id };
  }
  private run<T>(token: string, fn: (tx: TenantTx, s: { orgId: string; vendorId: string }) => Promise<T>): Promise<T> {
    return this.scope(token).then((s) => withTenant(this.db, { organizationId: s.orgId, userId: null }, (tx) => fn(tx, s)));
  }
  private async note(tx: TenantTx, s: { orgId: string; vendorId: string }, kind: string, detail: string) {
    await tx.$executeRaw`INSERT INTO vendor_activity (id, organization_id, vendor_id, actor_user_id, kind, detail) VALUES (${uuidv7()}::uuid, ${s.orgId}::uuid, ${s.vendorId}::uuid, NULL, ${kind}, ${("Vendor portal: " + detail).slice(0, 400)})`;
  }
  /** The vendor must not learn which answer scores well, or how much a question weighs. */
  private plain = (qs: Question[]) => qs.map(({ good: _g, goodMax: _m, weight: _w, ...q }) => q);

  async open(token: string) {
    return this.run(token, async (tx, s) => {
      const [v] = await tx.$queryRaw<{ name: string; org: string }[]>`SELECT v.name, o.name AS org FROM vendors v JOIN organizations o ON o.id = v.organization_id WHERE v.organization_id = ${s.orgId}::uuid AND v.id = ${s.vendorId}::uuid`;
      if (!v) throw new NotFoundError("This link is not valid any more.");
      const [asm, fnd, con, sub, evi] = await Promise.all([
        tx.$queryRaw<Row[]>`SELECT id, template_name, status, round, to_char(due_date,'YYYY-MM-DD') AS due, (due_date IS NOT NULL AND due_date < current_date AND status IN ('SENT','CHANGES_REQUESTED')) AS overdue FROM vendor_assessments WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND status <> 'DRAFT' ORDER BY created_at DESC LIMIT 50`,
        tx.$queryRaw<Row[]>`SELECT id, title, severity, status, action_plan, to_char(target_date,'YYYY-MM-DD') AS target, vendor_response FROM vendor_findings WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND status IN ('OPEN','IN_PROGRESS') ORDER BY array_position(ARRAY['CRITICAL','HIGH','MEDIUM','LOW','INFO'], severity) LIMIT 100`,
        tx.$queryRaw<Row[]>`SELECT kind, title, to_char(expires_at,'YYYY-MM-DD') AS ends, (expires_at - current_date)::int AS left FROM vendor_contracts WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND status = 'ACTIVE' ORDER BY expires_at NULLS LAST LIMIT 50`,
        tx.$queryRaw<Row[]>`SELECT id, name, service, country, status FROM vendor_subprocessors WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid ORDER BY name LIMIT 100`,
        tx.$queryRaw<Row[]>`SELECT id, kind, title, issuer, to_char(valid_until,'YYYY-MM-DD') AS valid_until, file_name, status, review_note FROM vendor_evidence WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid ORDER BY created_at DESC LIMIT 100`,
      ]);
      return {
        vendor: v.name, organization: v.org,
        assessments: asm.map((r) => ({ id: r.id, template: r.template_name, status: r.status, round: r.round, dueDate: r.due, overdue: r.overdue })),
        findings: fnd.map((r) => ({ id: r.id, title: r.title, severity: r.severity, status: r.status, actionPlan: r.action_plan, targetDate: r.target, response: r.vendor_response })),
        contracts: con.map((r) => ({ kind: r.kind, title: r.title, endsOn: r.ends, daysLeft: r.left })),
        subprocessors: sub.map((r) => ({ id: r.id, name: r.name, service: r.service, country: r.country, status: r.status })),
        evidence: evi.map((r) => ({ id: r.id, kind: r.kind, title: r.title, issuer: r.issuer, validUntil: r.valid_until, fileName: r.file_name, status: r.status, reviewNote: r.review_note })),
      };
    });
  }

  async assessment(token: string, id: string) {
    return this.run(token, async (tx, s) => {
      const [r] = await tx.$queryRaw<Row[]>`SELECT id, template_name, questions, answers, review, history, status, round, to_char(due_date,'YYYY-MM-DD') AS due FROM vendor_assessments WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND id = ${id}::uuid AND status <> 'DRAFT'`;
      if (!r) throw new NotFoundError("Assessment not found.");
      const open = r.status === "SENT" || r.status === "CHANGES_REQUESTED";
      const rv = (r.review ?? {}) as { comments?: Record<string, string>; note?: string };
      return { id: r.id, template: r.template_name, status: r.status, round: r.round, dueDate: r.due, editable: open, questions: this.plain(r.questions as Question[]), answers: r.answers, carried: open ? stillCarried((((r.history as { carried?: Record<string, { at: string; v: unknown }> }[]) ?? [])[0] ?? {}).carried, r.answers as Answers) : {}, reviewerNote: r.status === "CHANGES_REQUESTED" ? rv.note ?? "" : "", reviewerComments: r.status === "CHANGES_REQUESTED" ? rv.comments ?? {} : {} };
    });
  }

  /** Only evidence that belongs to this vendor can be attached to an answer. */
  private async ownEvidence(tx: TenantTx, s: { orgId: string; vendorId: string }, answers: Answers): Promise<Answers> {
    const ids = [...new Set(Object.values(answers).flatMap((a) => a.evidenceIds ?? []))]; if (!ids.length) return answers;
    const ok = new Set((await tx.$queryRaw<{ id: string }[]>`SELECT id FROM vendor_evidence WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND id = ANY(${ids}::uuid[])`).map((r) => r.id));
    for (const a of Object.values(answers)) if (a.evidenceIds) a.evidenceIds = a.evidenceIds.filter((x) => ok.has(x));
    return answers;
  }
  private async load(tx: TenantTx, s: { orgId: string; vendorId: string }, id: string) {
    const [r] = await tx.$queryRaw<Row[]>`SELECT id, template_name, questions, answers, status, round, history FROM vendor_assessments WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND id = ${id}::uuid AND status <> 'DRAFT' FOR UPDATE`;
    if (!r) throw new NotFoundError("Assessment not found.");
    if (r.status !== "SENT" && r.status !== "CHANGES_REQUESTED") throw new ConflictError("This assessment has been submitted and can't be changed now.");
    return r;
  }
  async save(token: string, id: string, input: unknown) {
    return this.run(token, async (tx, s) => {
      const r = await this.load(tx, s, id);
      const answers = await this.ownEvidence(tx, s, cleanAnswers(r.questions as Question[], input));
      await tx.$executeRaw`UPDATE vendor_assessments SET answers = ${JSON.stringify(answers)}::jsonb, updated_at = now() WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND id = ${id}::uuid`;
      return { saved: Object.keys(answers).length };
    });
  }
  async submit(token: string, id: string, input: unknown, by: string) {
    const name = by.trim(); if (!name) throw new BadRequestError("Enter your name so we know who answered.");
    return this.run(token, async (tx, s) => {
      const r = await this.load(tx, s, id);
      const qs = r.questions as Question[];
      const answers = await this.ownEvidence(tx, s, cleanAnswers(qs, input));
      const miss = missingAnswers(qs, answers);
      if (miss.length) throw new BadRequestError(`Please answer every required question (${miss.length} left).`);
      const score = scoreAssessment(qs, answers).score;
      const hist = [...(r.history as unknown[]), { at: new Date().toISOString(), event: "Submitted by vendor", round: r.round, by: name.slice(0, 120), score }];
      await tx.$executeRaw`UPDATE vendor_assessments SET answers = ${JSON.stringify(answers)}::jsonb, status = 'SUBMITTED', score = ${score}, history = ${JSON.stringify(hist)}::jsonb, submitted_by_name = ${name.slice(0, 120)}, submitted_at = now(), updated_at = now() WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND id = ${id}::uuid`;
      await this.note(tx, s, "assessment.submitted", `“${r.template_name}” submitted by ${name.slice(0, 60)}`);
      return { status: "SUBMITTED" };
    });
  }

  async respondFinding(token: string, id: string, text: string) {
    const t = text.trim(); if (!t) throw new BadRequestError("Write your response.");
    return this.run(token, async (tx, s) => {
      const n = await tx.$executeRaw`UPDATE vendor_findings SET vendor_response = ${t.slice(0, 2000)}, vendor_response_at = now(), updated_at = now() WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND id = ${id}::uuid AND status IN ('OPEN','IN_PROGRESS')`;
      if (!n) throw new NotFoundError("Finding not found.");
      await this.note(tx, s, "finding.response", "Vendor responded to a finding");
      return { ok: true };
    });
  }
  async addSubprocessor(token: string, i: { name: string; service?: string; country?: string }) {
    const name = i.name.trim(); if (!name) throw new BadRequestError("Enter the sub-processor's name.");
    return this.run(token, async (tx, s) => {
      const [dup] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM vendor_subprocessors WHERE vendor_id = ${s.vendorId}::uuid AND organization_id = ${s.orgId}::uuid AND lower(name) = lower(${name})`;
      if (dup) throw new ConflictError("That sub-processor is already listed.");
      await tx.$executeRaw`INSERT INTO vendor_subprocessors (id, organization_id, vendor_id, name, service, country, status, source) VALUES (${uuidv7()}::uuid, ${s.orgId}::uuid, ${s.vendorId}::uuid, ${name.slice(0, 120)}, ${(i.service ?? "").slice(0, 300)}, ${(i.country ?? "").slice(0, 60)}, 'PENDING', 'VENDOR')`;
      await this.note(tx, s, "subprocessor.added", `Vendor listed sub-processor ${name.slice(0, 80)}`);
      return { ok: true };
    });
  }
  async uploadEvidence(token: string, m: { kind: string; title: string; issuer?: string; validUntil?: string | null }, file: { name: string; data: Buffer }) {
    if (!(EVIDENCE_KINDS as readonly string[]).includes(m.kind)) throw new BadRequestError("Choose what kind of document this is.");
    if (!m.title.trim()) throw new BadRequestError("Give the document a title.");
    if (m.validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(m.validUntil)) throw new BadRequestError("Use a date like 2027-03-31.");
    const kind = sniffEvidence(file.data); if (!kind) throw new BadRequestError("Only PDF, PNG, JPG, DOCX and XLSX files are accepted.");
    const scan = await scanUpload(file.data, kind.ext, this.clam); if (!scan.ok) throw new BadRequestError(scan.reason ?? "The file was refused.");
    return this.run(token, async (tx, s) => {
      const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM vendor_evidence WHERE organization_id = ${s.orgId}::uuid AND vendor_id = ${s.vendorId}::uuid AND source = 'VENDOR' AND created_at > now() - interval '1 day'`;
      if ((c?.n ?? 0) >= 30) throw new ForbiddenError("That's enough uploads for today. Try again tomorrow.");
      const id = uuidv7(), name = `${file.name.replace(/[^A-Za-z0-9._ -]/g, "_").replace(/^\.+/, "").replace(/\.[^.]*$/, "").slice(0, 100) || "file"}.${kind.ext}`;
      await tx.$executeRaw`INSERT INTO vendor_evidence (id, organization_id, vendor_id, kind, title, issuer, valid_until, file_name, content_type, size_bytes, sha256, content, source, status, scan_engine, scan_note, scanned_at)
        VALUES (${id}::uuid, ${s.orgId}::uuid, ${s.vendorId}::uuid, ${m.kind}, ${m.title.trim().slice(0, 200)}, ${(m.issuer ?? "").trim().slice(0, 120)}, ${m.validUntil ?? null}::date, ${name}, ${kind.type}, ${file.data.length}, ${createHash("sha256").update(file.data).digest("hex")}, ${file.data}, 'VENDOR', 'PENDING_REVIEW', ${scan.engine}, ${scan.note}, now())`;
      await this.note(tx, s, "evidence.uploaded", `Vendor uploaded ${m.title.trim().slice(0, 100)}`);
      return { id };
    });
  }
}
