import { createHash } from "node:crypto";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { scanUpload, uploadScanner } from "../../common/scan.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";

export const DOC_CATEGORIES = ["policy", "agreement", "certificate", "audit_evidence", "notice", "other"] as const;
export const DOC_LINKS = ["none", "privacy_request", "vendor"] as const;
export const MAX_DOC_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = new Set(["pdf", "docx", "xlsx", "png", "jpg", "jpeg", "txt", "csv"]);

export interface DocActor { userId: string; requestId?: string | undefined; ip?: string | null | undefined }
export interface DocFields { title: string; category: (typeof DOC_CATEGORIES)[number]; description: string; expiresOn: string | null; remindDays: number; linkType: (typeof DOC_LINKS)[number]; linkId: string | null }
export interface DocFile { name: string; type: string; data: Buffer }

type Row = { id: string; title: string; category: string; description: string; link_type: string; link_id: string | null; link_name: string | null; expires_on: Date | null; remind_days: number; current_version: number; archived_at: Date | null; created_at: Date; updated_at: Date; by: string | null; file_name: string; size_bytes: number; days_left: number | null };

/** Expiry state in plain words for the screen: expired, expiring (inside the reminder window), valid, or none. */
export function expiryState(daysLeft: number | null, remindDays: number): "none" | "valid" | "expiring" | "expired" {
  if (daysLeft === null) return "none";
  if (daysLeft < 0) return "expired";
  return daysLeft <= remindDays ? "expiring" : "valid";
}

