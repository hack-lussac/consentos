import { withTenant, type Db } from "../../database/index.js";
import { BadRequestError, NotFoundError } from "../../common/errors.js";

export const TYPE_LABEL: Record<string, string> = {
  ACCESS: "access", RECTIFICATION: "correction", ERASURE: "erasure", DATA_PORTABILITY: "data copy", RESTRICTION: "restriction",
  OBJECTION: "objection", GRIEVANCE: "complaint", NOMINATION: "nomination", OTHER: "privacy",
};

export interface Template { key: string; label: string; when: string; kind: "STATUS_UPDATE" | "INFO_REQUEST" | "COMPLETION_NOTICE" | "REJECTION_NOTICE"; types: string[] | null; body: string }

/**
 * Built-in wording. {{name}}, {{org}}, {{type}}, {{reference}}, {{received_date}} and {{due_date}} are filled in automatically.
 * [[Double brackets]] mark what a person must write before the message can be sent.
 * These are plain-language drafts, not legal advice: have your lawyer read the ones you rely on (refusals especially).
 */
export const DEFAULTS: Template[] = [
  { key: "ACKNOWLEDGE", label: "We received your request", when: "Right after a request arrives.", kind: "STATUS_UPDATE", types: null,
    body: "Hello {{name}},\n\nWe have received your {{type}} request (reference {{reference}}) on {{received_date}}. We will reply by {{due_date}}.\n\nIf we need to confirm who you are or need more detail, we will write to you from this address. You do not need to send the request again.\n\nThank you,\n{{org}}" },
  { key: "NEED_IDENTITY", label: "We need to confirm who you are", when: "Before acting on a request, when you are not sure the person is who they say.", kind: "INFO_REQUEST", types: null,
    body: "Hello {{name}},\n\nBefore we act on your {{type}} request (reference {{reference}}), we need to confirm that it comes from you. This protects your data from being given to someone else.\n\nPlease reply with: [[what you need, for example: the email address or phone number on your account, or a document that shows your name]]. Please do not send more than we ask for.\n\nWe will use it only to check who you are, and delete it once we have.\n\nThank you,\n{{org}}" },
  { key: "NEED_DETAILS", label: "We need a little more detail", when: "The request is too vague to act on.", kind: "INFO_REQUEST", types: null,
    body: "Hello {{name}},\n\nTo handle your {{type}} request (reference {{reference}}), we need a little more detail: [[what is missing]].\n\nPlease reply to this message. The time we have to answer will continue once we hear from you.\n\nThank you,\n{{org}}" },
  { key: "ACCESS_DONE", label: "Your data copy is ready", when: "An access request is complete.", kind: "COMPLETION_NOTICE", types: ["ACCESS"],
    body: "Hello {{name}},\n\nYour access request (reference {{reference}}) is complete. [[How they receive it, for example: you can download your information from the secure link we have sent separately, which works for 7 days]].\n\nIt includes the personal data we hold about you, why we use it, and who we share it with. If something looks wrong, reply to this message and we will correct it.\n\nThank you,\n{{org}}" },
  { key: "PORTABILITY_DONE", label: "Your data export is ready", when: "A data copy (portability) request is complete.", kind: "COMPLETION_NOTICE", types: ["DATA_PORTABILITY"],
    body: "Hello {{name}},\n\nYour data copy request (reference {{reference}}) is complete. [[How they receive it]]. The file is in a common format ([[format, for example CSV or JSON]]) that you can open or give to another service.\n\nThank you,\n{{org}}" },
  { key: "RECTIFICATION_DONE", label: "We corrected your data", when: "A correction request is complete.", kind: "COMPLETION_NOTICE", types: ["RECTIFICATION"],
    body: "Hello {{name}},\n\nWe have corrected your information as you asked (reference {{reference}}): [[what was changed]]. We have also passed the correction to the companies that handle this data for us.\n\nThank you,\n{{org}}" },
  { key: "ERASURE_DONE", label: "We deleted your data", when: "An erasure request is complete, with nothing kept.", kind: "COMPLETION_NOTICE", types: ["ERASURE"],
    body: "Hello {{name}},\n\nWe have deleted your personal data as you asked (reference {{reference}}), and we have told the companies that handle it for us to do the same. Copies in backups are removed as the backups expire, within [[number]] days.\n\nIf you use our service again later, we will treat it as new.\n\nThank you,\n{{org}}" },
  { key: "ERASURE_PARTIAL", label: "We deleted most of your data", when: "Erasure is complete, but some data must be kept because a law requires it.", kind: "COMPLETION_NOTICE", types: ["ERASURE"],
    body: "Hello {{name}},\n\nWe have deleted your personal data (reference {{reference}}), except for what we must keep by law: [[what is kept]], because [[the law or duty that requires it]]. We will keep it only for [[how long]] and use it only for that purpose, then delete it.\n\nThank you,\n{{org}}" },
  { key: "EXTENSION", label: "We need more time", when: "You cannot finish by the date you gave and the rules allow more time.", kind: "STATUS_UPDATE", types: null,
    body: "Hello {{name}},\n\nWe need more time to finish your {{type}} request (reference {{reference}}). The reason is: [[the reason]]. We now expect to reply by [[new date]].\n\nWe are sorry for the delay.\n\nThank you,\n{{org}}" },
  { key: "REFUSED_IDENTITY", label: "We could not confirm who you are", when: "The person did not or could not prove who they are.", kind: "REJECTION_NOTICE", types: null,
    body: "Hello {{name}},\n\nWe are unable to act on your {{type}} request (reference {{reference}}) because we could not confirm that it comes from you. We asked for [[what was asked]] on [[date]] and did not receive it.\n\nYou can send a new request with that information at any time.\n\nThank you,\n{{org}}" },
  { key: "REFUSED_LEGAL", label: "We cannot do what you asked", when: "A request is refused because the law lets or requires you to refuse. Check the reason with your lawyer.", kind: "REJECTION_NOTICE", types: null,
    body: "Hello {{name}},\n\nWe have looked at your {{type}} request (reference {{reference}}) and we are not able to do what you asked. The reason is: [[the specific reason and the law it rests on]].\n\nWhat we can do instead: [[anything you can offer, or write \"nothing further\"]].\n\nIf you disagree, you can write to us and ask us to look again. If we cannot resolve it, you can complain to the Data Protection Board of India. [[Add your grievance contact here]]\n\nThank you,\n{{org}}" },
  { key: "GRIEVANCE_RECEIVED", label: "We received your complaint", when: "A grievance (complaint) arrives.", kind: "STATUS_UPDATE", types: ["GRIEVANCE"],
    body: "Hello {{name}},\n\nWe have received your complaint (reference {{reference}}) on {{received_date}} and we take it seriously. [[Name or role]] is looking into it, and we will give you our answer by {{due_date}}.\n\nIf you are not satisfied with our answer, you can complain to the Data Protection Board of India.\n\nThank you,\n{{org}}" },
  { key: "NOMINATION_DONE", label: "We recorded your nomination", when: "A person has nominated someone to act for them.", kind: "COMPLETION_NOTICE", types: ["NOMINATION"],
    body: "Hello {{name}},\n\nWe have recorded your nomination (reference {{reference}}). If you die or cannot exercise your rights, [[nominee name]] may do so for you. You can change or withdraw the nomination at any time by writing to us.\n\nThank you,\n{{org}}" },
  { key: "STATUS_UPDATE", label: "A short update", when: "You want to say where things stand.", kind: "STATUS_UPDATE", types: null,
    body: "Hello {{name}},\n\nAn update on your {{type}} request (reference {{reference}}): [[where things stand]]. We still expect to reply by {{due_date}}.\n\nThank you,\n{{org}}" },
];

