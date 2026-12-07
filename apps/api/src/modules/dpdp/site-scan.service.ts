import { AppError, NotFoundError } from "../../common/errors.js";
import type { Db } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import { DpdpBase, type Actor } from "./dpdp.service.js";
import { scanSite } from "./site-scanner.js";

export const SCANS_PER_HOUR = 20;
type Scan = Awaited<ReturnType<typeof scanSite>>;

/** Website DPDP scans, saved per organization so they can be compared and printed. */
export class SiteScanService extends DpdpBase {
  constructor(db: Db, audit: AuditService, private readonly scan: (url: string) => Promise<Scan> = scanSite) {
    super(db, audit);
  }

  async run(orgId: string, actor: Actor, url: string) {
    const [recent] = await this.tx(orgId, actor, (tx) => tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM dpdp_site_scans WHERE organization_id = ${orgId}::uuid AND created_at > now() - interval '1 hour'`);
    if ((recent?.n ?? 0) >= SCANS_PER_HOUR) throw new AppError(429, "scan_limit", `You can scan ${SCANS_PER_HOUR} websites an hour. Try again later.`);
    const result = await this.scan(url.trim());
    const id = uuidv7();
    await this.tx(orgId, actor, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO dpdp_site_scans (id, organization_id, url, final_url, score, result, created_by)
        VALUES (${id}::uuid, ${orgId}::uuid, ${url.trim().slice(0, 2000)}, ${result.finalUrl}, ${result.score}, ${JSON.stringify(result)}::jsonb, ${actor.userId}::uuid)`;
      await this.log(tx, orgId, actor, "dpdp_site_scanned", "dpdp_site_scan", id, { url: result.finalUrl, score: result.score });
    });
    return { id, createdAt: new Date().toISOString(), ...result };
  }

  async list(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, async (tx) => ({
      data: (await tx.$queryRaw<{ id: string; url: string; final_url: string | null; score: number | null; created_at: Date }[]>`
        SELECT id, url, final_url, score, created_at FROM dpdp_site_scans WHERE organization_id = ${orgId}::uuid ORDER BY created_at DESC LIMIT 50`)
        .map((r) => ({ id: r.id, url: r.url, finalUrl: r.final_url, score: r.score, createdAt: r.created_at })),
    }));
  }

  async get(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      const [r] = await tx.$queryRaw<{ id: string; result: Scan; created_at: Date }[]>`
        SELECT id, result, created_at FROM dpdp_site_scans WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      if (!r) throw new NotFoundError("This scan was not found.");
      return { id: r.id, createdAt: r.created_at, ...r.result };
    });
  }

  async remove(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      await tx.$executeRaw`DELETE FROM dpdp_site_scans WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      return { ok: true };
    });
  }
}
