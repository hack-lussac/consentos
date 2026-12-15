import { createHash, randomBytes, randomUUID } from "node:crypto";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import { MAIL, fill, isLang, type Lang } from "./public-request-i18n.js";

export const PUBLIC_TYPES = ["ACCESS", "RECTIFICATION", "ERASURE", "DATA_PORTABILITY", "RESTRICTION", "OBJECTION", "GRIEVANCE", "NOMINATION", "OTHER"] as const;
const hash = (t: string) => createHash("sha256").update(t).digest();
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface Site { organizationId: string; websiteId: string; name: string }

export interface PublicInput { type: string; name: string; email: string; description: string; lang: string; website?: string | undefined }

/**
 * Visitors file a privacy request without an account. The request is held until the visitor opens the link emailed
 * to them; only then does it become a normal privacy request for the team. Nothing reaches the team before that.
 */
export class PublicRequestService {
  constructor(private readonly db: Db, private readonly o: { email?: EmailSender; publicWebUrl?: string }) {}

  async info(site: Site) {
    const org = await this.orgName(site.organizationId);
    return { organization: org, website: site.name, types: PUBLIC_TYPES };
  }

  private orgName(orgId: string) {
    return withTenant(this.db, { organizationId: orgId, userId: null }, async (tx) => {
      const [o] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
      return o?.name ?? "";
    });
  }

  async submit(site: Site, key: string, input: PublicInput) {
    // A hidden field that people leave empty: bots fill it. Answer as if it worked.
    if (input.website) return { sent: true };
    if (!(PUBLIC_TYPES as readonly string[]).includes(input.type)) throw new BadRequestError("Choose what you want to do.");
    const email = input.email.trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) throw new BadRequestError("Enter a valid email address.");
    const name = input.name.trim().replace(/\s+/g, " ");
    if (name.length < 1 || name.length > 160) throw new BadRequestError("Enter your name.");
    const description = input.description.trim();
    if (description.length < 10 || description.length > 5000) throw new BadRequestError("Describe your request in 10 to 5000 characters.");
    const lang: Lang = isLang(input.lang) ? input.lang : "en";
    const token = randomBytes(32).toString("base64url");
    const orgName = await this.orgName(site.organizationId);
    const tooMany = await withTenant(this.db, { organizationId: site.organizationId, userId: null }, async (tx) => {
      const [c] = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM public_privacy_requests
        WHERE organization_id = ${site.organizationId}::uuid AND subject_email = ${email} AND created_at > now() - interval '1 day'`;
      if ((c?.n ?? 0) >= 3) return true;
      await tx.$executeRaw`
        INSERT INTO public_privacy_requests (id, organization_id, website_id, token_hash, request_type, subject_name, subject_email, description, lang, expires_at)
        VALUES (${randomUUID()}::uuid, ${site.organizationId}::uuid, ${site.websiteId}::uuid, ${hash(token)}, ${input.type}, ${name}, ${email}, ${description}, ${lang}, now() + interval '48 hours')`;
      return false;
    });
    // Same answer either way, so the page cannot be used to learn anything about an address.
    if (tooMany || !this.o.email || !this.o.publicWebUrl) return { sent: true };
    const link = `${this.o.publicWebUrl.replace(/\/+$/, "")}/privacy-request/${key}?confirm=${token}`;
    const m = MAIL[lang];
    try {
      await this.o.email.send({ template: "breach_notice", to: email, data: { name, orgName, subject: fill(m.confirmSubject, { org: orgName }), body: fill(m.confirmBody, { org: orgName, name, link }) } });
    } catch { /* the visitor can submit again */ }
    return { sent: true };
  }

  async confirm(site: Site, token: string) {
    const h = hash(token);
    const out = await withTenant(this.db, { organizationId: site.organizationId, userId: null }, async (tx) => {
      const [p] = await tx.$queryRaw<{ id: string; request_type: string; subject_name: string; subject_email: string; description: string; lang: string; confirmed_at: Date | null; request_id: string | null; expired: boolean }[]>`
        SELECT id, request_type, subject_name, subject_email, description, lang, confirmed_at, request_id, (expires_at < now()) AS expired
        FROM public_privacy_requests WHERE organization_id = ${site.organizationId}::uuid AND token_hash = ${h}`;
      if (!p) throw new NotFoundError("This link is not valid.");
      if (p.confirmed_at && p.request_id) return { requestId: p.request_id, fresh: false, p };
      if (p.expired) throw new NotFoundError("This link has expired.");
      const requestId = randomUUID();
      await tx.$executeRaw`
        INSERT INTO privacy_requests (id, organization_id, request_type, status, subject_name, subject_email, description, created_by, identity_verification_required, source)
        VALUES (${requestId}::uuid, ${site.organizationId}::uuid, ${p.request_type}::privacy_request_type, 'SUBMITTED', ${p.subject_name}, ${p.subject_email}, ${p.description}, NULL, false, 'public_page')`;
      await tx.$executeRaw`
        INSERT INTO privacy_request_events (organization_id, request_id, actor_user_id, event_type, event_data)
        VALUES (${site.organizationId}::uuid, ${requestId}::uuid, NULL, 'REQUEST_CREATED', ${JSON.stringify({ type: p.request_type, source: "public_page", emailConfirmed: true, lang: p.lang })}::jsonb)`;
      await tx.$executeRaw`UPDATE public_privacy_requests SET confirmed_at = now(), request_id = ${requestId}::uuid WHERE id = ${p.id}::uuid`;
      const hooks = await tx.webhookEndpoint.findMany({ where: { organizationId: site.organizationId, isActive: true, events: { has: "privacy_request.created" } }, select: { id: true } });
      if (hooks.length) await tx.webhookDelivery.createMany({ data: hooks.map((x) => ({ organizationId: site.organizationId, endpointId: x.id, eventType: "privacy_request.created", payload: { requestId, type: p.request_type, status: "SUBMITTED", source: "public_page" } })) });
      return { requestId, fresh: true, p };
    });
    const reference = out.requestId.slice(0, 8).toUpperCase();
    if (out.fresh && this.o.email) {
      const lang: Lang = isLang(out.p.lang) ? out.p.lang : "en";
      const m = MAIL[lang];
      const orgName = await this.orgName(site.organizationId);
      try {
        await this.o.email.send({ template: "breach_notice", to: out.p.subject_email, data: { name: out.p.subject_name, orgName, subject: fill(m.doneSubject, { ref: reference }), body: fill(m.doneBody, { org: orgName, name: out.p.subject_name, ref: reference }) } });
      } catch { /* the page already shows the reference */ }
    }
    return { reference, organization: await this.orgName(site.organizationId) };
  }
}
