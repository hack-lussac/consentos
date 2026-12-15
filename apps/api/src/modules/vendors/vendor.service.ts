import { parseVendorCsv } from "./vendor-csv.js";
import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";
import type { EmailSender } from "../notifications/index.js";

export interface Actor { userId: string | null; requestId?: string | null; ip?: string | null }
const SYSTEM: Actor = { userId: null };
export const VENDOR_ROLES = ["PROCESSOR", "RECIPIENT", "JOINT"] as const;
export const VENDOR_STATUS = ["ACTIVE", "UNDER_REVIEW", "OFFBOARDED"] as const;
export const AGREEMENT = ["NONE", "REQUESTED", "SIGNED"] as const;
export const SECURITY = ["NOT_DONE", "PASSED", "ISSUES"] as const;
const MAX_VENDORS = 500;
const DAY = 86_400_000;
const SENSITIVE = /health|medical|aadhaar|pan\b|card|payment|bank|financ|biometric|child|password|caste|religio|sexual|political|genetic/i;
const day = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);

export interface VendorInput {
  name?: string; role?: (typeof VENDOR_ROLES)[number]; service?: string; website?: string; country?: string; dataTypes?: string[]; contactName?: string; contactEmail?: string;
  owner?: string | null; status?: (typeof VENDOR_STATUS)[number]; agreementStatus?: (typeof AGREEMENT)[number]; agreementSignedAt?: string | null; agreementExpiresAt?: string | null;
  securityReview?: (typeof SECURITY)[number]; lastReviewedAt?: string | null; reviewEveryMonths?: number; notes?: string;
}
type Row = {
  id: string; name: string; role: string; service: string; website: string; country: string; data_types: string[]; contact_name: string; contact_email: string; owner_user_id: string | null; owner_name: string | null;
  status: string; agreement_status: string; agreement_signed_at: Date | null; agreement_expires_at: Date | null; security_review: string; last_reviewed_at: Date | null; review_every_months: number;
  notes: string; source: string; created_at: Date; updated_at: Date;
};

/** What needs attention for one vendor, and how risky it is (the more that is missing, the higher). */
export function riskOf(v: { status: string; role: string; country: string; dataTypes: string[]; agreementStatus: string; agreementExpiresAt: string | null; securityReview: string; nextReviewAt: string | null }, now = new Date()) {
  const issues: string[] = []; let score = 0;
  if (v.status === "OFFBOARDED") return { level: "LOW" as const, score: 0, issues };
  const today = now.getTime();
  if (v.agreementStatus === "NONE" && v.role !== "RECIPIENT") { issues.push("No data processing agreement"); score += 3; }
  else if (v.agreementStatus === "REQUESTED") { issues.push("Agreement requested but not signed yet"); score += 2; }
  if (v.agreementExpiresAt) {
    const left = (new Date(v.agreementExpiresAt).getTime() - today) / DAY;
    if (left < 0) { issues.push("Agreement has expired"); score += 3; } else if (left <= 30) { issues.push(`Agreement ends in ${Math.ceil(left)} days`); score += 1; }
  }
  if (v.securityReview === "NOT_DONE") { issues.push("Security not reviewed"); score += 1; }
  if (v.securityReview === "ISSUES") { issues.push("Security review found problems"); score += 3; }
  if (v.country && !/^(in|india)$/i.test(v.country.trim())) { issues.push(`Data goes to ${v.country} (check the government's list of restricted countries)`); score += 1; }
  const sens = v.dataTypes.some((d) => SENSITIVE.test(d));
  if (sens) { issues.push("Handles sensitive data"); score += 1; if (score >= 4) score += 1; }
  if (v.nextReviewAt && new Date(v.nextReviewAt).getTime() < today) { issues.push("Yearly review is overdue"); score += 1; }
  return { level: (score >= 5 ? "HIGH" : score >= 2 ? "MEDIUM" : "LOW") as "HIGH" | "MEDIUM" | "LOW", score, issues };
}

