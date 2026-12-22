import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { ConsentService } from "../consent/index.js";
import { categoryPurposeMap } from "../consent/index.js";
import { sha256 } from "./dpdp.crypto.js";
import { noticeTemplates } from "./dpdp.templates.js";
import { band, nextActions, weightedScore } from "./dpdp.priority.js";
import {
  ATTESTATIONS,
  BOARD_URL,
  DPDP_DATES,
  FOURTH_SCHEDULE,
  checkNotice,
  cleanNotice,
  emptyNotice,
  localise,
  renderNoticeHtml,
  type NoticeContact,
  type NoticeDraft,
  type PublishedNotice,
} from "./dpdp.rules.js";

export interface Actor { userId: string | null; requestId?: string | null; ip?: string | null }
export type DpdpEvent = "dpdp.erasure_notice" | "dpdp.erasure_due" | "dpdp.guardian_consent";

/** Shared plumbing: tenant transactions, audit entries and webhook deliveries. */
export class DpdpBase {
  constructor(protected readonly db: Db, protected readonly audit: AuditService) {}

  protected tx<T>(orgId: string, actor: Actor, fn: (tx: TenantTx) => Promise<T>) {
    return withTenant(this.db, { organizationId: orgId, userId: actor.userId }, fn);
  }

  protected async log(tx: TenantTx, orgId: string, actor: Actor, action: string, resourceType: string, resourceId: string | null, metadata: Record<string, unknown> = {}) {
    await this.audit.record(tx, {
      organizationId: orgId, actorUserId: actor.userId, actorType: actor.userId ? "user" : "system", action: `dpdp.${action}`,
      resourceType, resourceId, requestId: actor.requestId ?? null, sourceIp: actor.ip ?? null, metadata,
    });
  }

  /** Queues a webhook for every active endpoint subscribed to the event; returns how many were queued. */
  protected async webhook(tx: TenantTx, orgId: string, event: DpdpEvent, payload: Record<string, unknown>): Promise<number> {
    const endpoints = await tx.webhookEndpoint.findMany({ where: { organizationId: orgId, isActive: true, events: { has: event } }, select: { id: true } });
    if (endpoints.length) {
      await tx.webhookDelivery.createMany({
        data: endpoints.map((e) => ({ organizationId: orgId, endpointId: e.id, eventType: event, payload: { ...payload, occurredAt: new Date().toISOString() } })),
      });
    }
    return endpoints.length;
  }

  protected async orgName(tx: TenantTx, orgId: string): Promise<string> {
    const [o] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
    return o?.name ?? "ANTIMORA customer";
  }

  protected async settingsRow(tx: TenantTx, orgId: string): Promise<Settings> {
    const [r] = await tx.$queryRaw<SettingsRow[]>`SELECT * FROM dpdp_settings WHERE organization_id = ${orgId}::uuid`;
    return toSettings(r);
  }
}

type SettingsRow = {
  contact_name: string; contact_role: "DPO" | "CONTACT"; contact_email: string; contact_phone: string; contact_address: string;
  grievance_url: string; grievance_days: number; is_sdf: boolean; third_schedule: "NONE" | "ECOMMERCE" | "GAMING" | "SOCIAL";
  children: "NO" | "POSSIBLE" | "YES"; disability_guardians: boolean; exemptions: string[]; attestations: Record<string, Attest>;
  guardian_link_days: number; guardian_review: boolean; updated_at: Date;
};
type Attest = { done: boolean; note: string; by: string | null; at: string };
export interface Settings {
  contactName: string; contactRole: "DPO" | "CONTACT"; contactEmail: string; contactPhone: string; contactAddress: string;
  grievanceUrl: string; grievanceDays: number; isSdf: boolean; thirdSchedule: "NONE" | "ECOMMERCE" | "GAMING" | "SOCIAL";
  children: "NO" | "POSSIBLE" | "YES"; disabilityGuardians: boolean; exemptions: string[]; guardianLinkDays: number; guardianReview: boolean;
  attestations: Record<string, Attest>; saved: boolean;
}
function toSettings(r: SettingsRow | undefined): Settings {
  return {
    contactName: r?.contact_name ?? "", contactRole: r?.contact_role ?? "CONTACT", contactEmail: r?.contact_email ?? "", contactPhone: r?.contact_phone ?? "",
    contactAddress: r?.contact_address ?? "", grievanceUrl: r?.grievance_url ?? "", grievanceDays: r?.grievance_days ?? 30, isSdf: r?.is_sdf ?? false,
    thirdSchedule: r?.third_schedule ?? "NONE", children: r?.children ?? "POSSIBLE", disabilityGuardians: r?.disability_guardians ?? false,
    exemptions: r?.exemptions ?? [], guardianLinkDays: r?.guardian_link_days ?? 7, guardianReview: r?.guardian_review ?? true,
    attestations: r?.attestations ?? {}, saved: !!r,
  };
}
export type SettingsInput = Omit<Settings, "attestations" | "saved">;