const day = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : "the date we will confirm");
const MANUAL = /\[\[[^\]]*\]\]/;
export const hasBlanks = (body: string) => MANUAL.test(body);

export class ReplyTemplateService {
  constructor(private readonly db: Db) {}
  private tx<T>(orgId: string, userId: string, fn: Parameters<typeof withTenant<T>>[2]) { return withTenant(this.db, { organizationId: orgId, userId }, fn); }

  async list(orgId: string, userId: string) {
    const rows = await this.tx(orgId, userId, (tx) => tx.$queryRaw<{ key: string; body: string; updated_at: Date }[]>`
      SELECT key, body, updated_at FROM privacy_reply_templates WHERE organization_id = ${orgId}::uuid`);
    const mine = new Map(rows.map((r) => [r.key, r]));
    return DEFAULTS.map((d) => ({ key: d.key, label: d.label, when: d.when, kind: d.kind, types: d.types, body: mine.get(d.key)?.body ?? d.body, custom: mine.has(d.key), updatedAt: mine.get(d.key)?.updated_at?.toISOString() ?? null, original: d.body }));
  }

  async save(orgId: string, userId: string, key: string, body: string) {
    if (!DEFAULTS.some((d) => d.key === key)) throw new NotFoundError("Unknown template.");
    const text = body.trim();
    if (text.length < 10) throw new BadRequestError("The template is too short.");
    await this.tx(orgId, userId, (tx) => tx.$executeRaw`
      INSERT INTO privacy_reply_templates (organization_id, key, body, updated_by) VALUES (${orgId}::uuid, ${key}, ${text}, ${userId}::uuid)
      ON CONFLICT (organization_id, key) DO UPDATE SET body = EXCLUDED.body, updated_by = EXCLUDED.updated_by, updated_at = now()`);
    return (await this.list(orgId, userId)).find((t) => t.key === key)!;
  }

  async reset(orgId: string, userId: string, key: string) {
    await this.tx(orgId, userId, (tx) => tx.$executeRaw`DELETE FROM privacy_reply_templates WHERE organization_id = ${orgId}::uuid AND key = ${key}`);
    return (await this.list(orgId, userId)).find((t) => t.key === key) ?? null;
  }

  /** The template with the request's details filled in. `blanks` is true while [[parts]] are still left for a person to write. */
  async render(orgId: string, userId: string, key: string, requestId: string) {
    const tpl = (await this.list(orgId, userId)).find((t) => t.key === key);
    if (!tpl) throw new NotFoundError("Unknown template.");
    const info = await this.tx(orgId, userId, async (tx) => {
      const [r] = await tx.$queryRaw<{ id: string; name: string; type: string; created_at: Date; due_at: Date | null }[]>`
        SELECT r.id::text, r.subject_name AS name, r.request_type::text AS type, r.created_at,
               coalesce((SELECT w.due_at FROM dsr_workflows w WHERE w.organization_id = r.organization_id AND w.request_id = r.id), r.due_at) AS due_at
        FROM privacy_requests r WHERE r.organization_id = ${orgId}::uuid AND r.id = ${requestId}::uuid`;
      if (!r) throw new NotFoundError("Request not found.");
      const [o] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
      return { r, org: o?.name ?? "" };
    });
    const vars: Record<string, string> = {
      name: info.r.name, org: info.org, type: TYPE_LABEL[info.r.type] ?? "privacy", reference: info.r.id.slice(0, 8).toUpperCase(),
      received_date: day(info.r.created_at), due_date: day(info.r.due_at),
    };
    const body = tpl.body.replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m);
    return { key, kind: tpl.kind, body, blanks: hasBlanks(body) };
  }
}