export interface VendorOptions { email?: EmailSender; publicWebUrl?: string; warn?: (msg: string, err?: unknown) => void }

/** Vendor register: who handles personal data for the organization, what is agreed, and when it needs another look. */
export class VendorService {
  private readonly o: VendorOptions;
  constructor(private readonly db: Db, private readonly audit: AuditService, options: VendorOptions = {}) { this.o = options; }
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  private log(tx: TenantTx, orgId: string, a: Actor, action: string, id: string, metadata: Record<string, unknown> = {}) {
    return this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: a.userId ? "user" : "system", requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action, resourceType: "vendor", resourceId: id, metadata });
  }
  private async member(tx: TenantTx, orgId: string, userId: string | null | undefined) {
    if (!userId) return;
    const [m] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM memberships WHERE organization_id = ${orgId}::uuid AND user_id = ${userId}::uuid AND status::text = 'active'`;
    if (!m?.n) throw new BadRequestError("The owner must be an active member of this organization.");
  }
  private view(r: Row, now = new Date()) {
    const next = r.last_reviewed_at ? new Date(new Date(r.last_reviewed_at).setUTCMonth(new Date(r.last_reviewed_at).getUTCMonth() + r.review_every_months)) : null;
    const v = {
      id: r.id, name: r.name, role: r.role, service: r.service, website: r.website, country: r.country, dataTypes: r.data_types ?? [], contactName: r.contact_name, contactEmail: r.contact_email,
      owner: r.owner_user_id, ownerName: r.owner_name, status: r.status, agreementStatus: r.agreement_status, agreementSignedAt: day(r.agreement_signed_at), agreementExpiresAt: day(r.agreement_expires_at),
      securityReview: r.security_review, lastReviewedAt: day(r.last_reviewed_at), reviewEveryMonths: r.review_every_months, nextReviewAt: day(next), notes: r.notes, source: r.source, updatedAt: r.updated_at,
    };
    return { ...v, risk: riskOf(v, now) };
  }
  private select(tx: TenantTx, orgId: string, id: string | null) {
    return tx.$queryRaw<Row[]>`
      SELECT v.id, v.name, v.role, v.service, v.website, v.country, v.data_types, v.contact_name, v.contact_email, v.owner_user_id, u.display_name AS owner_name, v.status, v.agreement_status,
             v.agreement_signed_at, v.agreement_expires_at, v.security_review, v.last_reviewed_at, v.review_every_months, v.notes, v.source, v.created_at, v.updated_at
      FROM vendors v LEFT JOIN users u ON u.id = v.owner_user_id
      WHERE v.organization_id = ${orgId}::uuid AND (${id}::uuid IS NULL OR v.id = ${id}::uuid) ORDER BY lower(v.name) LIMIT ${MAX_VENDORS}`;
  }
  private clean(i: VendorInput) {
    const t = (s: string | undefined, n: number) => (s ?? "").trim().slice(0, n);
    if (i.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.contactEmail.trim())) throw new BadRequestError("The contact email does not look right.");
    if (i.agreementStatus === "SIGNED" && i.agreementSignedAt && i.agreementExpiresAt && i.agreementExpiresAt < i.agreementSignedAt) throw new BadRequestError("The agreement cannot end before it was signed.");
    return { ...i, name: i.name === undefined ? undefined : t(i.name, 120), service: t(i.service, 400), website: t(i.website, 300), country: t(i.country, 60), contactName: t(i.contactName, 120), contactEmail: t(i.contactEmail, 254), notes: t(i.notes, 2000),
      dataTypes: i.dataTypes?.map((d) => d.trim().slice(0, 60)).filter(Boolean).slice(0, 30) };
  }

  async list(ctx: OrgContext, a: Actor) {
    const rows = await this.tx(ctx.orgId, a, (tx) => this.select(tx, ctx.orgId, null));
    const data = rows.map((r) => this.view(r));
    const active = data.filter((v) => v.status !== "OFFBOARDED");
    return {
      data,
      summary: {
        total: active.length, high: active.filter((v) => v.risk.level === "HIGH").length, noAgreement: active.filter((v) => v.agreementStatus !== "SIGNED" && v.role !== "RECIPIENT").length,
        expiring: active.filter((v) => v.agreementExpiresAt && new Date(v.agreementExpiresAt).getTime() < Date.now() + 30 * DAY).length,
        overseas: active.filter((v) => v.country && !/^(in|india)$/i.test(v.country.trim())).length, reviewDue: active.filter((v) => v.nextReviewAt && new Date(v.nextReviewAt).getTime() < Date.now() + 14 * DAY).length,
      },
    };
  }

  async create(ctx: OrgContext, a: Actor, input: VendorInput) {
    const i = this.clean(input);
    if (!i.name) throw new BadRequestError("Give the vendor a name.");
    return this.tx(ctx.orgId, a, async (tx) => {
      const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM vendors WHERE organization_id = ${ctx.orgId}::uuid`;
      if ((c?.n ?? 0) >= MAX_VENDORS) throw new ConflictError(`An organization can list at most ${MAX_VENDORS} vendors.`);
      await this.member(tx, ctx.orgId, i.owner);
      const id = uuidv7();
      try {
        await tx.$executeRaw`
          INSERT INTO vendors (id, organization_id, name, role, service, website, country, data_types, contact_name, contact_email, owner_user_id, status, agreement_status, agreement_signed_at, agreement_expires_at,
                               security_review, last_reviewed_at, review_every_months, notes, created_by)
          VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${i.name}, ${i.role ?? "PROCESSOR"}, ${i.service}, ${i.website}, ${i.country}, ${JSON.stringify(i.dataTypes ?? [])}::jsonb, ${i.contactName}, ${i.contactEmail},
                  ${i.owner ?? null}::uuid, ${i.status ?? "ACTIVE"}, ${i.agreementStatus ?? "NONE"}, ${i.agreementSignedAt ?? null}::date, ${i.agreementExpiresAt ?? null}::date,
                  ${i.securityReview ?? "NOT_DONE"}, ${i.lastReviewedAt ?? null}::date, ${i.reviewEveryMonths ?? 12}, ${i.notes}, ${a.userId}::uuid)`;
      } catch (e) { if (String((e as Error).message).includes("vendors_org_name_idx")) throw new ConflictError("That vendor is already in the list."); throw e; }
      await this.log(tx, ctx.orgId, a, "vendor.created", id, { name: i.name });
      return this.view((await this.select(tx, ctx.orgId, id))[0]!);
    });
  }

  async update(ctx: OrgContext, a: Actor, id: string, input: VendorInput) {
    const i = this.clean(input);
    return this.tx(ctx.orgId, a, async (tx) => {
      const [cur] = await this.select(tx, ctx.orgId, id);
      if (!cur) throw new NotFoundError("Vendor not found.");
      if (i.owner !== undefined) await this.member(tx, ctx.orgId, i.owner);
      const has = (k: keyof VendorInput) => input[k] !== undefined;
      try {
        await tx.$executeRaw`
          UPDATE vendors SET
            name = ${has("name") ? i.name || cur.name : cur.name}, role = ${i.role ?? cur.role}, service = ${has("service") ? i.service : cur.service}, website = ${has("website") ? i.website : cur.website},
            country = ${has("country") ? i.country : cur.country}, data_types = ${JSON.stringify(has("dataTypes") ? i.dataTypes ?? [] : cur.data_types)}::jsonb,
            contact_name = ${has("contactName") ? i.contactName : cur.contact_name}, contact_email = ${has("contactEmail") ? i.contactEmail : cur.contact_email},
            owner_user_id = ${has("owner") ? i.owner ?? null : cur.owner_user_id}::uuid, status = ${i.status ?? cur.status}, agreement_status = ${i.agreementStatus ?? cur.agreement_status},
            agreement_signed_at = ${has("agreementSignedAt") ? i.agreementSignedAt ?? null : day(cur.agreement_signed_at)}::date, agreement_expires_at = ${has("agreementExpiresAt") ? i.agreementExpiresAt ?? null : day(cur.agreement_expires_at)}::date,
            security_review = ${i.securityReview ?? cur.security_review}, last_reviewed_at = ${has("lastReviewedAt") ? i.lastReviewedAt ?? null : day(cur.last_reviewed_at)}::date,
            review_every_months = ${i.reviewEveryMonths ?? cur.review_every_months}, notes = ${has("notes") ? i.notes : cur.notes}, reminded_at = NULL, updated_at = now()
          WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      } catch (e) { if (String((e as Error).message).includes("vendors_org_name_idx")) throw new ConflictError("Another vendor already has that name."); throw e; }
      await this.log(tx, ctx.orgId, a, "vendor.updated", id, { fields: Object.keys(input) });
      return this.view((await this.select(tx, ctx.orgId, id))[0]!);
    });
  }

  async remove(ctx: OrgContext, a: Actor, id: string) {
    await this.tx(ctx.orgId, a, async (tx) => {
      const n = await tx.$executeRaw`DELETE FROM vendors WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (!n) throw new NotFoundError("Vendor not found.");
      await this.log(tx, ctx.orgId, a, "vendor.deleted", id);
    });
  }

  /** Marks the vendor as reviewed today (and the review as passed or with problems). */
  async markReviewed(ctx: OrgContext, a: Actor, id: string, result: "PASSED" | "ISSUES") {
    return this.update(ctx, a, id, { securityReview: result, lastReviewedAt: day(new Date())! });
  }

  /** Vendors already named in the data list or found as cookie providers, that are not in the register yet. */
  async suggestions(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const have = new Set((await tx.$queryRaw<{ n: string }[]>`SELECT lower(name) AS n FROM vendors WHERE organization_id = ${ctx.orgId}::uuid`).map((r) => r.n));
      const out = new Map<string, { name: string; country: string; role: string; source: "RECORDS" | "COOKIES"; why: string; dataTypes: string[] }>();
      const acts = await tx.$queryRaw<{ name: string; vendors: { name: string; role?: string; country?: string; contract?: boolean }[]; personal_data: string[] }[]>`
        SELECT name, vendors, personal_data FROM processing_activities WHERE organization_id = ${ctx.orgId}::uuid AND status <> 'ARCHIVED'`.catch(() => []);
      for (const act of acts) for (const v of act.vendors ?? []) {
        const k = v.name?.trim().toLowerCase(); if (!k || have.has(k) || v.name.toLowerCase() === "antimora") continue;
        const e = out.get(k) ?? { name: v.name.trim(), country: v.country ?? "", role: v.role === "RECIPIENT" ? "RECIPIENT" : "PROCESSOR", source: "RECORDS" as const, why: "", dataTypes: [] };
        e.why = e.why ? `${e.why}, ${act.name}` : `Used in your data list: ${act.name}`; e.dataTypes = [...new Set([...e.dataTypes, ...(act.personal_data ?? [])])].slice(0, 12); out.set(k, e);
      }
      const prov = await tx.$queryRaw<{ provider: string; n: number }[]>`
        SELECT provider, count(*)::int AS n FROM cookie_inventory WHERE organization_id = ${ctx.orgId}::uuid AND archived_at IS NULL AND provider IS NOT NULL AND provider <> '' GROUP BY provider ORDER BY n DESC LIMIT 100`.catch(() => []);
      for (const p of prov) {
        const k = p.provider.trim().toLowerCase(); if (have.has(k) || out.has(k)) continue;
        out.set(k, { name: p.provider.trim(), country: "", role: "PROCESSOR", source: "COOKIES", why: `Sets ${p.n} cookie${p.n === 1 ? "" : "s"} on your websites`, dataTypes: ["Device identifiers", "IP address"] });
      }
      return { data: [...out.values()].slice(0, 100) };
    });
  }

  async importSuggested(ctx: OrgContext, a: Actor, names: string[]) {
    const all = (await this.suggestions(ctx, a)).data; const pick = new Set(names.map((n) => n.toLowerCase()));
    let added = 0;
    for (const s of all.filter((x) => pick.has(x.name.toLowerCase()))) {
      try {
        await this.tx(ctx.orgId, a, async (tx) => {
          const id = uuidv7();
          await tx.$executeRaw`INSERT INTO vendors (id, organization_id, name, role, country, data_types, notes, source, created_by)
            VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${s.name.slice(0, 120)}, ${s.role}, ${s.country.slice(0, 60)}, ${JSON.stringify(s.dataTypes)}::jsonb, ${s.why.slice(0, 2000)}, ${s.source}, ${a.userId}::uuid) ON CONFLICT DO NOTHING`;
          await this.log(tx, ctx.orgId, a, "vendor.imported", id, { name: s.name, source: s.source });
        });
        added++;
      } catch (e) { this.o.warn?.("vendor import failed", e); }
    }
    return { added };
  }

  /** Adds vendors from CSV text. Companies already listed are skipped; rows that can't be read are reported with their line number. */
  async importCsv(ctx: OrgContext, a: Actor, text: string) {
    const parsed = parseVendorCsv(text);
    let added = 0; let skipped = 0; const problems = [...parsed.problems];
    for (const r of parsed.rows) {
      try { await this.create(ctx, a, r.input); added++; }
      catch (e) {
        if (e instanceof ConflictError && /already/i.test(e.message)) skipped++;
        else if (e instanceof ConflictError) { problems.push({ line: r.line, message: e.message }); break; }
        else problems.push({ line: r.line, message: e instanceof Error ? e.message.slice(0, 200) : "Could not be added." });
      }
    }
    return { added, skipped, problems: problems.slice(0, 30), unknownColumns: parsed.unknownColumns };
  }

  async csv(ctx: OrgContext, a: Actor): Promise<string> {
    const { data } = await this.list(ctx, a);
    const cell = (v: unknown) => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    const head = ["Vendor", "Role", "Service", "Country", "Personal data", "Owner", "Status", "Agreement", "Signed", "Ends", "Security review", "Last reviewed", "Next review", "Risk", "Needs attention", "Contact", "Contact email"];
    const label: Record<string, string> = { NONE: "None", REQUESTED: "Requested", SIGNED: "Signed", NOT_DONE: "Not done", PASSED: "Passed", ISSUES: "Problems found", PROCESSOR: "Processor", RECIPIENT: "Recipient", JOINT: "Joint", ACTIVE: "Active", UNDER_REVIEW: "Under review", OFFBOARDED: "Stopped using" };
    return [head, ...data.map((v) => [v.name, label[v.role], v.service, v.country, v.dataTypes.join("; "), v.ownerName ?? "", label[v.status], label[v.agreementStatus], v.agreementSignedAt ?? "", v.agreementExpiresAt ?? "",
      label[v.securityReview], v.lastReviewedAt ?? "", v.nextReviewAt ?? "", v.risk.level, v.risk.issues.join("; "), v.contactName, v.contactEmail])].map((r) => r.map(cell).join(",")).join("\r\n");
  }

  private async managers(tx: TenantTx, orgId: string) {
    return tx.$queryRaw<{ email: string; name: string }[]>`
      SELECT DISTINCT u.email::text AS email, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id
      JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
      WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage' LIMIT 25`;
  }

  /** Called by the background worker: emails the owner (or the compliance managers) about agreements ending within 30 days and reviews due within 14 days; at most weekly per vendor. */
  async remind(now = new Date()): Promise<{ organizations: number; emails: number }> {
    if (!this.o.email) return { organizations: 0, emails: 0 };
    const orgs = await this.db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM vendor_due_organization_ids(${now})`;
    let emails = 0;
    for (const { organization_id: orgId } of orgs) {
      try {
        const ctx = await this.tx(orgId, SYSTEM, async (tx) => {
          const rows = (await this.select(tx, orgId, null)).filter((r) => r.status !== "OFFBOARDED");
          const reminded = await tx.$queryRaw<{ id: string; r: Date | null }[]>`SELECT id, reminded_at AS r FROM vendors WHERE organization_id = ${orgId}::uuid`;
          const last = new Map(reminded.map((x) => [x.id, x.r]));
          const due = rows.map((r) => ({ r, v: this.view(r, now) })).filter(({ r, v }) => {
            const l = last.get(r.id); if (l && l.getTime() > now.getTime() - 7 * DAY) return false;
            return (v.agreementExpiresAt && new Date(v.agreementExpiresAt).getTime() < now.getTime() + 30 * DAY) || (v.nextReviewAt && new Date(v.nextReviewAt).getTime() < now.getTime() + 14 * DAY);
          });
          const owners = due.length ? await tx.$queryRaw<{ id: string; email: string; name: string }[]>`SELECT id, email::text AS email, display_name AS name FROM users WHERE id = ANY(${due.map(({ r }) => r.owner_user_id).filter(Boolean)}::uuid[])` : [];
          const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
          return { due, owners: new Map(owners.map((o) => [o.id, o])), org: org?.name ?? "your organization", managers: await this.managers(tx, orgId) };
        });
        const per = new Map<string, { to: { email: string; name: string }; items: typeof ctx.due }>();
        for (const d of ctx.due) {
          const o = d.r.owner_user_id ? ctx.owners.get(d.r.owner_user_id) : undefined;
          for (const to of o ? [{ email: o.email, name: o.name }] : ctx.managers) { const e = per.get(to.email) ?? { to, items: [] }; e.items.push(d); per.set(to.email, e); }
        }
        const done: string[] = [];
        const link = this.o.publicWebUrl ? `${this.o.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/vendors` : "";
        for (const { to, items } of per.values()) {
          const lines = items.slice(0, 20).map(({ v }) => {
            const bits: string[] = [];
            if (v.agreementExpiresAt && new Date(v.agreementExpiresAt).getTime() < now.getTime() + 30 * DAY) bits.push(new Date(v.agreementExpiresAt) < now ? `agreement ended ${v.agreementExpiresAt}` : `agreement ends ${v.agreementExpiresAt}`);
            if (v.nextReviewAt && new Date(v.nextReviewAt).getTime() < now.getTime() + 14 * DAY) bits.push(`review due ${v.nextReviewAt}`);
            return `- ${v.name}: ${bits.join(", ")}`;
          });
          const body = [`These vendors at ${ctx.org} need attention:`, "", ...lines, items.length > 20 ? `And ${items.length - 20} more.` : "", "", link ? `Open the vendor register: ${link}` : ""].filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
          try { await this.o.email!.send({ template: "breach_notice", to: to.email, data: { name: to.name, orgName: ctx.org, subject: `Vendors: ${items.length} need${items.length === 1 ? "s" : ""} attention`, body } }); emails++; done.push(...items.map(({ r }) => r.id)); } catch { /* try again next run */ }
        }
        if (done.length) await this.tx(orgId, SYSTEM, (tx) => tx.$executeRaw`UPDATE vendors SET reminded_at = ${now} WHERE organization_id = ${orgId}::uuid AND id = ANY(${done}::uuid[])`);
      } catch (e) { this.o.warn?.("vendor reminders failed", e); }
    }
    return { organizations: orgs.length, emails };
  }
}
