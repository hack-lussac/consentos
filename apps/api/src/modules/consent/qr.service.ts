import { randomBytes } from "node:crypto";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";
import type { ConsentService } from "./consent.service.js";
import { WebsiteUnavailableError } from "./consent.service.js";
import { uuidv7 } from "../../utils/uuid.js";

export interface QrActor { userId: string; requestId?: string | undefined; ip?: string | null | undefined }
interface Row { id: string; website_id: string; website_name: string; code: string; name: string; place: string; intro: string; status: string; responses: number; last_response_at: Date | null; created_at: Date }
const view = (r: Row) => ({ id: r.id, websiteId: r.website_id, websiteName: r.website_name, code: r.code, name: r.name, place: r.place, intro: r.intro, status: r.status, responses: r.responses, lastResponseAt: r.last_response_at, createdAt: r.created_at });

/**
 * QR consent for the offline world. A company prints a code for a place (counter, form, event stand). A person scans it,
 * sees the website's own purposes, chooses, and gets a signed receipt. The choice goes into the same hash-chained consent log
 * as the banner does, with method 'qr'. A code can be switched off at any time; it is never deleted, so past answers keep their source.
 */
export class ConsentQrService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly consent: ConsentService) {}

  private tx<T>(ctx: OrgContext, a: QrActor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: ctx.orgId, userId: a.userId }, fn); }
  private log(tx: TenantTx, ctx: OrgContext, a: QrActor, action: string, id: string, metadata: Record<string, unknown>) {
    return this.audit.record(tx, { organizationId: ctx.orgId, actorUserId: a.userId, requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action, resourceType: "consent_qr", resourceId: id, metadata });
  }

  async list(ctx: OrgContext, a: QrActor) {
    return this.tx(ctx, a, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT q.id, q.website_id, w.name AS website_name, q.code, q.name, q.place, q.intro, q.status, q.responses, q.last_response_at, q.created_at
          FROM consent_qr_codes q JOIN websites w ON w.id = q.website_id AND w.organization_id = q.organization_id
         WHERE q.organization_id = ${ctx.orgId}::uuid ORDER BY q.created_at DESC LIMIT 200`;
      const sites = await tx.$queryRaw<{ id: string; name: string }[]>`SELECT id, name FROM websites WHERE organization_id = ${ctx.orgId}::uuid AND status = 'active' ORDER BY name`;
      return { items: rows.map(view), websites: sites };
    });
  }

  async create(ctx: OrgContext, a: QrActor, i: { websiteId: string; name: string; place: string; intro: string }) {
    return this.tx(ctx, a, async (tx) => {
      const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM websites WHERE organization_id = ${ctx.orgId}::uuid AND id = ${i.websiteId}::uuid AND status = 'active'`;
      if (!w) throw new NotFoundError("That website was not found.");
      const [n] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM consent_qr_codes WHERE organization_id = ${ctx.orgId}::uuid AND status = 'active'`;
      if ((n?.n ?? 0) >= 100) throw new BadRequestError("You have 100 active QR codes. Switch some off first.");
      const id = uuidv7(); const code = randomBytes(18).toString("base64url");
      await tx.$executeRaw`INSERT INTO consent_qr_codes (id, organization_id, website_id, code, name, place, intro, created_by) VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${i.websiteId}::uuid, ${code}, ${i.name}, ${i.place}, ${i.intro}, ${a.userId}::uuid)`;
      await this.log(tx, ctx, a, "consent_qr.created", id, { name: i.name, websiteId: i.websiteId });
      return { id, code };
    });
  }

  async update(ctx: OrgContext, a: QrActor, id: string, i: { name?: string | undefined; place?: string | undefined; intro?: string | undefined; status?: "active" | "revoked" | undefined }) {
    return this.tx(ctx, a, async (tx) => {
      const [cur] = await tx.$queryRaw<{ name: string; place: string; intro: string; status: string }[]>`SELECT name, place, intro, status FROM consent_qr_codes WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid FOR UPDATE`;
      if (!cur) throw new NotFoundError();
      const next = { name: i.name ?? cur.name, place: i.place ?? cur.place, intro: i.intro ?? cur.intro, status: i.status ?? cur.status };
      await tx.$executeRaw`UPDATE consent_qr_codes SET name = ${next.name}, place = ${next.place}, intro = ${next.intro}, status = ${next.status}, updated_at = now() WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      await this.log(tx, ctx, a, next.status !== cur.status ? (next.status === "revoked" ? "consent_qr.switched_off" : "consent_qr.switched_on") : "consent_qr.updated", id, { name: next.name });
      return { id, status: next.status };
    });
  }

  // ---- Public side: only the code is known. ----
  private async find(code: string) {
    const [q] = await this.db.$queryRaw<{ organization_id: string; website_id: string; organization_name: string; website_name: string; name: string; place: string; intro: string }[]>`SELECT * FROM consent_qr_find(${code})`;
    if (!q) throw new WebsiteUnavailableError();
    return q;
  }

  /** What the scan page shows: who is asking, the note, and the website's purposes. No visitor or company data beyond that. */
  async page(code: string) {
    const q = await this.find(code);
    const cfg = await this.consent.publicConfig(q.organization_id, q.website_id);
    return { organization: q.organization_name, website: q.website_name, place: q.place, intro: q.intro, purposes: cfg.purposes };
  }

  /**
   * Records the person's choices. With an email or member number the choice is kept under that reference (as claimed, not verified),
   * so it can be found and withdrawn later; without one it is kept under a random code the receipt carries.
   */
  async answer(code: string, body: { decisions: { purpose: string; action: "grant" | "deny" | "withdraw" }[]; contact?: string | undefined; visitorId?: string | undefined }, req: { requestId?: string | undefined; ip: string | null }) {
    const q = await this.find(code);
    const contact = body.contact?.trim().toLowerCase();
    const subject = contact ? { kind: "user" as const, ref: `qr:${contact}` } : { kind: "visitor" as const, ref: body.visitorId ?? randomBytes(18).toString("base64url") };
    const r = await this.consent.record(q.organization_id, { userId: null, requestId: req.requestId ?? null, ip: null },
      { websiteId: q.website_id, subjectKind: subject.kind, subjectRef: subject.ref, decisions: body.decisions, method: "qr", clientIp: req.ip });
    await this.db.$queryRaw`SELECT consent_qr_count(${code})::text`;
    return { recorded: r.recorded.map(({ purpose, action, eventId }) => ({ purpose, action, eventId })), receipt: r.receipt, identified: !!contact };
  }
}
