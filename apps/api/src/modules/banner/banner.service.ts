import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { NotFoundError } from "../../common/errors.js";
import type { AuditService } from "../audit/audit.service.js";
import type { BannerSettings } from "./banner.schemas.js";

export interface BannerActor { userId: string; requestId?: string | null }

/** Banner settings per website: edit a draft, publish it to the snippet. */
export class BannerService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  private tx<T>(orgId: string, userId: string | null, fn: (tx: TenantTx) => Promise<T>) {
    return withTenant(this.db, { organizationId: orgId, userId }, fn);
  }

  private async site(tx: TenantTx, orgId: string, websiteId: string) {
    const [w] = await tx.$queryRaw<{ id: string; name: string; public_key: string | null }[]>`
      SELECT id, name, public_key FROM websites WHERE organization_id = ${orgId}::uuid AND id = ${websiteId}::uuid`;
    if (!w) throw new NotFoundError("Website not found.");
    return w;
  }

  get(orgId: string, actor: BannerActor, websiteId: string) {
    return this.tx(orgId, actor.userId, async (tx) => {
      const w = await this.site(tx, orgId, websiteId);
      const [s] = await tx.$queryRaw<{ draft: BannerSettings; published: BannerSettings | null; version: number; updated_at: Date; published_at: Date | null; published_by_name: string | null }[]>`
        SELECT b.draft, b.published, b.version, b.updated_at, b.published_at, u.display_name AS published_by_name
        FROM website_banner_settings b LEFT JOIN users u ON u.id = b.published_by
        WHERE b.organization_id = ${orgId}::uuid AND b.website_id = ${websiteId}::uuid`;
      return {
        websiteId, websiteName: w.name, publicKey: w.public_key,
        draft: s?.draft ?? {}, published: s?.published ?? null, version: s?.version ?? 0,
        updatedAt: s?.updated_at ?? null, publishedAt: s?.published_at ?? null, publishedBy: s?.published_by_name ?? null,
        unpublishedChanges: !!s && JSON.stringify(s.draft) !== JSON.stringify(s.published ?? {}),
      };
    });
  }

  saveDraft(orgId: string, actor: BannerActor, websiteId: string, draft: BannerSettings) {
    return this.tx(orgId, actor.userId, async (tx) => {
      await this.site(tx, orgId, websiteId);
      await tx.$executeRaw`
        INSERT INTO website_banner_settings (organization_id, website_id, draft, updated_by)
        VALUES (${orgId}::uuid, ${websiteId}::uuid, ${JSON.stringify(draft)}::jsonb, ${actor.userId}::uuid)
        ON CONFLICT (organization_id, website_id) DO UPDATE SET draft = EXCLUDED.draft, updated_at = now(), updated_by = EXCLUDED.updated_by`;
      return { saved: true };
    });
  }

  publish(orgId: string, actor: BannerActor, websiteId: string) {
    return this.tx(orgId, actor.userId, async (tx) => {
      await this.site(tx, orgId, websiteId);
      const [row] = await tx.$queryRaw<{ version: number }[]>`
        INSERT INTO website_banner_settings (organization_id, website_id, draft, published, version, updated_by, published_at, published_by)
        VALUES (${orgId}::uuid, ${websiteId}::uuid, '{}'::jsonb, '{}'::jsonb, 1, ${actor.userId}::uuid, now(), ${actor.userId}::uuid)
        ON CONFLICT (organization_id, website_id) DO UPDATE SET published = website_banner_settings.draft,
          version = website_banner_settings.version + 1, published_at = now(), published_by = EXCLUDED.published_by
        RETURNING version`;
      await tx.$executeRaw`
        INSERT INTO banner_versions (organization_id, website_id, version, settings, published_by)
        SELECT organization_id, website_id, version, published, ${actor.userId}::uuid FROM website_banner_settings
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid ON CONFLICT DO NOTHING`;
      await this.audit.record(tx, {
        organizationId: orgId, actorUserId: actor.userId, actorType: "user", action: "banner.published", resourceType: "website",
        resourceId: websiteId, requestId: actor.requestId ?? null, sourceIp: null, metadata: { version: row!.version },
      });
      const hooks = await tx.webhookEndpoint.findMany({ where: { organizationId: orgId, isActive: true, events: { has: "banner.published" } }, select: { id: true } });
      if (hooks.length) {
        await tx.webhookDelivery.createMany({ data: hooks.map((h) => ({ organizationId: orgId, endpointId: h.id, eventType: "banner.published", payload: { websiteId, version: row!.version } })) });
      }
      return { version: row!.version, note: "Live within 5 minutes (the snippet is cached by browsers for up to 5 minutes)." };
    });
  }
}

/** The published settings for the snippet, or null (built-in defaults). Never throws. */
export async function publishedBanner(db: Db, orgId: string, websiteId: string): Promise<Record<string, unknown> | null> {
  try {
    return await withTenant(db, { organizationId: orgId, userId: null }, async (tx) => {
      const [r] = await tx.$queryRaw<{ published: Record<string, unknown> | null }[]>`
        SELECT published FROM website_banner_settings WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`;
      return r?.published ?? null;
    });
  } catch {
    return null;
  }
}
