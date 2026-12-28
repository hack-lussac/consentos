import { createHash, randomBytes } from "node:crypto";
import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import type { EmailSender } from "../notifications/index.js";
import type { OrgContext } from "../permissions/index.js";
import { BUILT_IN, missingAnswers, scoreAssessment, severityFor, validateQuestions, type Answers, type Question } from "./assessment.js";
import { carryOver } from "./carry-over.js";
import { buildXlsx, sniffEvidence, type Cell } from "./xlsx.js";
import { scanUpload, type ClamOptions } from "./scan.js";
import type { Actor } from "./vendor.service.js";

const DAY = 86_400_000;
const SYSTEM: Actor = { userId: null };
const hash = (t: string) => createHash("sha256").update(t).digest();
export const EVIDENCE_KINDS = ["CERTIFICATE", "AUDIT_REPORT", "POLICY", "CONTRACT", "OTHER"] as const;

const week = (d: Date) => { const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y = t.getUTCFullYear(); return `${y}-W${String(Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / DAY + 1) / 7)).padStart(2, "0")}`; };
const safeName = (n: string) => n.replace(/[^A-Za-z0-9._ -]/g, "_").replace(/^\.+/, "").slice(0, 120) || "file";

export interface Alert { kind: string; severity: "HIGH" | "MEDIUM" | "LOW"; vendorId: string; vendor: string; ref: string; title: string; detail: string; date: string | null }
type Row = Record<string, unknown>;
type Rows = { id: string; vendor_id: string; vendor: string; [k: string]: unknown }[];