/** Company document library: every file is scanned before it is saved, and replacing a file keeps the old versions. */
export class DocumentService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  private tx<T>(ctx: OrgContext, a: DocActor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: ctx.orgId, userId: a.userId }, fn); }
  private log(tx: TenantTx, ctx: OrgContext, a: DocActor, action: string, id: string, metadata: Record<string, unknown>) {
    return this.audit.record(tx, { organizationId: ctx.orgId, actorUserId: a.userId, requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action, resourceType: "library_document", resourceId: id, metadata });
  }

  /** Checks size, type and safety. Returns what the scan said so it is stored with the version. */
  private async check(f: DocFile) {
    if (!f.data.length) throw new BadRequestError("The file is empty.");
    if (f.data.length > MAX_DOC_BYTES) throw new BadRequestError("Files can be at most 10 MB.");
    const ext = (f.name.split(".").pop() ?? "").toLowerCase();
    if (!ALLOWED_EXT.has(ext)) throw new BadRequestError("Upload a PDF, Word (.docx), Excel (.xlsx), image (PNG or JPG), text or CSV file.");
    const r = await scanUpload(f.data, ext, uploadScanner());
    if (!r.ok) throw new BadRequestError(r.reason ?? "This file was refused by the safety checks.");
    return { engine: r.engine, note: r.note };
  }

  private async checkLink(tx: TenantTx, ctx: OrgContext, linkType: string, linkId: string | null) {
    if (linkType === "none") return;
    if (!linkId) throw new BadRequestError("Choose which item the document belongs to.");
    const table = linkType === "vendor" ? "vendors" : "privacy_requests";
    const found = await tx.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM ${table} WHERE organization_id = $1::uuid AND id = $2::uuid`, ctx.orgId, linkId);
    if (!found.length) throw new NotFoundError("That item was not found.");
  }

  async list(ctx: OrgContext, a: DocActor, q: { category?: string | undefined; state?: string | undefined; linkType?: string | undefined; linkId?: string | undefined; search?: string | undefined; archived?: boolean | undefined }) {
    return this.tx(ctx, a, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT d.id, d.title, d.category, d.description, d.link_type, d.link_id,
               CASE d.link_type WHEN 'vendor' THEN (SELECT v.name FROM vendors v WHERE v.id = d.link_id)
                                WHEN 'privacy_request' THEN (SELECT 'Request ' || upper(left(p.id::text, 8)) FROM privacy_requests p WHERE p.id = d.link_id) END AS link_name,
               d.expires_on, d.remind_days, d.current_version, d.archived_at, d.created_at, d.updated_at, u.display_name AS "by",
               v.file_name, v.size_bytes, (d.expires_on - (now() AT TIME ZONE 'UTC')::date)::int AS days_left
          FROM library_documents d
          JOIN library_document_versions v ON v.document_id = d.id AND v.version = d.current_version
          LEFT JOIN users u ON u.id = d.created_by
         WHERE d.organization_id = ${ctx.orgId}::uuid
           AND (${q.archived === true} OR d.archived_at IS NULL)
           AND (${q.category ?? null}::text IS NULL OR d.category = ${q.category ?? null})
           AND (${q.linkType ?? null}::text IS NULL OR d.link_type = ${q.linkType ?? null})
           AND (${q.linkId ?? null}::uuid IS NULL OR d.link_id = ${q.linkId ?? null}::uuid)
           AND (${q.search ?? null}::text IS NULL OR d.title ILIKE '%' || ${q.search ?? null} || '%')
         ORDER BY d.expires_on ASC NULLS LAST, d.title LIMIT 500`;
      const items = rows.map((r) => ({
        id: r.id, title: r.title, category: r.category, description: r.description, linkType: r.link_type, linkId: r.link_id, linkName: r.link_name,
        expiresOn: r.expires_on ? r.expires_on.toISOString().slice(0, 10) : null, remindDays: r.remind_days, version: r.current_version,
        archived: !!r.archived_at, fileName: r.file_name, size: r.size_bytes, by: r.by, updatedAt: r.updated_at, daysLeft: r.days_left,
        state: expiryState(r.days_left, r.remind_days),
      })).filter((i) => !q.state || i.state === q.state);
      const live = rows.filter((r) => !r.archived_at);
      return { items, summary: {
        total: live.length,
        expired: live.filter((r) => expiryState(r.days_left, r.remind_days) === "expired").length,
        expiring: live.filter((r) => expiryState(r.days_left, r.remind_days) === "expiring").length,
      } };
    });
  }

  async get(ctx: OrgContext, a: DocActor, id: string) {
    const all = await this.list(ctx, a, { archived: true });
    const doc = all.items.find((i) => i.id === id);
    if (!doc) throw new NotFoundError();
    const versions = await this.tx(ctx, a, (tx) => tx.$queryRaw<{ version: number; file_name: string; size_bytes: number; sha256: string; scan_engine: string; scan_note: string; change_note: string; uploaded_at: Date; by: string | null }[]>`
      SELECT v.version, v.file_name, v.size_bytes, v.sha256, v.scan_engine, v.scan_note, v.change_note, v.uploaded_at, u.display_name AS "by"
        FROM library_document_versions v LEFT JOIN users u ON u.id = v.uploaded_by
       WHERE v.organization_id = ${ctx.orgId}::uuid AND v.document_id = ${id}::uuid ORDER BY v.version DESC`);
    return { ...doc, versions: versions.map((v) => ({ version: v.version, fileName: v.file_name, size: v.size_bytes, sha256: v.sha256, scanEngine: v.scan_engine, scanNote: v.scan_note, changeNote: v.change_note, uploadedAt: v.uploaded_at, by: v.by })) };
  }

  async create(ctx: OrgContext, a: DocActor, f: DocFields, file: DocFile) {
    const scan = await this.check(file);
    const sha = createHash("sha256").update(file.data).digest("hex");
    return this.tx(ctx, a, async (tx) => {
      await this.checkLink(tx, ctx, f.linkType, f.linkId);
      const [d] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO library_documents (organization_id, title, category, description, link_type, link_id, expires_on, remind_days, created_by)
        VALUES (${ctx.orgId}::uuid, ${f.title}, ${f.category}, ${f.description}, ${f.linkType}, ${f.linkId}::uuid, ${f.expiresOn}::date, ${f.remindDays}, ${a.userId}::uuid) RETURNING id`;
      await this.insertVersion(tx, ctx, a, d!.id, 1, file, sha, scan, "First version");
      await this.log(tx, ctx, a, "document.created", d!.id, { title: f.title, category: f.category, sha256: sha, scan: scan.engine, linkType: f.linkType });
      return { id: d!.id, version: 1 };
    });
  }

  private insertVersion(tx: TenantTx, ctx: OrgContext, a: DocActor, docId: string, version: number, file: DocFile, sha: string, scan: { engine: string; note: string }, note: string) {
    const name = file.name.replace(/[\\/\r\n\0]/g, "_").slice(0, 255) || "document";
    return tx.$executeRaw`
      INSERT INTO library_document_versions (organization_id, document_id, version, file_name, content_type, size_bytes, sha256, content, scan_engine, scan_note, change_note, uploaded_by)
      VALUES (${ctx.orgId}::uuid, ${docId}::uuid, ${version}, ${name}, ${(file.type || "application/octet-stream").slice(0, 120)}, ${file.data.length}, ${sha}, ${file.data}, ${scan.engine}, ${scan.note.slice(0, 300)}, ${note.slice(0, 500)}, ${a.userId}::uuid)`;
  }

  /** A new file for an existing document. Old versions stay. A new expiry date can come with it, which restarts the reminders. */
  async addVersion(ctx: OrgContext, a: DocActor, id: string, file: DocFile, changeNote: string, expiresOn: string | null | undefined) {
    const scan = await this.check(file);
    const sha = createHash("sha256").update(file.data).digest("hex");
    return this.tx(ctx, a, async (tx) => {
      const [d] = await tx.$queryRaw<{ current_version: number }[]>`SELECT current_version FROM library_documents WHERE organization_id = ${ctx.orgId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (!d) throw new NotFoundError();
      const next = d.current_version + 1;
      await this.insertVersion(tx, ctx, a, id, next, file, sha, scan, changeNote || `Version ${next}`);
      if (expiresOn !== undefined) await tx.$executeRaw`UPDATE library_documents SET current_version = ${next}, expires_on = ${expiresOn}::date, reminder_stage = 0, last_reminded_on = NULL, updated_at = now() WHERE id = ${id}::uuid`;
      else await tx.$executeRaw`UPDATE library_documents SET current_version = ${next}, updated_at = now() WHERE id = ${id}::uuid`;
      await this.log(tx, ctx, a, "document.version_added", id, { version: next, sha256: sha, scan: scan.engine, expiresOn });
      return { id, version: next };
    });
  }

  async update(ctx: OrgContext, a: DocActor, id: string, p: Partial<DocFields> & { archived?: boolean | undefined }) {
    return this.tx(ctx, a, async (tx) => {
      const [d] = await tx.$queryRaw<{ title: string; category: string; description: string; link_type: string; link_id: string | null; expires_on: Date | null; remind_days: number; archived_at: Date | null }[]>`
        SELECT title, category, description, link_type, link_id, expires_on, remind_days, archived_at FROM library_documents WHERE organization_id = ${ctx.orgId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (!d) throw new NotFoundError();
      const linkType = p.linkType ?? d.link_type; const linkId = p.linkType !== undefined ? (p.linkId ?? null) : (p.linkId !== undefined ? p.linkId : d.link_id);
      if (p.linkType !== undefined || p.linkId !== undefined) await this.checkLink(tx, ctx, linkType, linkId);
      const expires = p.expiresOn !== undefined ? p.expiresOn : (d.expires_on ? d.expires_on.toISOString().slice(0, 10) : null);
      const expiryChanged = p.expiresOn !== undefined || (p.remindDays !== undefined && p.remindDays !== d.remind_days);
      await tx.$executeRaw`
        UPDATE library_documents SET title = ${p.title ?? d.title}, category = ${p.category ?? d.category}, description = ${p.description ?? d.description},
               link_type = ${linkType}, link_id = ${linkId}::uuid, expires_on = ${expires}::date, remind_days = ${p.remindDays ?? d.remind_days},
               reminder_stage = CASE WHEN ${expiryChanged} THEN 0 ELSE reminder_stage END, last_reminded_on = CASE WHEN ${expiryChanged} THEN NULL ELSE last_reminded_on END,
               archived_at = CASE WHEN ${p.archived === undefined} THEN archived_at WHEN ${p.archived === true} THEN COALESCE(archived_at, now()) ELSE NULL END, updated_at = now()
         WHERE id = ${id}::uuid`;
      await this.log(tx, ctx, a, p.archived === true ? "document.archived" : p.archived === false ? "document.restored" : "document.updated", id, { fields: Object.keys(p) });
      return { id };
    });
  }

  async download(ctx: OrgContext, a: DocActor, id: string, version?: number) {
    return this.tx(ctx, a, async (tx) => {
      const [v] = await tx.$queryRaw<{ file_name: string; sha256: string; content: Buffer; version: number }[]>`
        SELECT v.file_name, v.sha256, v.content, v.version FROM library_document_versions v JOIN library_documents d ON d.id = v.document_id
         WHERE d.organization_id = ${ctx.orgId}::uuid AND d.id = ${id}::uuid AND v.version = COALESCE(${version ?? null}::int, d.current_version)`;
      if (!v) throw new NotFoundError();
      const buf = Buffer.from(v.content);
      if (createHash("sha256").update(buf).digest("hex") !== v.sha256) throw new BadRequestError("The stored file no longer matches its fingerprint.");
      await this.log(tx, ctx, a, "document.downloaded", id, { version: v.version });
      return { fileName: v.file_name, content: buf };
    });
  }
}
