import { createHash } from "node:crypto";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";

export interface TrustActor { userId: string; requestId?: string | undefined; ip?: string | null | undefined }
export interface TrustInput { enabled: boolean; headline: string; about: string; contactEmail: string; officerName: string; rightsWebsiteId: string | null; vendorIds: string[]; documentIds: string[] }

/**
 * Trust Center: a public page per company (/trust/<company address>) that shows only what the company ticks:
 * a short statement, a contact, a link to the public privacy request form, the vendors it chooses to list, and documents it chooses to share.
 * It never shows personal data, and expired or archived documents drop off by themselves.
 */
export class TrustCenterService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  private tx<T>(ctx: OrgContext, a: TrustActor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: ctx.orgId, userId: a.userId }, fn); }

  async get(ctx: OrgContext, a: TrustActor) {
    return this.tx(ctx, a, async (tx) => {
      const [t] = await tx.$queryRaw<{ enabled: boolean; headline: string; about: string; contact_email: string; officer_name: string; rights_website_id: string | null; updated_at: Date }[]>`
        SELECT enabled, headline, about, contact_email, officer_name, rights_website_id, updated_at FROM trust_centers WHERE organization_id = ${ctx.orgId}::uuid`;
      const [o] = await tx.$queryRaw<{ slug: string }[]>`SELECT slug::text AS slug FROM organizations WHERE id = ${ctx.orgId}::uuid`;
      const vendors = await tx.$queryRaw<{ id: string; name: string; service: string; country: string; status: string; picked: boolean }[]>`
        SELECT v.id, v.name, v.service, v.country, v.status::text AS status, (tv.vendor_id IS NOT NULL) AS picked
          FROM vendors v LEFT JOIN trust_center_vendors tv ON tv.organization_id = v.organization_id AND tv.vendor_id = v.id
         WHERE v.organization_id = ${ctx.orgId}::uuid ORDER BY v.name LIMIT 500`;
      const docs = await tx.$queryRaw<{ id: string; title: string; category: string; expired: boolean; archived: boolean; picked: boolean }[]>`
        SELECT d.id, d.title, d.category, COALESCE(d.expires_on < (now() AT TIME ZONE 'UTC')::date, false) AS expired, (d.archived_at IS NOT NULL) AS archived, (td.document_id IS NOT NULL) AS picked
          FROM library_documents d LEFT JOIN trust_center_documents td ON td.organization_id = d.organization_id AND td.document_id = d.id
         WHERE d.organization_id = ${ctx.orgId}::uuid ORDER BY d.title LIMIT 500`;
      const sites = await tx.$queryRaw<{ id: string; name: string }[]>`SELECT id, name FROM websites WHERE organization_id = ${ctx.orgId}::uuid AND status = 'active' ORDER BY name`;
      return {
        slug: o?.slug ?? "", enabled: t?.enabled ?? false, headline: t?.headline ?? "", about: t?.about ?? "", contactEmail: t?.contact_email ?? "", officerName: t?.officer_name ?? "",
        rightsWebsiteId: t?.rights_website_id ?? null, updatedAt: t?.updated_at ?? null,
        vendors: vendors.map((v) => ({ id: v.id, name: v.name, service: v.service, country: v.country, offboarded: v.status === "OFFBOARDED", picked: v.picked })),
        documents: docs.map((d) => ({ id: d.id, title: d.title, category: d.category, expired: d.expired, archived: d.archived, picked: d.picked })),
        websites: sites,
      };
    });
  }

  async save(ctx: OrgContext, a: TrustActor, i: TrustInput) {
    return this.tx(ctx, a, async (tx) => {
      if (i.rightsWebsiteId) {
        const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM websites WHERE organization_id = ${ctx.orgId}::uuid AND id = ${i.rightsWebsiteId}::uuid AND status = 'active'`;
        if (!w) throw new NotFoundError("That website was not found.");
      }
      const vendorIds = [...new Set(i.vendorIds)], documentIds = [...new Set(i.documentIds)];
      if (vendorIds.length) {
        const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM vendors WHERE organization_id = ${ctx.orgId}::uuid AND id = ANY(${vendorIds}::uuid[])`;
        if (c?.n !== vendorIds.length) throw new BadRequestError("One of the chosen vendors was not found.");
      }
      if (documentIds.length) {
        const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM library_documents WHERE organization_id = ${ctx.orgId}::uuid AND id = ANY(${documentIds}::uuid[]) AND archived_at IS NULL`;
        if (c?.n !== documentIds.length) throw new BadRequestError("One of the chosen documents was not found or is archived.");
      }
      await tx.$executeRaw`
        INSERT INTO trust_centers (organization_id, enabled, headline, about, contact_email, officer_name, rights_website_id, updated_by)
        VALUES (${ctx.orgId}::uuid, ${i.enabled}, ${i.headline}, ${i.about}, ${i.contactEmail}, ${i.officerName}, ${i.rightsWebsiteId}::uuid, ${a.userId}::uuid)
        ON CONFLICT (organization_id) DO UPDATE SET enabled = EXCLUDED.enabled, headline = EXCLUDED.headline, about = EXCLUDED.about, contact_email = EXCLUDED.contact_email,
          officer_name = EXCLUDED.officer_name, rights_website_id = EXCLUDED.rights_website_id, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      await tx.$executeRaw`DELETE FROM trust_center_vendors WHERE organization_id = ${ctx.orgId}::uuid`;
      await tx.$executeRaw`DELETE FROM trust_center_documents WHERE organization_id = ${ctx.orgId}::uuid`;
      if (vendorIds.length) await tx.$executeRaw`INSERT INTO trust_center_vendors (organization_id, vendor_id) SELECT ${ctx.orgId}::uuid, x FROM unnest(${vendorIds}::uuid[]) AS x`;
      if (documentIds.length) await tx.$executeRaw`INSERT INTO trust_center_documents (organization_id, document_id) SELECT ${ctx.orgId}::uuid, x FROM unnest(${documentIds}::uuid[]) AS x`;
      await this.audit.record(tx, { organizationId: ctx.orgId, actorUserId: a.userId, requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action: "trust_center.updated", resourceType: "trust_center", resourceId: ctx.orgId,
        metadata: { enabled: i.enabled, vendors: vendorIds.length, documents: documentIds.length } });
      return { saved: true };
    });
  }

  // ---- Public side: no sign-in. Only published things come out. ----
  private async orgBySlug(slug: string) {
    const [o] = await this.db.$queryRaw<{ organization_id: string; organization_name: string }[]>`SELECT * FROM trust_center_org(${slug})`;
    return o ?? null;
  }

  async page(slug: string) {
    const o = await this.orgBySlug(slug);
    if (!o) throw new NotFoundError();
    return withTenant(this.db, { organizationId: o.organization_id, userId: null }, async (tx) => {
      const org = o.organization_id;
      const [t] = await tx.$queryRaw<{ headline: string; about: string; contact_email: string; officer_name: string; public_key: string | null; updated_at: Date }[]>`
        SELECT t.headline, t.about, t.contact_email, t.officer_name, w.public_key, t.updated_at
          FROM trust_centers t LEFT JOIN websites w ON w.id = t.rights_website_id AND w.status = 'active' WHERE t.organization_id = ${org}::uuid`;
      const vendors = await tx.$queryRaw<{ name: string; service: string; country: string }[]>`
        SELECT v.name, v.service, v.country FROM trust_center_vendors tv JOIN vendors v ON v.id = tv.vendor_id
         WHERE tv.organization_id = ${org}::uuid AND v.status::text <> 'OFFBOARDED' ORDER BY v.name`;
      const docs = await tx.$queryRaw<{ id: string; title: string; category: string; description: string; expires_on: Date | null; current_version: number; updated_at: Date; file_name: string; size_bytes: number }[]>`
        SELECT d.id, d.title, d.category, d.description, d.expires_on, d.current_version, d.updated_at, v.file_name, v.size_bytes
          FROM trust_center_documents td JOIN library_documents d ON d.id = td.document_id
          JOIN library_document_versions v ON v.document_id = d.id AND v.version = d.current_version
         WHERE td.organization_id = ${org}::uuid AND d.archived_at IS NULL AND (d.expires_on IS NULL OR d.expires_on >= (now() AT TIME ZONE 'UTC')::date)
         ORDER BY d.category, d.title`;
      return {
        organization: o.organization_name, headline: t?.headline ?? "", about: t?.about ?? "", contactEmail: t?.contact_email ?? "", officerName: t?.officer_name ?? "",
        rightsKey: t?.public_key ?? null, updatedAt: t?.updated_at ?? null,
        vendors: vendors.map((v) => ({ name: v.name, service: v.service, country: v.country })),
        documents: docs.map((d) => ({ id: d.id, title: d.title, category: d.category, description: d.description, validUntil: d.expires_on ? d.expires_on.toISOString().slice(0, 10) : null, version: d.current_version, updatedAt: d.updated_at, fileName: d.file_name, size: d.size_bytes })),
      };
    });
  }

  async download(slug: string, docId: string) {
    const o = await this.orgBySlug(slug);
    if (!o) throw new NotFoundError();
    return withTenant(this.db, { organizationId: o.organization_id, userId: null }, async (tx) => {
      const [v] = await tx.$queryRaw<{ file_name: string; sha256: string; content: Buffer }[]>`
        SELECT v.file_name, v.sha256, v.content FROM trust_center_documents td JOIN library_documents d ON d.id = td.document_id
          JOIN library_document_versions v ON v.document_id = d.id AND v.version = d.current_version
         WHERE td.organization_id = ${o.organization_id}::uuid AND d.id = ${docId}::uuid AND d.archived_at IS NULL
           AND (d.expires_on IS NULL OR d.expires_on >= (now() AT TIME ZONE 'UTC')::date)`;
      if (!v) throw new NotFoundError();
      const buf = Buffer.from(v.content);
      if (createHash("sha256").update(buf).digest("hex") !== v.sha256) throw new NotFoundError();
      return { fileName: v.file_name, content: buf };
    });
  }
}