type Check = { code: string; area: string; title: string; ref: string; status: "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE"; summary: string; details: string[]; fix: string; manual?: boolean; note?: string; confirmedAt?: string | null };

/**
 * DPDP settings, notices (Rule 3) and the readiness checklist. Retention and guardian consent live in their
 * own services; the checklist reads their tables directly.
 */
export class DpdpService extends DpdpBase {
  constructor(db: Db, audit: AuditService, private readonly consent: ConsentService | null, private readonly opts: { publicWebUrl?: string } = {}) {
    super(db, audit);
  }

  // ------------------------------------------------------------------------------------------ settings
  async getSettings(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, async (tx) => ({ settings: await this.settingsRow(tx, orgId), orgName: await this.orgName(tx, orgId), fourthSchedule: FOURTH_SCHEDULE }));
  }

  async saveSettings(orgId: string, actor: Actor, s: SettingsInput) {
    const exemptions = [...new Set(s.exemptions)].filter((c) => c in FOURTH_SCHEDULE);
    if (s.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.contactEmail)) throw new BadRequestError("The contact email doesn't look right.");
    if (s.grievanceUrl && !/^https?:\/\//i.test(s.grievanceUrl)) throw new BadRequestError("The grievance link must start with https://");
    return this.tx(orgId, actor, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO dpdp_settings (organization_id, contact_name, contact_role, contact_email, contact_phone, contact_address, grievance_url, grievance_days,
          is_sdf, third_schedule, children, disability_guardians, exemptions, guardian_link_days, guardian_review, updated_by, updated_at)
        VALUES (${orgId}::uuid, ${s.contactName}, ${s.contactRole}, ${s.contactEmail}, ${s.contactPhone}, ${s.contactAddress}, ${s.grievanceUrl}, ${s.grievanceDays},
          ${s.isSdf}, ${s.thirdSchedule}, ${s.children}, ${s.disabilityGuardians}, ${JSON.stringify(exemptions)}::jsonb, ${s.guardianLinkDays}, ${s.guardianReview},
          ${actor.userId}::uuid, now())
        ON CONFLICT (organization_id) DO UPDATE SET contact_name = EXCLUDED.contact_name, contact_role = EXCLUDED.contact_role,
          contact_email = EXCLUDED.contact_email, contact_phone = EXCLUDED.contact_phone, contact_address = EXCLUDED.contact_address,
          grievance_url = EXCLUDED.grievance_url, grievance_days = EXCLUDED.grievance_days, is_sdf = EXCLUDED.is_sdf, third_schedule = EXCLUDED.third_schedule,
          children = EXCLUDED.children, disability_guardians = EXCLUDED.disability_guardians, exemptions = EXCLUDED.exemptions,
          guardian_link_days = EXCLUDED.guardian_link_days, guardian_review = EXCLUDED.guardian_review, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      await this.log(tx, orgId, actor, "settings_changed", "organization", orgId, { isSdf: s.isSdf, thirdSchedule: s.thirdSchedule, children: s.children, exemptions });
      return { settings: await this.settingsRow(tx, orgId) };
    });
  }

  async attest(orgId: string, actor: Actor, code: string, done: boolean, note: string) {
    if (!ATTESTATIONS.some((a) => a.code === code)) throw new NotFoundError("Unknown checklist item.");
    return this.tx(orgId, actor, async (tx) => {
      const s = await this.settingsRow(tx, orgId);
      const entry: Attest = { done, note: note.trim().slice(0, 2000), by: actor.userId, at: new Date().toISOString() };
      await tx.$executeRaw`
        INSERT INTO dpdp_settings (organization_id, attestations, updated_by) VALUES (${orgId}::uuid, ${JSON.stringify({ [code]: entry })}::jsonb, ${actor.userId}::uuid)
        ON CONFLICT (organization_id) DO UPDATE SET attestations = dpdp_settings.attestations || ${JSON.stringify({ [code]: entry })}::jsonb,
          updated_by = EXCLUDED.updated_by, updated_at = now()`;
      await this.log(tx, orgId, actor, done ? "item_confirmed" : "item_reopened", "organization", orgId, { code, previously: s.attestations[code]?.done ?? false });
      return { code, ...entry };
    });
  }

  // ------------------------------------------------------------------------------------------ notices
  private contactFrom(s: Settings, orgName: string): NoticeContact {
    return { fiduciary: orgName, name: s.contactName, role: s.contactRole, email: s.contactEmail, phone: s.contactPhone, address: s.contactAddress,
      grievanceUrl: s.grievanceUrl, grievanceDays: s.grievanceDays };
  }

  private async site(tx: TenantTx, orgId: string, websiteId: string) {
    const [w] = await tx.$queryRaw<{ id: string; name: string; public_key: string }[]>`
      SELECT id, name, public_key FROM websites WHERE organization_id = ${orgId}::uuid AND id = ${websiteId}::uuid`;
    if (!w) throw new NotFoundError("Website not found.");
    return w;
  }

  /** A starting draft from the records of processing and the consent purposes already in ANTIMORA. */
  private async suggestion(tx: TenantTx, orgId: string, orgName: string, siteName: string): Promise<NoticeDraft> {
    const d = emptyNotice();
    d.title = "Privacy notice";
    d.intro = `${orgName} explains here what personal data ${siteName} processes, why, and how you can withdraw consent, use your rights or complain. `
      + `This notice is given under the Digital Personal Data Protection Act, 2023.`;
    d.withdraw = "You can withdraw consent at any time, as easily as you gave it: open \"Cookie preferences\" at the bottom of any page and switch the purpose off. "
      + "Withdrawing does not affect processing done before.";
    d.rights = "You can ask to access a summary of your personal data, correct, complete or update it, erase it, nominate someone to act for you, and raise a grievance.";
    const acts = await tx.$queryRaw<{ name: string; purpose: string; personal_data: unknown; retention: string | null; lawful_basis: string }[]>`
      SELECT name, purpose, personal_data, retention, lawful_basis FROM processing_activities
      WHERE organization_id = ${orgId}::uuid AND status = 'ACTIVE' ORDER BY name LIMIT 50`.catch(() => []);
    const items = new Map<string, string>();
    const itemId = (label: string) => {
      const k = label.trim().toLowerCase();
      if (!items.has(k)) items.set(k, `d${items.size + 1}`);
      return items.get(k)!;
    };
    const labels = new Map<string, string>();
    for (const a of acts) {
      const data = (Array.isArray(a.personal_data) ? a.personal_data : []).map((x) => String(typeof x === "object" && x ? (x as { name?: string }).name ?? "" : x)).filter((x) => x.trim());
      data.forEach((x) => labels.set(itemId(x), x.trim()));
      d.purposes.push({ id: `p${d.purposes.length + 1}`, name: a.name.slice(0, 200), description: (a.purpose || "").slice(0, 2000), dataItemIds: data.map(itemId),
        basis: /legitimate|contract|legal|vital|public/i.test(a.lawful_basis) ? "LEGITIMATE_USE" : "CONSENT", optional: !/contract|legal/i.test(a.lawful_basis),
        retention: (a.retention ?? "").slice(0, 500) });
    }
    if (!d.purposes.length) {
      const ps = await tx.$queryRaw<{ name: string; description: string; is_essential: boolean }[]>`
        SELECT name, description, is_essential FROM consent_purposes WHERE organization_id = ${orgId}::uuid AND status = 'active' ORDER BY is_essential DESC, name LIMIT 20`.catch(() => []);
      for (const p of ps) d.purposes.push({ id: `p${d.purposes.length + 1}`, name: p.name, description: p.description, dataItemIds: [], basis: "CONSENT", optional: !p.is_essential, retention: "" });
    }
    d.dataItems = [...labels].map(([id, label]) => ({ id, label }));
    return d;
  }

  async getNotice(orgId: string, actor: Actor, websiteId: string) {
    return this.tx(orgId, actor, async (tx) => {
      const w = await this.site(tx, orgId, websiteId);
      const orgName = await this.orgName(tx, orgId);
      const s = await this.settingsRow(tx, orgId);
      const [n] = await tx.$queryRaw<{ draft: NoticeDraft; draft_updated_at: Date; live_version: number | null; banner_link: boolean }[]>`
        SELECT draft, draft_updated_at, live_version, banner_link FROM dpdp_notices WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`;
      const versions = await tx.$queryRaw<{ version: number; publishedAt: Date; publishedBy: string | null; note: string; reconsent: boolean; sha256: string }[]>`
        SELECT v.version, v.published_at AS "publishedAt", u.display_name AS "publishedBy", v.note, v.reconsent, v.sha256
        FROM dpdp_notice_versions v LEFT JOIN users u ON u.id = v.published_by
        WHERE v.organization_id = ${orgId}::uuid AND v.website_id = ${websiteId}::uuid ORDER BY v.version DESC LIMIT 100`;
      const draft = n && Object.keys(n.draft ?? {}).length ? { ...emptyNotice(), ...n.draft } : await this.suggestion(tx, orgId, orgName, w.name);
      const contact = this.contactFrom(s, orgName);
      return {
        website: { id: w.id, name: w.name, publicKey: w.public_key }, draft, suggested: !n || !Object.keys(n.draft ?? {}).length,
        liveVersion: n?.live_version ?? null, bannerLink: n?.banner_link ?? true, draftSavedAt: n?.draft_updated_at ?? null,
        versions, contact, problems: checkNotice(draft, contact), publicPath: `/public/v1/w/${w.public_key}/notice`,
      };
    });
  }

  async saveNotice(orgId: string, actor: Actor, websiteId: string, input: { draft: NoticeDraft; bannerLink: boolean }) {
    const draft = cleanNotice(input.draft);
    return this.tx(orgId, actor, async (tx) => {
      await this.site(tx, orgId, websiteId);
      await tx.$executeRaw`
        INSERT INTO dpdp_notices (organization_id, website_id, draft, draft_updated_by, draft_updated_at, banner_link)
        VALUES (${orgId}::uuid, ${websiteId}::uuid, ${JSON.stringify(draft)}::jsonb, ${actor.userId}::uuid, now(), ${input.bannerLink})
        ON CONFLICT (organization_id, website_id) DO UPDATE SET draft = EXCLUDED.draft, draft_updated_by = EXCLUDED.draft_updated_by,
          draft_updated_at = now(), banner_link = EXCLUDED.banner_link`;
      const s = await this.settingsRow(tx, orgId);
      return { saved: true, problems: checkNotice(draft, this.contactFrom(s, await this.orgName(tx, orgId))) };
    });
  }

  async publishNotice(orgId: string, actor: Actor, websiteId: string, input: { note?: string; reconsent: boolean }) {
    const out = await this.tx(orgId, actor, async (tx) => {
      const w = await this.site(tx, orgId, websiteId);
      const [n] = await tx.$queryRaw<{ draft: NoticeDraft; live_version: number | null }[]>`
        SELECT draft, live_version FROM dpdp_notices WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid FOR UPDATE`;
      if (!n || !Object.keys(n.draft ?? {}).length) throw new BadRequestError("Save the draft first.");
      const draft = cleanNotice({ ...emptyNotice(), ...n.draft });
      const orgName = await this.orgName(tx, orgId);
      const contact = this.contactFrom(await this.settingsRow(tx, orgId), orgName);
      const errors = checkNotice(draft, contact).filter((p) => p.level === "error");
      if (errors.length) throw new BadRequestError(`The notice can't be published yet: ${errors.map((e) => e.message).join(" ")}`);
      const content: PublishedNotice = { ...draft, contact, websiteName: w.name };
      const hash = sha256(JSON.stringify(content));
      const [last] = await tx.$queryRaw<{ version: number; sha256: string }[]>`
        SELECT version, sha256 FROM dpdp_notice_versions WHERE website_id = ${websiteId}::uuid ORDER BY version DESC LIMIT 1`;
      if (last && last.sha256 === hash) throw new ConflictError(`Nothing changed since version ${last.version}.`);
      const version = (last?.version ?? 0) + 1;
      await tx.$executeRaw`
        INSERT INTO dpdp_notice_versions (organization_id, website_id, version, content, sha256, note, reconsent, published_by)
        VALUES (${orgId}::uuid, ${websiteId}::uuid, ${version}, ${JSON.stringify(content)}::jsonb, ${hash}, ${(input.note ?? "").slice(0, 2000)}, ${input.reconsent}, ${actor.userId}::uuid)`;
      await tx.$executeRaw`UPDATE dpdp_notices SET live_version = ${version} WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`;
      await this.log(tx, orgId, actor, "notice_published", "website", websiteId, { version, sha256: hash, reconsent: input.reconsent, languages: ["en", ...Object.keys(draft.translations)] });
      return { version, sha256: hash, publicKey: w.public_key };
    });
    // Ask visitors again: a new version of each banner purpose, pointing at this notice version.
    const asked: { purpose: string; version: number }[] = [];
    const failed: { purpose: string; reason: string }[] = [];
    if (input.reconsent && this.consent) {
      const cfg = await this.consent.publicConfig(orgId, websiteId);
      const keys = Object.values(categoryPurposeMap(cfg.purposes)).filter((k): k is string => !!k);
      const url = `${(this.opts.publicWebUrl ?? "").replace(/\/$/, "")}/public/v1/w/${out.publicKey}/notice?v=${out.version}`;
      for (const key of [...new Set(keys)]) {
        const p = cfg.purposes.find((x) => x.key === key);
        if (!p) continue;
        try {
          const r = await this.consent.publishVersion(orgId, { userId: actor.userId!, requestId: actor.requestId ?? null, ip: null }, key, { text: String(p.text ?? ""), noticeUrl: url });
          asked.push({ purpose: key, version: r.version });
        } catch (err) {
          failed.push({ purpose: key, reason: err instanceof Error ? err.message : "failed" });
        }
      }
    }
    return { version: out.version, sha256: out.sha256, reconsent: asked, reconsentFailed: failed, note: "Live now. The banner link follows within 5 minutes." };
  }

  async noticeVersion(orgId: string, actor: Actor, websiteId: string, version: number) {
    return this.tx(orgId, actor, async (tx) => {
      const [v] = await tx.$queryRaw<{ content: PublishedNotice; publishedAt: Date; sha256: string }[]>`
        SELECT content, published_at AS "publishedAt", sha256 FROM dpdp_notice_versions
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND version = ${version}`;
      if (!v) throw new NotFoundError("Version not found.");
      return { version, ...v };
    });
  }

  /** For the public routes: the live (or a given) version of a website's notice. */
  async publicNotice(site: { organizationId: string; websiteId: string }, version?: number) {
    return withTenant(this.db, { organizationId: site.organizationId, userId: null }, async (tx) => {
      const [v] = await tx.$queryRaw<{ version: number; content: PublishedNotice; publishedAt: Date }[]>`
        SELECT v.version, v.content, v.published_at AS "publishedAt" FROM dpdp_notice_versions v
        JOIN dpdp_notices n ON n.website_id = v.website_id AND n.organization_id = v.organization_id
        WHERE v.organization_id = ${site.organizationId}::uuid AND v.website_id = ${site.websiteId}::uuid
          AND v.version = COALESCE(${version ?? null}::int, n.live_version)`;
      return v ?? null;
    });
  }

  /** For the snippet: the notice path when a version is live and the banner should link to it. */
  async bannerNoticePath(organizationId: string, websiteId: string, publicKey: string): Promise<string | null> {
    try {
      const [n] = await withTenant(this.db, { organizationId, userId: null }, (tx) => tx.$queryRaw<{ live_version: number | null; banner_link: boolean }[]>`
        SELECT live_version, banner_link FROM dpdp_notices WHERE organization_id = ${organizationId}::uuid AND website_id = ${websiteId}::uuid`);
      return n?.live_version && n.banner_link ? `/w/${encodeURIComponent(publicKey)}/notice` : null;
    } catch {
      return null; // table missing during an upgrade: no link
    }
  }

  /** Ready-made notice text in English and eight Indian languages, with the organization's name put in. */
  async templates(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, async (tx) => noticeTemplates(await this.orgName(tx, orgId)));
  }

  static html = renderNoticeHtml;
  static localise = localise;

  // ------------------------------------------------------------------------------------------ readiness
  async readiness(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, async (tx) => {
      const s = await this.settingsRow(tx, orgId);
      const checks: Check[] = [];
      const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

      // Notice (s.5, Rule 3)
      const sites = await tx.$queryRaw<{ name: string; live: number | null; banner_link: boolean | null; langs: number | null; draft_newer: boolean }[]>`
        SELECT w.name, n.live_version AS live, n.banner_link,
               (SELECT jsonb_array_length(COALESCE((SELECT jsonb_agg(k) FROM jsonb_object_keys(v.content->'translations') k), '[]'::jsonb))
                  FROM dpdp_notice_versions v WHERE v.website_id = w.id AND v.version = n.live_version) AS langs,
               COALESCE(n.draft_updated_at > (SELECT max(published_at) FROM dpdp_notice_versions v WHERE v.website_id = w.id), false) AS draft_newer
        FROM websites w LEFT JOIN dpdp_notices n ON n.organization_id = w.organization_id AND n.website_id = w.id
        WHERE w.organization_id = ${orgId}::uuid AND w.status = 'active' ORDER BY w.name`;
      {
        const none = sites.filter((x) => !x.live);
        checks.push({ code: "NOTICE", area: "Notice and consent", ref: "s.5, Rule 3", fix: "dpdp-notice", title: "Every website has a published DPDP notice",
          status: !sites.length ? "NOT_APPLICABLE" : none.length ? "FAIL" : "PASS",
          summary: !sites.length ? "No active websites." : none.length ? `${plural(none.length, "website")} without a published notice.` : `Notices published for ${plural(sites.length, "website")}.`,
          details: [...none.map((x) => `${x.name}: no notice published`), ...sites.filter((x) => x.live && x.draft_newer).map((x) => `${x.name}: the draft has unpublished changes`)] });
        const live = sites.filter((x) => x.live);
        const englishOnly = live.filter((x) => !x.langs);
        checks.push({ code: "NOTICE_LANGUAGES", area: "Notice and consent", ref: "s.5(3)", fix: "dpdp-notice", title: "Notices can be read in Indian languages",
          status: !live.length ? "NOT_APPLICABLE" : englishOnly.length ? "WARN" : "PASS",
          summary: !live.length ? "No published notices yet." : englishOnly.length ? `${plural(englishOnly.length, "notice")} in English only. People may choose English or any language of the Eighth Schedule.` : "Every notice has at least one translation.",
          details: englishOnly.map((x) => `${x.name}: add the languages your visitors use`) });
        const unlinked = live.filter((x) => !x.banner_link);
        checks.push({ code: "NOTICE_AT_CONSENT", area: "Notice and consent", ref: "s.5(1), s.6", fix: "dpdp-notice", title: "The notice is shown where consent is asked",
          status: !live.length ? "NOT_APPLICABLE" : unlinked.length ? "WARN" : "PASS",
          summary: !live.length ? "No published notices yet." : unlinked.length ? `${plural(unlinked.length, "banner")} not linking to the notice.` : "The consent banner links to the notice on every website.",
          details: unlinked.map((x) => `${x.name}: switch on "Link from the banner" or link the notice next to your own consent forms`) });
      }

      // Consent Managers (s.6(7)-(9), Rule 4): optional for you, but consent given through one must be honoured.
      {
        const cms = await tx.$queryRaw<{ name: string; status: string; callback: boolean; rejected: number; failed: number }[]>`
          SELECT m.name, m.status, m.callback_url IS NOT NULL AS callback,
                 (SELECT count(*) FROM dpdp_consent_manager_events e WHERE e.manager_id = m.id AND e.direction = 'IN' AND e.status = 'REJECTED' AND e.created_at > now() - interval '7 days')::int AS rejected,
                 (SELECT count(*) FROM dpdp_consent_manager_events e WHERE e.manager_id = m.id AND e.direction = 'OUT' AND e.status = 'FAILED')::int AS failed
            FROM dpdp_consent_managers m WHERE m.organization_id = ${orgId}::uuid ORDER BY m.name`.catch(() => []);
        const problems = cms.flatMap((m) => [
          ...(m.status !== "ACTIVE" ? [`${m.name}: paused, so its events are refused`] : []),
          ...(m.rejected ? [`${m.name}: ${plural(m.rejected, "event")} refused in the last 7 days`] : []),
          ...(m.failed ? [`${m.name}: ${plural(m.failed, "change")} could not be passed back`] : []),
          ...(!m.callback ? [`${m.name}: no callback address, so changes people make with you directly are not passed back`] : []),
        ]);
        checks.push({ code: "CONSENT_MANAGERS", area: "Notice and consent", ref: "s.6(7)-(9), Rule 4", fix: "dpdp-consent-managers", title: "Consent given through a Consent Manager is honoured",
          status: !cms.length ? "NOT_APPLICABLE" : problems.length ? "WARN" : "PASS",
          summary: !cms.length ? "No Consent Manager connected. When your users choose a registered Consent Manager, connect it so their choices reach your consent records."
            : problems.length ? `${plural(problems.length, "thing")} to check.` : `${plural(cms.length, "Consent Manager")} connected and in sync.`,
          details: problems });
      }

      // Contact person (s.8(9), Rule 9) and grievances (s.13, Rule 14)
      checks.push({ code: "CONTACT", area: "Rights and grievances", ref: "s.8(9), Rule 9", fix: "dpdp-settings", title: "A contact person (or DPO) is published",
        status: !s.contactName || (!s.contactEmail && !s.contactPhone) ? "FAIL" : s.isSdf && s.contactRole !== "DPO" ? "WARN" : "PASS",
        summary: !s.contactName || (!s.contactEmail && !s.contactPhone) ? "Add the name and email or phone of the person who answers questions about personal data."
          : s.isSdf && s.contactRole !== "DPO" ? "Significant Data Fiduciaries must name a Data Protection Officer." : `${s.contactRole === "DPO" ? "Data Protection Officer" : "Contact"}: ${s.contactName}.`, details: [] });
      {
        const [late] = await tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM privacy_requests WHERE organization_id = ${orgId}::uuid
            AND status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED') AND created_at < now() - interval '90 days'`.catch(() => [{ n: 0 }]);
        checks.push({ code: "GRIEVANCE", area: "Rights and grievances", ref: "s.13, Rule 14(3)", fix: "dsr", title: "Requests and grievances are answered within 90 days",
          status: late!.n ? "FAIL" : "PASS",
          summary: late!.n ? `${plural(late!.n, "request")} open for more than 90 days.` : `Nothing open for more than 90 days. Your stated period is ${s.grievanceDays} days.`, details: [] });
      }

      // The period you publish must match the deadline the request clock really uses (Rule 14(3)).
      {
        const pol = await tx.$queryRaw<{ jurisdiction: string; days: number }[]>`
          SELECT jurisdiction, response_days AS days FROM dsr_sla_policies
           WHERE organization_id = ${orgId}::uuid AND request_type = 'GRIEVANCE' AND jurisdiction IN ('IN', 'DEFAULT')
           ORDER BY (jurisdiction = 'IN') DESC LIMIT 1`.catch(() => []);
        const days = pol[0]?.days ?? null;
        checks.push({ code: "GRIEVANCE_CLOCK", area: "Rights and grievances", ref: "Rule 14(3)", fix: "dsr", title: "Your published reply period matches the real deadline",
          status: days === null ? "WARN" : days > 90 || days > s.grievanceDays ? "FAIL" : "PASS",
          summary: days === null ? "No deadline policy exists yet. It is created the first time a request starts its workflow."
            : days > 90 ? `Requests are given ${days} days. The limit is 90.`
            : days > s.grievanceDays ? `You publish ${s.grievanceDays} days but requests are given ${days}. Shorten the request deadline or publish ${days} days.`
            : `You publish ${s.grievanceDays} days and requests are given ${days}.`, details: [] });
      }

      // Breaches (s.8(6), Rule 7)
      {
        const rows = await tx.$queryRaw<{ n: number; overdue: number }[]>`
          SELECT count(*)::int AS n,
                 count(*) FILTER (WHERE EXISTS (SELECT 1 FROM breach_deadlines d WHERE d.incident_id = i.id AND d.met_at IS NULL AND NOT d.waived
                   AND COALESCE(d.extended_to, d.due_at) < now()))::int AS overdue
          FROM breach_incidents i WHERE i.organization_id = ${orgId}::uuid AND i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE')`.catch(() => [{ n: 0, overdue: 0 }]);
        const b = rows[0]!;
        checks.push({ code: "BREACHES", area: "Breaches", ref: "s.8(6), Rule 7", fix: "breaches", title: "Open breaches are within their deadlines",
          status: b.overdue ? "FAIL" : "PASS", summary: b.overdue ? `${plural(b.overdue, "breach", "breaches")} past a reporting deadline.` : b.n ? `${plural(b.n, "open breach", "open breaches")}, all on time.` : "No open breaches.", details: [] });
      }

      // Retention and erasure (s.8(7), Rule 8)
      {
        const rules = await tx.$queryRaw<{ name: string; third_schedule: boolean; notify: boolean }[]>`
          SELECT name, third_schedule, notify FROM dpdp_retention_rules WHERE organization_id = ${orgId}::uuid AND active`;
        checks.push({ code: "RETENTION_RULES", area: "Retention and erasure", ref: "s.8(7)", fix: "dpdp-retention", title: "Retention periods are set for your purposes",
          status: rules.length ? "PASS" : "FAIL", summary: rules.length ? `${plural(rules.length, "retention rule")} active.` : "No retention rules yet. Personal data must be erased once its purpose is served.", details: [] });
        if (s.thirdSchedule !== "NONE") {
          const ok = rules.some((r) => r.third_schedule && r.notify);
          checks.push({ code: "THIRD_SCHEDULE", area: "Retention and erasure", ref: "Rule 8(1), Third Schedule", fix: "dpdp-retention", title: "Three-year erasure for inactive users is switched on",
            status: ok ? "PASS" : "FAIL", summary: ok ? "A Third Schedule rule with the 48-hour notice is active." : "You are in a Third Schedule class: add the three-year rule (the page has a ready-made one).", details: [] });
        }
        const [e] = await tx.$queryRaw<{ unnotified: number; overdue: number; due: number }[]>`
          SELECT count(*) FILTER (WHERE status = 'ACTIVE' AND due_at IS NOT NULL AND due_at < now() + interval '48 hours'
                   AND EXISTS (SELECT 1 FROM dpdp_retention_rules r WHERE r.id = s.rule_id AND r.notify))::int AS unnotified,
                 count(*) FILTER (WHERE status = 'DUE' AND due_at < now() - interval '7 days')::int AS overdue,
                 count(*) FILTER (WHERE status = 'DUE')::int AS due
          FROM dpdp_retention_subjects s WHERE organization_id = ${orgId}::uuid`;
        checks.push({ code: "ERASURE", area: "Retention and erasure", ref: "s.8(7), Rule 8(2)", fix: "dpdp-retention", title: "People are told 48 hours ahead and data is erased on time",
          status: e!.overdue || e!.unnotified ? "FAIL" : e!.due ? "WARN" : "PASS",
          summary: e!.unnotified ? `${plural(e!.unnotified, "person", "people")} due for erasure within 48 hours could not be told (no email and no webhook).`
            : e!.overdue ? `${plural(e!.overdue, "erasure")} due more than 7 days ago and not confirmed.`
            : e!.due ? `${plural(e!.due, "erasure")} due now; confirm them once done.` : "No erasures waiting.", details: [] });
      }

      // Children (s.9, Rules 10 and 12) and lawful guardians (Rule 11)
      {
        const [g] = await tx.$queryRaw<{ total: number; waiting: number }[]>`
          SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'SUBMITTED' AND submitted_at < now() - interval '3 days')::int AS waiting
          FROM dpdp_guardian_requests WHERE organization_id = ${orgId}::uuid`;
        const exempt = s.exemptions.length;
        checks.push({ code: "CHILDREN", area: "Children and guardians", ref: "s.9(1), Rules 10 and 12", fix: "dpdp-guardians", title: "Verifiable parental consent before processing a child's data",
          status: s.children === "NO" ? "NOT_APPLICABLE" : g!.total || exempt ? (g!.waiting ? "WARN" : "PASS") : "WARN",
          summary: s.children === "NO" ? "You said your services are not used by children (under 18)."
            : g!.waiting ? `${plural(g!.waiting, "parent's request", "parents' requests")} waiting for review for more than 3 days.`
            : g!.total ? `Parental consent in use (${plural(g!.total, "request")}).`
            : exempt ? `Fourth Schedule exemption recorded (${s.exemptions.join(", ")}).`
            : "Children may use your services: send parental-consent requests from your sign-up flow (API) or from ANTIMORA.", details: [] });
        if (s.disabilityGuardians) {
          checks.push({ code: "GUARDIANS", area: "Children and guardians", ref: "s.9, Rule 11", fix: "dpdp-guardians", title: "Lawful guardians are verified against their appointment",
            status: "PASS", summary: "Guardian requests ask for the court, authority or local level committee order and are reviewed by your team.", details: [] });
        }
      }

      // Things a person confirms
      const flags = { isSdf: s.isSdf, children: s.children, thirdSchedule: s.thirdSchedule, disability: s.disabilityGuardians };
      // The processor-contract item is confirmed by a person, but the vendor register can show whether it holds up.
      const vend = await tx.$queryRaw<{ name: string; signed: boolean }[]>`
        SELECT v.name, (v.agreement_status = 'SIGNED') AS signed FROM vendors v
         WHERE v.organization_id = ${orgId}::uuid AND v.status <> 'OFFBOARDED' AND jsonb_array_length(vendor_all_data_types(v.id, v.data_types)) > 0
         ORDER BY v.name`.catch(() => [] as { name: string; signed: boolean }[]);
      const unsigned = vend.filter((x) => !x.signed);
      for (const a of ATTESTATIONS.filter((x) => !x.when || x.when(flags))) {
        const at = s.attestations[a.code];
        if (a.code === "PROCESSOR_CONTRACTS" && vend.length) {
          const live = unsigned.length ? `${plural(unsigned.length, "vendor")} handling personal data ${unsigned.length === 1 ? "has" : "have"} no signed agreement in the vendor register: ${unsigned.slice(0, 5).map((x) => x.name).join(", ")}${unsigned.length > 5 ? " and more" : ""}.` : `All ${plural(vend.length, "vendor")} handling personal data have a signed agreement in the vendor register.`;
          checks.push({ code: a.code, area: a.area, ref: a.ref, fix: "vendor-risk", title: a.title, manual: true, note: at?.note ?? "", confirmedAt: at?.done ? at.at : null,
            status: at?.done && !unsigned.length ? "PASS" : "WARN",
            summary: `${at?.done ? `Confirmed ${at.at.slice(0, 10)}${at.note ? `: ${at.note}` : ""}. ` : ""}${live}${!at?.done && !unsigned.length ? " Confirm this item once you have checked the contracts include security safeguards and erasure." : ""}`, details: [] });
          continue;
        }
        checks.push({ code: a.code, area: a.area, ref: a.ref, fix: "", title: a.title, manual: true, note: at?.note ?? "", confirmedAt: at?.done ? at.at : null,
          status: at?.done ? "PASS" : "WARN", summary: at?.done ? `Confirmed ${at.at.slice(0, 10)}${at.note ? `: ${at.note}` : ""}` : a.help, details: [] });
      }

      // Weighted by risk (dpdp.priority.ts): a warning earns half, a failure nothing.
      const score = weightedScore(checks);
      const daysLeft = Math.ceil((Date.parse(`${DPDP_DATES.coreDuties}T00:00:00+05:30`) - Date.now()) / 86_400_000);
      const n = (k: string) => checks.filter((c) => c.status === k).length;
      // One history point per day, the last result of that day (India time).
      if (score !== null) {
        await tx.$executeRaw`
          INSERT INTO dpdp_readiness_history (organization_id, day, score, passing, warnings, failing)
          VALUES (${orgId}::uuid, (now() AT TIME ZONE 'Asia/Kolkata')::date, ${score}, ${n("PASS")}, ${n("WARN")}, ${n("FAIL")})
          ON CONFLICT (organization_id, day) DO UPDATE SET score = EXCLUDED.score, passing = EXCLUDED.passing,
            warnings = EXCLUDED.warnings, failing = EXCLUDED.failing, updated_at = now()`.catch(() => 0);
      }
      const history = await tx.$queryRaw<{ day: Date; score: number }[]>`
        SELECT day, score FROM dpdp_readiness_history WHERE organization_id = ${orgId}::uuid AND day > (now() AT TIME ZONE 'Asia/Kolkata')::date - 90
        ORDER BY day`.catch(() => [] as { day: Date; score: number }[]);
      return {
        generatedAt: new Date().toISOString(), score, verdict: band(score), daysLeft, dates: DPDP_DATES, boardUrl: BOARD_URL, settings: s,
        actions: nextActions(checks), history: history.map((h) => ({ day: h.day.toISOString().slice(0, 10), score: h.score })),
        counts: { PASS: 0, WARN: 0, FAIL: 0, NOT_APPLICABLE: 0, ...Object.fromEntries(["PASS", "WARN", "FAIL", "NOT_APPLICABLE"].map((k) => [k, checks.filter((c) => c.status === k).length])) },
        checks,
      };
    });
  }
}
