import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/audit.service.js";
import type { EmailSender } from "../notifications/index.js";
import { DpdpBase, DpdpService, type Actor } from "./dpdp.service.js";
import { maskEmail, newToken, sha256, type DpdpProtector } from "./dpdp.crypto.js";
import { ageOn, ID_TYPES, ORDER_AUTHORITIES, type PublishedNotice } from "./dpdp.rules.js";
import { humanDate } from "../../common/dates.js";

export interface GuardianPurpose { key: string; name: string; description: string }
export interface CreateGuardianInput {
  kind: "CHILD" | "DISABILITY"; childId: string; childLabel?: string; guardianEmail?: string | null; guardianName?: string | null;
  purposes: GuardianPurpose[]; websiteId?: string | null; returnUrl?: string | null;
  /** Rule 10(1)(a): you already hold reliable identity and age details of this guardian (a verified, registered adult user). */
  verifiedByRecords?: { note: string } | null;
}
export interface GuardianSubmission {
  decision: "GRANT" | "REFUSE"; granted?: string[] | undefined;
  fullName?: string | undefined; dateOfBirth?: string | undefined; relationship?: "PARENT" | "LAWFUL_GUARDIAN" | undefined;
  idType?: keyof typeof ID_TYPES | undefined; idLast4?: string | undefined;
  authority?: keyof typeof ORDER_AUTHORITIES | undefined; orderNumber?: string | undefined; orderDate?: string | undefined;
  declaration?: boolean | undefined;
}
type Row = {
  id: string; reference: string; kind: "CHILD" | "DISABILITY"; website_id: string | null; child_hash: string; child_sealed: string | null; child_label: string;
  guardian_name_sealed: string | null; guardian_email_sealed: string | null; purposes: GuardianPurpose[];
  status: "SENT" | "SUBMITTED" | "VERIFIED" | "REJECTED" | "REFUSED" | "EXPIRED" | "WITHDRAWN"; granted: string[];
  method: "RECORDS" | "SELF_DECLARED" | "GUARDIAN_ORDER" | null; verification: Record<string, unknown>; submitted_at: Date | null;
  verified_by: string | null; verified_at: Date | null; review_note: string; withdrawn_at: Date | null; token_expires_at: Date | null;
  return_url: string | null; created_via: "APP" | "API"; created_at: Date; updated_at: Date;
};
const MAX_DOC = 5 * 1024 * 1024;
const DOC_TYPES = /^(application\/pdf|image\/(png|jpeg|webp))$/;

/**
 * Verifiable consent of a parent (section 9(1), Rule 10) or of a lawful guardian of a person with a disability
 * (Rule 11). Your service starts a request (sign-up flow through the API, or staff in ANTIMORA); the guardian
 * opens a private link, reads what will be processed and why, proves they are an identifiable adult (or the
 * appointed guardian), and grants or refuses each purpose. Your team reviews self-declared details and guardian
 * orders; your systems get a webhook when consent is verified, refused or withdrawn.
 */
export class GuardianService extends DpdpBase {
  constructor(db: Db, audit: AuditService, private readonly email: EmailSender, private readonly protect: DpdpProtector,
              private readonly notices: DpdpService, private readonly opts: { publicWebUrl?: string } = {}) {
    super(db, audit);
  }

  private link(token: string) { return `${(this.opts.publicWebUrl ?? "").replace(/\/$/, "")}/guardian#${token}`; }

