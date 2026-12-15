import { withTenant, type Db } from "../../database/index.js";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import type { AuditService } from "../audit/audit.service.js";
import type { BannerSettings } from "./banner.schemas.js";
import { checkBanner } from "./banner-check.js";

export class BannerPlusService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  private tx<T>(orgId: string, userId: string, fn: Parameters<typeof withTenant<T>>[2]) { return withTenant(this.db, { organizationId: orgId, userId }, fn); }

  async versions(orgId: string, userId: string, websiteId: string) {
    return this.tx(orgId, userId, async (tx) => {
      const rows = await tx.$queryRaw<{ version: number; published_at: Date; by: string | null; note: string | null; settings: BannerSettings }[]>`
        SELECT v.version, v.published_at, u.display_name AS by, v.note, v.settings FROM banner_versions v LEFT JOIN users u ON u.id = v.published_by
        WHERE v.organization_id = ${orgId}::uuid AND v.website_id = ${websiteId}::uuid ORDER BY v.version DESC LIMIT 50`;
      const [cur] = await tx.$queryRaw<{ version: number }[]>`SELECT version FROM website_banner_settings WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`;
      return { current: cur?.version ?? 0, data: rows.map((r) => ({ version: r.version, publishedAt: r.published_at.toISOString(), publishedBy: r.by, note: r.note, languages: r.settings.languages ?? ["en"], abTest: !!r.settings.ab?.enabled, layout: r.settings.design?.layout ?? "box" })) };
    });
  }

  /** Puts an earlier published version back into the draft. Nothing goes live until it is published again. */
  async restore(orgId: string, userId: string, websiteId: string, version: number, requestId: string | null) {
    return this.tx(orgId, userId, async (tx) => {
      const [v] = await tx.$queryRaw<{ settings: BannerSettings }[]>`
        SELECT settings FROM banner_versions WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND version = ${version}`;
      if (!v) throw new NotFoundError("That version was not found.");
      await tx.$executeRaw`
        INSERT INTO website_banner_settings (organization_id, website_id, draft, updated_by) VALUES (${orgId}::uuid, ${websiteId}::uuid, ${JSON.stringify(v.settings)}::jsonb, ${userId}::uuid)
        ON CONFLICT (organization_id, website_id) DO UPDATE SET draft = EXCLUDED.draft, updated_at = now(), updated_by = EXCLUDED.updated_by`;
      await this.audit.record(tx, { organizationId: orgId, actorUserId: userId, actorType: "user", action: "banner.restored", resourceType: "website", resourceId: websiteId, requestId, sourceIp: null, metadata: { version } });
      return { restored: version };
    });
  }

  /** Ends an A/B test by keeping version B (its look and wording become the banner) or version A. Goes to the draft only. */
  async endTest(orgId: string, userId: string, websiteId: string, keep: "A" | "B") {
    return this.tx(orgId, userId, async (tx) => {
      const [row] = await tx.$queryRaw<{ draft: BannerSettings }[]>`SELECT draft FROM website_banner_settings WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`;
      const d = row?.draft;
      if (!d?.ab?.enabled) throw new BadRequestError("There is no A/B test running in the draft.");
      const next: BannerSettings = { ...d };
      if (keep === "B" && d.ab.b) {
        next.design = { ...(d.design ?? {}), ...(d.ab.b.design ?? {}) };
        const texts: NonNullable<BannerSettings["texts"]> = { ...(d.texts ?? {}) };
        for (const [lang, t] of Object.entries(d.ab.b.texts ?? {})) (texts as Record<string, unknown>)[lang] = { ...((texts as Record<string, object>)[lang] ?? {}), ...t };
        next.texts = texts;
      }
      delete next.ab;
      await tx.$executeRaw`UPDATE website_banner_settings SET draft = ${JSON.stringify(next)}::jsonb, updated_at = now(), updated_by = ${userId}::uuid WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`;
      return { kept: keep };
    });
  }

  async check(orgId: string, userId: string, websiteId: string) {
    return this.tx(orgId, userId, async (tx) => {
      const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM websites WHERE organization_id = ${orgId}::uuid AND id = ${websiteId}::uuid`;
      if (!w) throw new NotFoundError("Website not found.");
      const [s] = await tx.$queryRaw<{ draft: BannerSettings }[]>`SELECT draft FROM website_banner_settings WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`;
      const findings = checkBanner(s?.draft ?? {});
      return { findings, problems: findings.filter((f) => f.level === "problem").length, warnings: findings.filter((f) => f.level === "warning").length };
    });
  }
}