/** Staff side of the vendor portal: portal links, evidence files, assessments, alerts and the Excel report. */
export class VendorPortalService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly o: { email?: EmailSender; publicWebUrl?: string; clam?: ClamOptions; warn?: (m: string, e: unknown) => void } = {}) {}
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  private async note(tx: TenantTx, orgId: string, a: Actor, vendorId: string, kind: string, detail: string, actorType: "user" | "system" = a.userId ? "user" : "system") {
    await tx.$executeRaw`INSERT INTO vendor_activity (id, organization_id, vendor_id, actor_user_id, kind, detail) VALUES (${uuidv7()}::uuid, ${orgId}::uuid, ${vendorId}::uuid, ${a.userId}::uuid, ${kind}, ${detail.slice(0, 400)})`;
    await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType, requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action: `vendor.${kind}`, resourceType: "vendor", resourceId: vendorId, metadata: { detail: detail.slice(0, 200) } });
  }
  private async vendor(tx: TenantTx, orgId: string, id: string) {
    const [v] = await tx.$queryRaw<{ id: string; name: string; contact_email: string }[]>`SELECT id, name, contact_email::text AS contact_email FROM vendors WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
    if (!v) throw new NotFoundError("Vendor not found.");
    return v;
  }
  private link(token: string) { return this.o.publicWebUrl ? `${this.o.publicWebUrl.replace(/\/+$/, "")}/vendor-portal/${token}` : ""; }

  // ---------- portal links
  async links(ctx: OrgContext, a: Actor, vendorId: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      await this.vendor(tx, ctx.orgId, vendorId);
      const rows = await tx.$queryRaw<Row[]>`SELECT id, sent_to, expires_at, revoked_at, last_used_at, created_at FROM vendor_portal_links WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid ORDER BY created_at DESC LIMIT 20`;
      return { data: rows.map((r) => ({ id: r.id, sentTo: r.sent_to, expiresAt: r.expires_at, revokedAt: r.revoked_at, lastUsedAt: r.last_used_at, createdAt: r.created_at, live: !r.revoked_at && (r.expires_at as Date) > new Date() })) };
    });
  }
  async createLink(ctx: OrgContext, a: Actor, vendorId: string, to: string, days: number) {
    const email = to.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestError("Enter a valid email address, or leave it empty to copy the link.");
    const token = randomBytes(32).toString("base64url"), id = uuidv7();
    const r = await this.tx(ctx.orgId, a, async (tx) => {
      const v = await this.vendor(tx, ctx.orgId, vendorId);
      const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${ctx.orgId}::uuid`;
      await tx.$executeRaw`INSERT INTO vendor_portal_links (id, organization_id, vendor_id, token_hash, sent_to, expires_at, created_by) VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${vendorId}::uuid, ${hash(token)}, ${email}, now() + (${days} || ' days')::interval, ${a.userId}::uuid)`;
      await this.note(tx, ctx.orgId, a, vendorId, "portal.link_created", email ? `Portal link sent to ${email}` : "Portal link created");
      return { vendor: v.name, org: org?.name ?? "your customer" };
    });
    const url = this.link(token); let emailed = false;
    if (email && this.o.email && url) {
      try { await this.o.email.send({ template: "breach_notice", to: email, data: { name: r.vendor, orgName: r.org, subject: `${r.org} has opened a secure vendor portal for you`, body: [`${r.org} uses a secure portal to share security and privacy requests with ${r.vendor}.`, "", "In the portal you can answer assessments, upload certificates and reports, respond to findings and list your sub-processors.", "", `Open the portal: ${url}`, "", `The link works for ${days} days. Please don't forward it: anyone who has it can act for ${r.vendor}.`].join("\n") } }); emailed = true; } catch (e) { this.o.warn?.("vendor portal email failed", e); }
    }
    return { id, url: url || `/vendor-portal/${token}`, emailed, expiresInDays: days };
  }
  async revokeLink(ctx: OrgContext, a: Actor, vendorId: string, linkId: string) {
    await this.tx(ctx.orgId, a, async (tx) => {
      const n = await tx.$executeRaw`UPDATE vendor_portal_links SET revoked_at = now() WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND id = ${linkId}::uuid AND revoked_at IS NULL`;
      if (!n) throw new NotFoundError("Link not found or already revoked.");
      await this.note(tx, ctx.orgId, a, vendorId, "portal.link_revoked", "Portal link revoked");
    });
  }

  // ---------- evidence
  private evView = (r: Row) => ({ id: r.id, kind: r.kind, title: r.title, issuer: r.issuer, validUntil: r.valid_until, fileName: r.file_name, contentType: r.content_type, size: r.size_bytes, sha256: r.sha256, url: r.url, hasFile: r.has_file, scanEngine: r.scan_engine, scanNote: r.scan_note, source: r.source, status: r.status, reviewNote: r.review_note, reviewedAt: r.reviewed_at, createdAt: r.created_at, daysLeft: r.days_left });
  private evSelect(tx: TenantTx, orgId: string, vendorId: string | null) {
    return tx.$queryRaw<Row[]>`SELECT id, vendor_id, kind, title, issuer, to_char(valid_until, 'YYYY-MM-DD') AS valid_until, (valid_until - current_date)::int AS days_left, file_name, content_type, size_bytes, sha256, url, (content IS NOT NULL) AS has_file, scan_engine, scan_note, source, status, review_note, reviewed_at, created_at
      FROM vendor_evidence WHERE organization_id = ${orgId}::uuid AND (${vendorId}::uuid IS NULL OR vendor_id = ${vendorId}::uuid) ORDER BY created_at DESC LIMIT 300`;
  }
  async evidence(ctx: OrgContext, a: Actor, vendorId: string) { return this.tx(ctx.orgId, a, async (tx) => { await this.vendor(tx, ctx.orgId, vendorId); return { data: (await this.evSelect(tx, ctx.orgId, vendorId)).map(this.evView) }; }); }
  private async insertEvidence(tx: TenantTx, orgId: string, vendorId: string, by: string | null, source: "STAFF" | "VENDOR", m: { kind: string; title: string; issuer?: string; validUntil?: string | null; url?: string }, file?: { name: string; data: Buffer }) {
    if (!(EVIDENCE_KINDS as readonly string[]).includes(m.kind)) throw new BadRequestError("Choose what kind of evidence this is.");
    const title = m.title.trim(); if (!title) throw new BadRequestError("Give the evidence a title.");
    const url = (m.url ?? "").trim();
    if (url && !/^https:\/\/[^\s]+$/i.test(url)) throw new BadRequestError("Links must start with https://");
    if (!file && !url) throw new BadRequestError("Attach a file (PDF, PNG, JPG, DOCX or XLSX) or paste an https:// link.");
    let kind: ReturnType<typeof sniffEvidence> = null; let scan: Awaited<ReturnType<typeof scanUpload>> | null = null;
    if (file) {
      if (!file.data.length) throw new BadRequestError("That file is empty.");
      kind = sniffEvidence(file.data);
      if (!kind) throw new BadRequestError("Only PDF, PNG, JPG, DOCX and XLSX files are accepted. The file's contents didn't match one of those.");
      scan = await scanUpload(file.data, kind.ext, this.o.clam);
      if (!scan.ok) throw new BadRequestError(scan.reason ?? "The file was refused.");
    }
    if (m.validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(m.validUntil)) throw new BadRequestError("Use a date like 2027-03-31.");
    const id = uuidv7(), name = file ? `${safeName(file.name).replace(/\.[^.]*$/, "")}.${kind!.ext}` : "";
    await tx.$executeRaw`INSERT INTO vendor_evidence (id, organization_id, vendor_id, kind, title, issuer, valid_until, file_name, content_type, size_bytes, sha256, content, url, source, status, added_by, scan_engine, scan_note, scanned_at)
      VALUES (${id}::uuid, ${orgId}::uuid, ${vendorId}::uuid, ${m.kind}, ${title.slice(0, 200)}, ${(m.issuer ?? "").trim().slice(0, 120)}, ${m.validUntil ?? null}::date, ${name}, ${kind?.type ?? ""}, ${file?.data.length ?? 0},
        ${file ? createHash("sha256").update(file.data).digest("hex") : ""}, ${file?.data ?? null}, ${url}, ${source}, ${source === "STAFF" ? "ACCEPTED" : "PENDING_REVIEW"}, ${by}::uuid, ${scan?.engine ?? ""}, ${scan?.note ?? ""}, ${scan ? new Date() : null})`;
    return { id, name, size: file?.data.length ?? 0 };
  }
  async addEvidence(ctx: OrgContext, a: Actor, vendorId: string, m: { kind: string; title: string; issuer?: string; validUntil?: string | null; url?: string }, file?: { name: string; data: Buffer }) {
    return this.tx(ctx.orgId, a, async (tx) => {
      await this.vendor(tx, ctx.orgId, vendorId);
      const r = await this.insertEvidence(tx, ctx.orgId, vendorId, a.userId, "STAFF", m, file);
      await this.note(tx, ctx.orgId, a, vendorId, "evidence.added", `Evidence added: ${m.title.trim().slice(0, 120)}`);
      return r;
    });
  }
  async downloadEvidence(ctx: OrgContext, a: Actor, vendorId: string, eid: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const [r] = await tx.$queryRaw<{ file_name: string; content: Buffer | null; url: string }[]>`SELECT file_name, content, url FROM vendor_evidence WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND id = ${eid}::uuid`;
      if (!r || !r.content) throw new NotFoundError("That evidence has no file.");
      return { name: r.file_name, data: Buffer.from(r.content) };
    });
  }
  async reviewEvidence(ctx: OrgContext, a: Actor, vendorId: string, eid: string, decision: "ACCEPTED" | "REJECTED", note: string) {
    await this.tx(ctx.orgId, a, async (tx) => {
      const n = await tx.$executeRaw`UPDATE vendor_evidence SET status = ${decision}, reviewed_by = ${a.userId}::uuid, reviewed_at = now(), review_note = ${note.slice(0, 1000)} WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND id = ${eid}::uuid`;
      if (!n) throw new NotFoundError("Evidence not found.");
      await this.note(tx, ctx.orgId, a, vendorId, "evidence.reviewed", `Evidence ${decision === "ACCEPTED" ? "accepted" : "rejected"}`);
    });
  }
  async deleteEvidence(ctx: OrgContext, a: Actor, vendorId: string, eid: string) {
    await this.tx(ctx.orgId, a, async (tx) => {
      const n = await tx.$executeRaw`DELETE FROM vendor_evidence WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND id = ${eid}::uuid`;
      if (!n) throw new NotFoundError("Evidence not found.");
      await this.note(tx, ctx.orgId, a, vendorId, "evidence.deleted", "Evidence removed");
    });
  }

  // ---------- assessment templates
  async templates(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`SELECT id, name, description, questions FROM vendor_assessment_templates WHERE organization_id = ${ctx.orgId}::uuid ORDER BY name`;
      return { data: [...BUILT_IN.map((t) => ({ id: null, builtIn: true, name: t.name, description: t.description, count: t.questions.length, questions: t.questions })), ...rows.map((r) => ({ id: r.id, builtIn: false, name: r.name, description: r.description, count: (r.questions as Question[]).length, questions: r.questions }))] };
    });
  }
  async saveTemplate(ctx: OrgContext, a: Actor, i: { name: string; description?: string; questions: unknown }) {
    const name = i.name.trim(); if (!name) throw new BadRequestError("Name the template.");
    if (BUILT_IN.some((t) => t.name.toLowerCase() === name.toLowerCase())) throw new ConflictError("That name is used by a built-in template. Pick another.");
    let qs: Question[]; try { qs = validateQuestions(i.questions); } catch (e) { throw new BadRequestError((e as Error).message); }
    const id = uuidv7();
    return this.tx(ctx.orgId, a, async (tx) => {
      try {
        await tx.$executeRaw`INSERT INTO vendor_assessment_templates (id, organization_id, name, description, questions, created_by) VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${name.slice(0, 120)}, ${(i.description ?? "").slice(0, 500)}, ${JSON.stringify(qs)}::jsonb, ${a.userId}::uuid)
          ON CONFLICT (organization_id, lower(name)) DO UPDATE SET description = EXCLUDED.description, questions = EXCLUDED.questions, updated_at = now()`;
      } catch (e) { throw new BadRequestError(`Could not save the template: ${(e as Error).message.slice(0, 120)}`); }
      return { name, count: qs.length };
    });
  }
  async deleteTemplate(ctx: OrgContext, a: Actor, id: string) {
    await this.tx(ctx.orgId, a, async (tx) => { const n = await tx.$executeRaw`DELETE FROM vendor_assessment_templates WHERE organization_id = ${ctx.orgId}::uuid AND id = ${id}::uuid`; if (!n) throw new NotFoundError("Template not found."); });
  }

  // ---------- assessments
  private asView = (r: Row, withAnswers = false) => ({ id: r.id, vendorId: r.vendor_id, template: r.template_name, status: r.status, round: r.round, dueDate: r.due_date, score: r.score, submittedBy: r.submitted_by_name, submittedAt: r.submitted_at, createdAt: r.created_at, overdue: r.overdue, count: (r.questions as Question[]).length,
    ...(withAnswers ? { questions: r.questions, answers: r.answers, review: r.review, history: r.history } : {}) });
  private asSelect(tx: TenantTx, orgId: string, vendorId: string | null, id: string | null) {
    return tx.$queryRaw<Row[]>`SELECT id, vendor_id, template_name, questions, answers, review, status, round, to_char(due_date, 'YYYY-MM-DD') AS due_date, score, history, submitted_by_name, submitted_at, created_at,
        (due_date IS NOT NULL AND due_date < current_date AND status IN ('SENT', 'CHANGES_REQUESTED')) AS overdue
      FROM vendor_assessments WHERE organization_id = ${orgId}::uuid AND (${vendorId}::uuid IS NULL OR vendor_id = ${vendorId}::uuid) AND (${id}::uuid IS NULL OR id = ${id}::uuid) ORDER BY created_at DESC LIMIT 200`;
  }
  async assessments(ctx: OrgContext, a: Actor, vendorId: string) { return this.tx(ctx.orgId, a, async (tx) => { await this.vendor(tx, ctx.orgId, vendorId); return { data: (await this.asSelect(tx, ctx.orgId, vendorId, null)).map((r) => this.asView(r)) }; }); }
  async assessment(ctx: OrgContext, a: Actor, vendorId: string, id: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const [r] = await this.asSelect(tx, ctx.orgId, vendorId, id); if (!r) throw new NotFoundError("Assessment not found.");
      const qs = r.questions as Question[], answers = r.answers as Answers;
      const sc = scoreAssessment(qs, answers);
      const ids = [...new Set(Object.values(answers).flatMap((x) => x.evidenceIds ?? []))];
      const ev = ids.length ? (await tx.$queryRaw<Row[]>`SELECT id, title, kind, file_name, status, to_char(valid_until, 'YYYY-MM-DD') AS valid_until FROM vendor_evidence WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND id = ANY(${ids}::uuid[])`) : [];
      return { ...this.asView(r, true), result: sc, missing: missingAnswers(qs, answers), evidence: ev.map((e) => ({ id: e.id, title: e.title, kind: e.kind, fileName: e.file_name, status: e.status, validUntil: e.valid_until })) };
    });
  }
  async createAssessment(ctx: OrgContext, a: Actor, vendorId: string, i: { template: string; dueDays: number; reuse?: boolean }) {
    const id = uuidv7();
    return this.tx(ctx.orgId, a, async (tx) => {
      await this.vendor(tx, ctx.orgId, vendorId);
      const built = BUILT_IN.find((t) => t.name === i.template);
      let qs: Question[];
      if (built) qs = built.questions;
      else {
        const [t] = await tx.$queryRaw<{ questions: Question[] }[]>`SELECT questions FROM vendor_assessment_templates WHERE organization_id = ${ctx.orgId}::uuid AND lower(name) = lower(${i.template})`;
        if (!t) throw new NotFoundError("Template not found."); qs = t.questions;
      }
      let pre: ReturnType<typeof carryOver> | null = null;
      if (i.reuse) {
        const rows = await tx.$queryRaw<{ id: string; questions: Question[]; answers: Answers; at: string }[]>`SELECT id, questions, answers, to_char(submitted_at, 'YYYY-MM-DD') AS at FROM vendor_assessments
          WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND submitted_at IS NOT NULL AND status IN ('SUBMITTED', 'APPROVED', 'CHANGES_REQUESTED') ORDER BY submitted_at DESC LIMIT 5`;
        if (rows.length) {
          const ev = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM vendor_evidence WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND status <> 'REJECTED' AND (valid_until IS NULL OR valid_until >= current_date)`;
          pre = carryOver(qs, rows, new Set(ev.map((e) => e.id)));
        }
      }
      const hist = [{ at: new Date().toISOString(), event: pre?.count ? `Sent to vendor with ${pre.count} earlier answers filled in` : "Sent to vendor", round: 1, ...(pre?.count ? { carried: pre.carried } : {}) }];
      await tx.$executeRaw`INSERT INTO vendor_assessments (id, organization_id, vendor_id, template_name, questions, answers, status, due_date, history, created_by)
        VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${vendorId}::uuid, ${i.template.slice(0, 120)}, ${JSON.stringify(qs)}::jsonb, ${JSON.stringify(pre?.answers ?? {})}::jsonb, 'SENT', current_date + ${i.dueDays}::int, ${JSON.stringify(hist)}::jsonb, ${a.userId}::uuid)`;
      await this.note(tx, ctx.orgId, a, vendorId, "assessment.sent", `Assessment “${i.template}” sent`);
      return { id, carried: pre?.count ?? 0 };
    });
  }
  async reviewAssessment(ctx: OrgContext, a: Actor, vendorId: string, id: string, i: { decision: "APPROVED" | "REJECTED" | "CHANGES_REQUESTED"; comments: Record<string, string>; note: string }) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const [r] = await this.asSelect(tx, ctx.orgId, vendorId, id); if (!r) throw new NotFoundError("Assessment not found.");
      if (r.status !== "SUBMITTED") throw new ConflictError("Only a submitted assessment can be reviewed.");
      const qs = r.questions as Question[], known = new Set(qs.map((q) => q.id));
      const comments = Object.fromEntries(Object.entries(i.comments ?? {}).filter(([k, v]) => known.has(k) && typeof v === "string" && v.trim()).map(([k, v]) => [k, v.trim().slice(0, 600)]));
      if (i.decision === "CHANGES_REQUESTED" && !Object.keys(comments).length && !i.note.trim()) throw new BadRequestError("Say what the vendor needs to change, on a question or in the note.");
      const hist = [...(r.history as unknown[]), { at: new Date().toISOString(), event: i.decision, round: r.round, by: a.userId, note: i.note.slice(0, 500) }];
      const round = i.decision === "CHANGES_REQUESTED" ? (r.round as number) + 1 : r.round;
      await tx.$executeRaw`UPDATE vendor_assessments SET status = ${i.decision}, review = ${JSON.stringify({ comments, note: i.note.slice(0, 1000) })}::jsonb, history = ${JSON.stringify(hist)}::jsonb, round = ${round}, reviewed_by = ${a.userId}::uuid, reviewed_at = now(), updated_at = now() WHERE organization_id = ${ctx.orgId}::uuid AND id = ${id}::uuid`;
      await this.note(tx, ctx.orgId, a, vendorId, "assessment.reviewed", `Assessment “${r.template_name}” ${i.decision.toLowerCase().replace("_", " ")}`);
      return { status: i.decision };
    });
  }
  /** Turns every weak answer into a finding on the vendor, once (it won't duplicate one that is already open). */
  async findingsFromAssessment(ctx: OrgContext, a: Actor, vendorId: string, id: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const [r] = await this.asSelect(tx, ctx.orgId, vendorId, id); if (!r) throw new NotFoundError("Assessment not found.");
      if (r.status === "SENT" || r.status === "CHANGES_REQUESTED") throw new ConflictError("Wait until the vendor has submitted.");
      const gaps = scoreAssessment(r.questions as Question[], r.answers as Answers).gaps.filter((g) => g.verdict === "bad" || g.weight >= 4);
      let made = 0;
      for (const g of gaps) {
        const title = `${r.template_name}: ${g.text}`.slice(0, 200);
        const [dup] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM vendor_findings WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND title = ${title} AND status IN ('OPEN', 'IN_PROGRESS')`;
        if (dup) continue;
        const why = `${g.verdict === "bad" ? "Answered" : "Only partly met:"} ${g.answer || "no answer"}${g.ref ? ` (${g.ref})` : ""}${g.kind ? `, ${g.kind}` : ""}.`;
        await tx.$executeRaw`INSERT INTO vendor_findings (id, organization_id, vendor_id, title, severity, root_cause, created_by) VALUES (${uuidv7()}::uuid, ${ctx.orgId}::uuid, ${vendorId}::uuid, ${title}, ${severityFor(g.weight)}, ${why.slice(0, 1000)}, ${a.userId}::uuid)`;
        made++;
      }
      if (made) await this.note(tx, ctx.orgId, a, vendorId, "assessment.findings", `${made} finding${made === 1 ? "" : "s"} created from “${r.template_name}”`);
      return { created: made };
    });
  }

  // ---------- alerts: counted from live records, never stored
  private async alertList(tx: TenantTx, orgId: string): Promise<Alert[]> {
    const q = <T>(s: Promise<T>) => s;
    const [contracts, findings, subs, approvals, evidence, asm, pendingEv] = await Promise.all([
      q(tx.$queryRaw<Rows>`SELECT c.id, c.vendor_id, v.name AS vendor, c.title, to_char(c.expires_at,'YYYY-MM-DD') AS d, (c.expires_at - current_date)::int AS left FROM vendor_contracts c JOIN vendors v ON v.id = c.vendor_id WHERE c.organization_id = ${orgId}::uuid AND c.status = 'ACTIVE' AND c.expires_at IS NOT NULL AND c.expires_at <= current_date + 30 AND v.status <> 'OFFBOARDED'`),
      q(tx.$queryRaw<Rows>`SELECT f.id, f.vendor_id, v.name AS vendor, f.title, f.severity, to_char(f.target_date,'YYYY-MM-DD') AS d, (f.target_date IS NOT NULL AND f.target_date < current_date) AS late FROM vendor_findings f JOIN vendors v ON v.id = f.vendor_id WHERE f.organization_id = ${orgId}::uuid AND f.status IN ('OPEN','IN_PROGRESS') AND ((f.target_date IS NOT NULL AND f.target_date < current_date) OR f.severity = 'CRITICAL') AND v.status <> 'OFFBOARDED'`),
      q(tx.$queryRaw<Rows>`SELECT s.id, s.vendor_id, v.name AS vendor, s.name, s.source FROM vendor_subprocessors s JOIN vendors v ON v.id = s.vendor_id WHERE s.organization_id = ${orgId}::uuid AND s.status = 'PENDING'`),
      q(tx.$queryRaw<Rows>`SELECT a.id, a.vendor_id, v.name AS vendor, a.step FROM vendor_approvals a JOIN vendors v ON v.id = a.vendor_id WHERE a.organization_id = ${orgId}::uuid AND a.status = 'PENDING'`),
      q(tx.$queryRaw<Rows>`SELECT e.id, e.vendor_id, v.name AS vendor, e.title, to_char(e.valid_until,'YYYY-MM-DD') AS d, (e.valid_until - current_date)::int AS left FROM vendor_evidence e JOIN vendors v ON v.id = e.vendor_id WHERE e.organization_id = ${orgId}::uuid AND e.status = 'ACCEPTED' AND e.valid_until IS NOT NULL AND e.valid_until <= current_date + 30 AND v.status <> 'OFFBOARDED'`),
      q(tx.$queryRaw<Rows>`SELECT a.id, a.vendor_id, v.name AS vendor, a.template_name, a.status, to_char(a.due_date,'YYYY-MM-DD') AS d FROM vendor_assessments a JOIN vendors v ON v.id = a.vendor_id WHERE a.organization_id = ${orgId}::uuid AND (a.status = 'SUBMITTED' OR (a.status IN ('SENT','CHANGES_REQUESTED') AND a.due_date IS NOT NULL AND a.due_date < current_date))`),
      q(tx.$queryRaw<Rows>`SELECT e.id, e.vendor_id, v.name AS vendor, e.title FROM vendor_evidence e JOIN vendors v ON v.id = e.vendor_id WHERE e.organization_id = ${orgId}::uuid AND e.status = 'PENDING_REVIEW'`),
    ]);
    const out: Alert[] = [];
    for (const c of contracts) { const l = c.left as number; out.push({ kind: l < 0 ? "contract_expired" : "contract_expiring", severity: l < 0 || l <= 7 ? "HIGH" : "MEDIUM", vendorId: c.vendor_id, vendor: c.vendor, ref: c.id, title: l < 0 ? `Contract expired: ${c.title}` : `Contract ends in ${l} day${l === 1 ? "" : "s"}: ${c.title}`, detail: `Ends ${c.d}`, date: c.d as string }); }
    for (const f of findings) out.push({ kind: f.late ? "finding_overdue" : "finding_critical", severity: f.severity === "CRITICAL" || f.severity === "HIGH" ? "HIGH" : "MEDIUM", vendorId: f.vendor_id, vendor: f.vendor, ref: f.id, title: `${f.late ? "Overdue" : "Critical"} finding: ${f.title}`, detail: f.d ? `Target date ${f.d}` : "No target date", date: (f.d as string) ?? null });
    for (const s of subs) out.push({ kind: "subprocessor_pending", severity: "MEDIUM", vendorId: s.vendor_id, vendor: s.vendor, ref: s.id, title: `Sub-processor awaiting a decision: ${s.name}`, detail: s.source === "VENDOR" ? "Added by the vendor in the portal" : "", date: null });
    for (const p of approvals) out.push({ kind: "approval_pending", severity: "MEDIUM", vendorId: p.vendor_id, vendor: p.vendor, ref: p.id, title: `${String(p.step).charAt(0)}${String(p.step).slice(1).toLowerCase()} approval is waiting`, detail: "", date: null });
    for (const e of evidence) { const l = e.left as number; out.push({ kind: l < 0 ? "evidence_expired" : "evidence_expiring", severity: l < 0 || l <= 7 ? "HIGH" : "MEDIUM", vendorId: e.vendor_id, vendor: e.vendor, ref: e.id, title: l < 0 ? `Evidence expired: ${e.title}` : `Evidence expires in ${l} day${l === 1 ? "" : "s"}: ${e.title}`, detail: `Valid until ${e.d}`, date: e.d as string }); }
    for (const s of asm) out.push({ kind: s.status === "SUBMITTED" ? "assessment_review" : "assessment_overdue", severity: s.status === "SUBMITTED" ? "MEDIUM" : "HIGH", vendorId: s.vendor_id, vendor: s.vendor, ref: s.id, title: s.status === "SUBMITTED" ? `Assessment waiting for your review: ${s.template_name}` : `Assessment is overdue: ${s.template_name}`, detail: s.d ? `Due ${s.d}` : "", date: (s.d as string) ?? null });
    for (const e of pendingEv) out.push({ kind: "evidence_review", severity: "LOW", vendorId: e.vendor_id, vendor: e.vendor, ref: e.id, title: `Evidence uploaded by a vendor: ${e.title}`, detail: "Needs accepting or rejecting", date: null });
    const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 }; return out.sort((x, y) => rank[x.severity] - rank[y.severity]);
  }
  async alerts(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => { const data = await this.alertList(tx, ctx.orgId); return { total: data.length, high: data.filter((x) => x.severity === "HIGH").length, data }; });
  }

  /** One Excel workbook: register, findings, contracts, sub-processors, evidence, assessments and open alerts. */
  async workbook(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const vs = await tx.$queryRaw<Row[]>`SELECT v.name, v.role, v.country, v.status, v.criticality, v.onboarding_status, v.agreement_status, v.security_review, to_char(v.last_reviewed_at,'YYYY-MM-DD') AS reviewed, v.contact_email::text AS contact FROM vendors v WHERE v.organization_id = ${ctx.orgId}::uuid ORDER BY v.name`;
      const fs = await tx.$queryRaw<Row[]>`SELECT v.name AS vendor, f.title, f.severity, f.status, to_char(f.target_date,'YYYY-MM-DD') AS target, f.vendor_response FROM vendor_findings f JOIN vendors v ON v.id = f.vendor_id WHERE f.organization_id = ${ctx.orgId}::uuid ORDER BY v.name, array_position(ARRAY['CRITICAL','HIGH','MEDIUM','LOW','INFO'], f.severity)`;
      const cs = await tx.$queryRaw<Row[]>`SELECT v.name AS vendor, c.kind, c.title, c.status, to_char(c.expires_at,'YYYY-MM-DD') AS ends, c.has_data_clause, c.has_audit_right, c.breach_notice_hours FROM vendor_contracts c JOIN vendors v ON v.id = c.vendor_id WHERE c.organization_id = ${ctx.orgId}::uuid ORDER BY v.name`;
      const ss = await tx.$queryRaw<Row[]>`SELECT v.name AS vendor, s.name, s.service, s.country, s.status, s.source FROM vendor_subprocessors s JOIN vendors v ON v.id = s.vendor_id WHERE s.organization_id = ${ctx.orgId}::uuid ORDER BY v.name`;
      const es = await tx.$queryRaw<Row[]>`SELECT v.name AS vendor, e.kind, e.title, e.issuer, to_char(e.valid_until,'YYYY-MM-DD') AS valid_until, e.status, e.source, e.file_name, e.sha256 FROM vendor_evidence e JOIN vendors v ON v.id = e.vendor_id WHERE e.organization_id = ${ctx.orgId}::uuid ORDER BY v.name`;
      const as = await tx.$queryRaw<Row[]>`SELECT v.name AS vendor, a.template_name, a.status, a.round, a.score, to_char(a.due_date,'YYYY-MM-DD') AS due, to_char(a.submitted_at,'YYYY-MM-DD') AS submitted FROM vendor_assessments a JOIN vendors v ON v.id = a.vendor_id WHERE a.organization_id = ${ctx.orgId}::uuid ORDER BY v.name, a.created_at DESC`;
      const al = await this.alertList(tx, ctx.orgId);
      const t = (head: string[], rows: Cell[][]): Cell[][] => [head, ...rows];
      const yn = (x: unknown) => (x ? "Yes" : "No");
      return buildXlsx([
        { name: "Vendors", rows: t(["Vendor", "Role", "Country", "Status", "Criticality", "Onboarding", "Agreement", "Security review", "Last reviewed", "Contact"], vs.map((r) => [r.name, r.role, r.country, r.status, r.criticality, r.onboarding_status, r.agreement_status, r.security_review, r.reviewed, r.contact] as Cell[])) },
        { name: "Findings", rows: t(["Vendor", "Finding", "Severity", "Status", "Target date", "Vendor response"], fs.map((r) => [r.vendor, r.title, r.severity, r.status, r.target, r.vendor_response] as Cell[])) },
        { name: "Contracts", rows: t(["Vendor", "Type", "Title", "Status", "Ends", "Data clause", "Audit right", "Breach notice (hours)"], cs.map((r) => [r.vendor, r.kind, r.title, r.status, r.ends, yn(r.has_data_clause), yn(r.has_audit_right), r.breach_notice_hours] as Cell[])) },
        { name: "Sub-processors", rows: t(["Vendor", "Sub-processor", "Service", "Country", "Decision", "Added by"], ss.map((r) => [r.vendor, r.name, r.service, r.country, r.status, r.source === "VENDOR" ? "Vendor" : "Staff"] as Cell[])) },
        { name: "Evidence", rows: t(["Vendor", "Kind", "Title", "Issuer", "Valid until", "Status", "Source", "File", "SHA-256"], es.map((r) => [r.vendor, r.kind, r.title, r.issuer, r.valid_until, r.status, r.source, r.file_name, r.sha256] as Cell[])) },
        { name: "Assessments", rows: t(["Vendor", "Template", "Status", "Round", "Score", "Due", "Submitted"], as.map((r) => [r.vendor, r.template_name, r.status, r.round, r.score, r.due, r.submitted] as Cell[])) },
        { name: "Alerts", rows: t(["Priority", "Vendor", "Alert", "Detail"], al.map((x) => [x.severity, x.vendor, x.title, x.detail])) },
      ]);
    });
  }

  /** Background worker: emails the compliance managers about high-priority alerts, once per item per week. */
  async digest(now = new Date()): Promise<{ organizations: number; emails: number }> {
    if (!this.o.email) return { organizations: 0, emails: 0 };
    const orgs = await this.db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM vendor_alert_organization_ids()`;
    let emails = 0; const bucket = week(now);
    for (const { organization_id: orgId } of orgs) {
      try {
        const ctx = await this.tx(orgId, SYSTEM, async (tx) => {
          const all = (await this.alertList(tx, orgId)).filter((x) => x.severity === "HIGH");
          const seen = new Set((await tx.$queryRaw<{ k: string }[]>`SELECT kind || ':' || ref AS k FROM vendor_alert_log WHERE organization_id = ${orgId}::uuid AND bucket = ${bucket}`).map((r) => r.k));
          const fresh = all.filter((x) => !seen.has(`${x.kind}:${x.ref}`));
          const managers = fresh.length ? await tx.$queryRaw<{ email: string; name: string }[]>`
            SELECT DISTINCT u.email::text AS email, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
             WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage' LIMIT 25` : [];
          const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
          return { fresh, managers, org: org?.name ?? "your organization" };
        });
        if (!ctx.fresh.length || !ctx.managers.length) continue;
        const url = this.o.publicWebUrl ? `${this.o.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/vendor-risk` : "";
        const lines = ctx.fresh.slice(0, 25).map((x) => `- ${x.vendor}: ${x.title}${x.detail ? ` (${x.detail})` : ""}`);
        let sent = 0;
        for (const m of ctx.managers) {
          const body = [`These vendor items at ${ctx.org} need attention:`, "", ...lines, ctx.fresh.length > 25 ? `And ${ctx.fresh.length - 25} more.` : "", "", url ? `Open vendor risk: ${url}` : ""].filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
          try { await this.o.email.send({ template: "breach_notice", to: m.email, data: { name: m.name, orgName: ctx.org, subject: `Vendor risk: ${ctx.fresh.length} item${ctx.fresh.length === 1 ? "" : "s"} ${ctx.fresh.length === 1 ? "needs" : "need"} attention`, body } }); sent++; emails++; } catch (e) { this.o.warn?.("vendor alert email failed", e); }
        }
        if (sent) await this.tx(orgId, SYSTEM, async (tx) => { for (const x of ctx.fresh) await tx.$executeRaw`INSERT INTO vendor_alert_log (id, organization_id, kind, ref, bucket) VALUES (${uuidv7()}::uuid, ${orgId}::uuid, ${x.kind}, ${x.ref}, ${bucket}) ON CONFLICT DO NOTHING`; });
      } catch (e) { this.o.warn?.("vendor alerts failed", e); }
    }
    return { organizations: orgs.length, emails };
  }
}