  private async row(tx: TenantTx, orgId: string, id: string, lock = false): Promise<Row> {
    const rows = lock
      ? await tx.$queryRaw<Row[]>`SELECT * FROM dpdp_guardian_requests WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid FOR UPDATE`
      : await tx.$queryRaw<Row[]>`SELECT * FROM dpdp_guardian_requests WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
    if (!rows[0]) throw new NotFoundError("Request not found.");
    return rows[0];
  }

  private out(r: Row, full = false) {
    const v = r.verification ?? {};
    return {
      id: r.id, reference: r.reference, kind: r.kind, status: r.status, childLabel: r.child_label, websiteId: r.website_id,
      guardianEmail: maskEmail(this.protect.open(r.guardian_email_sealed)), purposes: r.purposes, granted: r.granted, method: r.method,
      submittedAt: r.submitted_at, verifiedAt: r.verified_at, withdrawnAt: r.withdrawn_at, expiresAt: r.token_expires_at, createdVia: r.created_via,
      createdAt: r.created_at, reviewNote: r.review_note,
      ...(full ? {
        childId: this.protect.open(r.child_sealed),
        guardianName: this.protect.open(r.guardian_name_sealed),
        verification: {
          adult: v.adult ?? null, age: v.age ?? null, relationship: v.relationship ?? null, idType: v.idType ? ID_TYPES[v.idType as keyof typeof ID_TYPES] ?? v.idType : null,
          idLast4: typeof v.idLast4 === "string" ? this.protect.open(v.idLast4) : null, records: v.records ?? null,
          authority: v.authority ? ORDER_AUTHORITIES[v.authority as keyof typeof ORDER_AUTHORITIES] ?? v.authority : null,
          orderNumber: typeof v.orderNumber === "string" ? this.protect.open(v.orderNumber) : null, orderDate: v.orderDate ?? null, declaredAt: v.declaredAt ?? null,
        },
      } : {}),
    };
  }

  private async notify(tx: TenantTx, orgId: string, r: Row, event: string) {
    await this.webhook(tx, orgId, "dpdp.guardian_consent", {
      requestId: r.id, reference: r.reference, kind: r.kind, event, status: r.status, childId: this.protect.open(r.child_sealed),
      granted: r.granted, method: r.method, verifiedAt: r.verified_at,
    });
  }

  private async sendLink(orgName: string, r: { kind: string; child_label: string; token: string; expires: Date; email: string | null; name: string | null }) {
    if (!r.email) return false;
    const who = r.kind === "CHILD" ? `as the parent of ${r.child_label || "a child"}` : `as the lawful guardian of ${r.child_label || "a person in your care"}`;
    await this.email.send({ template: "dpdp_notice", to: r.email, data: { name: r.name ?? "", orgName,
      subject: `${orgName} asks for your consent ${r.kind === "CHILD" ? "as a parent" : "as a guardian"}`,
      body: `${orgName} needs your verifiable consent ${who} before it can process their personal data.\n\n`
        + `Open this private link to read what will be processed and why, and to give or refuse consent:\n${this.link(r.token)}\n\n`
        + `The link works until ${humanDate(r.expires)}. If you did not expect this message, you can ignore it.` } } as never);
    return true;
  }

  // ------------------------------------------------------------------------------------------ staff and your systems
  async create(orgId: string, actor: Actor, input: CreateGuardianInput, via: "APP" | "API") {
    if (input.guardianEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.guardianEmail)) throw new BadRequestError("The guardian's email address doesn't look right.");
    if (input.returnUrl && !/^https:\/\//i.test(input.returnUrl)) throw new BadRequestError("returnUrl must start with https://");
    const keys = input.purposes.map((p) => p.key);
    if (new Set(keys).size !== keys.length) throw new BadRequestError("Each purpose needs its own key.");
    const token = newToken();
    const created = await this.tx(orgId, actor, async (tx) => {
      const s = await this.settingsRow(tx, orgId);
      if (input.kind === "DISABILITY" && !s.disabilityGuardians) throw new BadRequestError("Switch on lawful guardians for persons with disability in DPDP settings first.");
      if (input.websiteId) {
        const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM websites WHERE organization_id = ${orgId}::uuid AND id = ${input.websiteId}::uuid`;
        if (!w) throw new BadRequestError("Website not found.");
      }
      const childHash = this.protect.fingerprint(orgId, "child", input.childId);
      // A newer request replaces one still waiting for the guardian.
      await tx.$executeRaw`UPDATE dpdp_guardian_requests SET status = 'EXPIRED', token_hash = NULL, updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND child_hash = ${childHash} AND kind = ${input.kind} AND status = 'SENT'`;
      const year = new Date().getUTCFullYear();
      const [seq] = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int + 1 AS n FROM dpdp_guardian_requests WHERE organization_id = ${orgId}::uuid AND reference LIKE ${`GC-${year}-%`}`;
      const reference = `GC-${year}-${String(seq!.n).padStart(4, "0")}`;
      const expires = new Date(Date.now() + s.guardianLinkDays * 86_400_000);
      const verification = input.verifiedByRecords ? { records: { note: input.verifiedByRecords.note.slice(0, 500), by: actor.userId ?? "api", at: new Date().toISOString() } } : {};
      const [row] = await tx.$queryRaw<Row[]>`
        INSERT INTO dpdp_guardian_requests (organization_id, reference, kind, website_id, child_hash, child_sealed, child_label, guardian_name_sealed,
          guardian_email_sealed, purposes, verification, token_hash, token_expires_at, return_url, created_via, created_by)
        VALUES (${orgId}::uuid, ${reference}, ${input.kind}, ${input.websiteId ?? null}::uuid, ${childHash}, ${this.protect.seal(input.childId)},
          ${(input.childLabel ?? "").slice(0, 200)}, ${input.guardianName ? this.protect.seal(input.guardianName) : null},
          ${input.guardianEmail ? this.protect.seal(input.guardianEmail.trim().toLowerCase()) : null}, ${JSON.stringify(input.purposes)}::jsonb,
          ${JSON.stringify(verification)}::jsonb, ${sha256(token)}, ${expires}, ${input.returnUrl ?? null}, ${via}, ${actor.userId}::uuid)
        RETURNING *`;
      await this.log(tx, orgId, actor, "guardian_request_created", "dpdp_guardian_request", row!.id, { reference, kind: input.kind, via, purposes: keys, records: !!input.verifiedByRecords });
      return { row: row!, orgName: await this.orgName(tx, orgId), expires };
    });
    const emailed = await this.sendLink(created.orgName, { kind: input.kind, child_label: created.row.child_label, token, expires: created.expires,
      email: input.guardianEmail ?? null, name: input.guardianName ?? null }).catch(() => false);
    return { ...this.out(created.row), link: this.link(token), emailed };
  }

  async list(orgId: string, actor: Actor, scope: "open" | "all") {
    return this.tx(orgId, actor, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT * FROM dpdp_guardian_requests WHERE organization_id = ${orgId}::uuid
          AND (${scope} = 'all' OR status IN ('SENT', 'SUBMITTED'))
        ORDER BY (status = 'SUBMITTED') DESC, created_at DESC LIMIT 500`;
      return rows.map((r) => this.out(r));
    });
  }

  async get(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      const r = await this.row(tx, orgId, id);
      const docs = await tx.$queryRaw<{ id: string; fileName: string; size: number; sha256: string; removedAt: Date | null; createdAt: Date }[]>`
        SELECT id, file_name AS "fileName", size_bytes AS size, sha256, removed_at AS "removedAt", created_at AS "createdAt"
        FROM dpdp_guardian_documents WHERE organization_id = ${orgId}::uuid AND request_id = ${id}::uuid ORDER BY created_at`;
      await this.log(tx, orgId, actor, "guardian_request_viewed", "dpdp_guardian_request", id);
      return { ...this.out(r, true), documents: docs };
    });
  }

  async status(orgId: string, q: { id?: string; childId?: string }) {
    return this.tx(orgId, { userId: null }, async (tx) => {
      const rows = q.id
        ? await tx.$queryRaw<Row[]>`SELECT * FROM dpdp_guardian_requests WHERE organization_id = ${orgId}::uuid AND id = ${q.id}::uuid`
        : await tx.$queryRaw<Row[]>`SELECT * FROM dpdp_guardian_requests WHERE organization_id = ${orgId}::uuid
            AND child_hash = ${this.protect.fingerprint(orgId, "child", q.childId ?? "")} ORDER BY created_at DESC LIMIT 1`;
      if (!rows[0]) throw new NotFoundError("No request found.");
      const r = rows[0];
      return { id: r.id, reference: r.reference, kind: r.kind, status: r.status, granted: r.granted, method: r.method, verifiedAt: r.verified_at,
        withdrawnAt: r.withdrawn_at, consentValid: r.status === "VERIFIED" };
    });
  }

  async review(orgId: string, actor: Actor, id: string, approve: boolean, note: string) {
    return this.tx(orgId, actor, async (tx) => {
      const r = await this.row(tx, orgId, id, true);
      if (r.status !== "SUBMITTED") throw new ConflictError("Only requests waiting for review can be approved or rejected.");
      if (!approve && note.trim().length < 5) throw new BadRequestError("Say why the details were not accepted.");
      const [u] = await tx.$queryRaw<Row[]>`
        UPDATE dpdp_guardian_requests SET status = ${approve ? "VERIFIED" : "REJECTED"}, verified_by = ${actor.userId}::uuid, verified_at = now(),
          review_note = ${note.trim().slice(0, 2000)}, updated_at = now()
        WHERE id = ${id}::uuid RETURNING *`;
      await this.log(tx, orgId, actor, approve ? "guardian_verified" : "guardian_rejected", "dpdp_guardian_request", id, { reference: r.reference, method: r.method });
      await this.notify(tx, orgId, u!, approve ? "verified" : "rejected");
      return this.out(u!);
    });
  }

  async resend(orgId: string, actor: Actor, id: string) {
    const token = newToken();
    const res = await this.tx(orgId, actor, async (tx) => {
      const r = await this.row(tx, orgId, id, true);
      if (!["SENT", "EXPIRED"].includes(r.status)) throw new ConflictError("The guardian has already answered this request.");
      const s = await this.settingsRow(tx, orgId);
      const expires = new Date(Date.now() + s.guardianLinkDays * 86_400_000);
      await tx.$executeRaw`UPDATE dpdp_guardian_requests SET status = 'SENT', token_hash = ${sha256(token)}, token_expires_at = ${expires}, updated_at = now() WHERE id = ${id}::uuid`;
      await this.log(tx, orgId, actor, "guardian_link_renewed", "dpdp_guardian_request", id, { reference: r.reference });
      return { r, expires, orgName: await this.orgName(tx, orgId) };
    });
    const emailed = await this.sendLink(res.orgName, { kind: res.r.kind, child_label: res.r.child_label, token, expires: res.expires,
      email: this.protect.open(res.r.guardian_email_sealed), name: this.protect.open(res.r.guardian_name_sealed) }).catch(() => false);
    return { link: this.link(token), expiresAt: res.expires, emailed };
  }

  async document(orgId: string, actor: Actor, id: string, docId: string) {
    return this.tx(orgId, actor, async (tx) => {
      const [d] = await tx.$queryRaw<{ file_name: string; content_type: string; sha256: string; content: Buffer | null }[]>`
        SELECT file_name, content_type, sha256, content FROM dpdp_guardian_documents WHERE organization_id = ${orgId}::uuid AND request_id = ${id}::uuid AND id = ${docId}::uuid`;
      if (!d) throw new NotFoundError();
      if (!d.content) throw new ConflictError("This document was removed after the retention period.");
      const plain = this.protect.openBytes(Buffer.from(d.content));
      if (!plain || sha256(plain) !== d.sha256) throw new ConflictError("The stored document can't be read or no longer matches its fingerprint.");
      await this.log(tx, orgId, actor, "guardian_document_viewed", "dpdp_guardian_request", id, { documentId: docId });
      return { fileName: d.file_name, contentType: d.content_type, content: plain };
    });
  }

  // ------------------------------------------------------------------------------------------ the guardian's page
  private async byToken<T>(token: string, fn: (tx: TenantTx, orgId: string, r: Row) => Promise<T>): Promise<T> {
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) throw new NotFoundError("This link is not valid.");
    const [hit] = await this.db.$queryRaw<{ organization_id: string; request_id: string }[]>`SELECT * FROM dpdp_guardian_lookup(${sha256(token)})`;
    if (!hit) throw new NotFoundError("This link is not valid. Ask the service for a new one.");
    return withTenant(this.db, { organizationId: hit.organization_id, userId: null }, async (tx) => fn(tx, hit.organization_id, await this.row(tx, hit.organization_id, hit.request_id, true)));
  }

  async view(token: string, lang = "en") {
    return this.byToken(token, async (tx, orgId, r) => {
      if (r.status === "EXPIRED" || (r.status === "SENT" && r.token_expires_at && new Date(r.token_expires_at) < new Date())) {
        throw new ForbiddenError("This link has expired. Ask the service for a new one.");
      }
      let notice: ReturnType<typeof DpdpService.localise> | null = null;
      const site = r.website_id ?? (await tx.$queryRaw<{ id: string }[]>`
        SELECT website_id AS id FROM dpdp_notices WHERE organization_id = ${orgId}::uuid AND live_version IS NOT NULL ORDER BY draft_updated_at DESC LIMIT 1`)[0]?.id;
      if (site) {
        const v = await this.notices.publicNotice({ organizationId: orgId, websiteId: site });
        if (v) notice = DpdpService.localise(v.content as PublishedNotice, lang);
      }
      return {
        orgName: await this.orgName(tx, orgId), reference: r.reference, kind: r.kind, status: r.status, childLabel: r.child_label, purposes: r.purposes,
        granted: r.granted, preVerified: !!(r.verification as { records?: unknown }).records, expiresAt: r.token_expires_at, notice,
        idTypes: ID_TYPES, authorities: ORDER_AUTHORITIES, returnUrl: r.return_url,
      };
    });
  }

  async submit(token: string, input: GuardianSubmission, file: { originalname: string; mimetype: string; buffer: Buffer } | null, ip: string | null) {
    return this.byToken(token, async (tx, orgId, r) => {
      if (r.status !== "SENT") throw new ConflictError("This request was already answered.");
      if (r.token_expires_at && new Date(r.token_expires_at) < new Date()) throw new ForbiddenError("This link has expired. Ask the service for a new one.");
      const s = await this.settingsRow(tx, orgId);
      const actor: Actor = { userId: null, ip };
      if (input.decision === "REFUSE") {
        const [u] = await tx.$queryRaw<Row[]>`UPDATE dpdp_guardian_requests SET status = 'REFUSED', granted = '[]'::jsonb, submitted_at = now(), updated_at = now()
          WHERE id = ${r.id}::uuid RETURNING *`;
        await this.log(tx, orgId, actor, "guardian_refused", "dpdp_guardian_request", r.id, { reference: r.reference });
        await this.notify(tx, orgId, u!, "refused");
        return { status: "REFUSED", returnUrl: r.return_url };
      }
      const granted = [...new Set(input.granted ?? [])];
      if (!granted.length) throw new BadRequestError("Choose at least one purpose, or refuse.");
      if (granted.some((k) => !r.purposes.some((p) => p.key === k))) throw new BadRequestError("Unknown purpose.");
      if (!input.declaration) throw new BadRequestError("Confirm the declaration.");
      const preVerified = !!(r.verification as { records?: unknown }).records;
      const verification: Record<string, unknown> = { ...r.verification, declaredAt: new Date().toISOString() };
      let method: Row["method"] = "RECORDS";
      let next: Row["status"] = "VERIFIED";
      let name: string | null = null;
      if (!preVerified || r.kind === "DISABILITY") {
        name = (input.fullName ?? "").trim();
        if (name.length < 2) throw new BadRequestError("Enter your full name.");
        const age = ageOn(input.dateOfBirth ?? "");
        if (age === null) throw new BadRequestError("Enter your date of birth.");
        if (age < 18) throw new BadRequestError("Consent must come from an adult (18 or older).");
        verification.adult = true; verification.age = age;
        if (r.kind === "CHILD") {
          if (!input.idType || !(input.idType in ID_TYPES)) throw new BadRequestError("Choose the type of ID.");
          if (!/^[A-Za-z0-9]{4}$/.test(input.idLast4 ?? "")) throw new BadRequestError("Enter the last 4 characters of the ID.");
          verification.idType = input.idType; verification.idLast4 = this.protect.seal(input.idLast4!.toUpperCase());
          verification.relationship = input.relationship === "LAWFUL_GUARDIAN" ? "LAWFUL_GUARDIAN" : "PARENT";
          method = "SELF_DECLARED";
          next = s.guardianReview ? "SUBMITTED" : "VERIFIED";
        } else {
          if (!input.authority || !(input.authority in ORDER_AUTHORITIES)) throw new BadRequestError("Choose who appointed you as guardian.");
          if (!(input.orderNumber ?? "").trim()) throw new BadRequestError("Enter the order or certificate number.");
          if (!/^\d{4}-\d{2}-\d{2}$/.test(input.orderDate ?? "") || Date.parse(input.orderDate!) > Date.now()) throw new BadRequestError("Enter the date of the order.");
          if (!file) throw new BadRequestError("Upload the guardianship order (PDF or photo).");
          verification.authority = input.authority; verification.orderNumber = this.protect.seal(input.orderNumber!.trim().slice(0, 100)); verification.orderDate = input.orderDate;
          method = "GUARDIAN_ORDER";
          next = "SUBMITTED"; // a person always checks a guardianship order
        }
      }
      if (file) {
        if (!file.buffer.length || file.buffer.length > MAX_DOC) throw new BadRequestError("The document must be at most 5 MB.");
        if (!DOC_TYPES.test(file.mimetype)) throw new BadRequestError("Upload a PDF, PNG, JPEG or WebP file.");
        await tx.$executeRaw`
          INSERT INTO dpdp_guardian_documents (organization_id, request_id, file_name, content_type, size_bytes, sha256, content)
          VALUES (${orgId}::uuid, ${r.id}::uuid, ${file.originalname.replace(/[\\/\r\n\0]/g, "_").slice(0, 255) || "document"}, ${file.mimetype}, ${file.buffer.length},
            ${sha256(file.buffer)}, ${this.protect.sealBytes(file.buffer)})`;
      }
      const [u] = await tx.$queryRaw<Row[]>`
        UPDATE dpdp_guardian_requests SET status = ${next}, granted = ${JSON.stringify(granted)}::jsonb, method = ${method}, verification = ${JSON.stringify(verification)}::jsonb,
          guardian_name_sealed = COALESCE(${name ? this.protect.seal(name) : null}, guardian_name_sealed), submitted_at = now(),
          verified_at = ${next === "VERIFIED" ? new Date() : null}, updated_at = now()
        WHERE id = ${r.id}::uuid RETURNING *`;
      await this.log(tx, orgId, actor, next === "VERIFIED" ? "guardian_verified" : "guardian_submitted", "dpdp_guardian_request", r.id, { reference: r.reference, method, granted });
      if (next === "VERIFIED") await this.notify(tx, orgId, u!, "verified");
      return { status: next, returnUrl: r.return_url };
    });
  }

  async withdraw(token: string, ip: string | null) {
    return this.byToken(token, async (tx, orgId, r) => {
      if (!["VERIFIED", "SUBMITTED"].includes(r.status)) throw new ConflictError("There is no consent to withdraw.");
      const [u] = await tx.$queryRaw<Row[]>`UPDATE dpdp_guardian_requests SET status = 'WITHDRAWN', withdrawn_at = now(), updated_at = now() WHERE id = ${r.id}::uuid RETURNING *`;
      await this.log(tx, orgId, { userId: null, ip }, "guardian_withdrawn", "dpdp_guardian_request", r.id, { reference: r.reference });
      await this.notify(tx, orgId, u!, "withdrawn");
      return { status: "WITHDRAWN" };
    });
  }

  // ------------------------------------------------------------------------------------------ worker
  async housekeeping(orgId: string, now = new Date()) {
    return this.tx(orgId, { userId: null }, async (tx) => {
      const expired = await tx.$executeRaw`
        UPDATE dpdp_guardian_requests SET status = 'EXPIRED', updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND status = 'SENT' AND token_expires_at <= ${now}`;
      const removed = await tx.$executeRaw`
        UPDATE dpdp_guardian_documents d SET content = NULL, removed_at = now()
        FROM dpdp_guardian_requests g
        WHERE d.organization_id = ${orgId}::uuid AND g.id = d.request_id AND d.content IS NOT NULL
          AND g.status IN ('VERIFIED', 'REJECTED', 'REFUSED', 'EXPIRED', 'WITHDRAWN')
          AND COALESCE(g.verified_at, g.updated_at) <= ${new Date(now.getTime() - 365 * 86_400_000)}`;
      if (removed) await this.log(tx, orgId, { userId: null }, "guardian_documents_removed", "organization", orgId, { documents: removed });
      return { expired, removed };
    });
  }
}
