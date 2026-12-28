import { TtlCache } from "../../common/ttl-cache.js";
import { BadRequestError } from "../../common/errors.js";
import { withTenant, withUser, type Db } from "../../database/index.js";
import type { PermissionResolver } from "../permissions/index.js";

export interface ProfileInput { agencyName: string; contactEmail: string; website: string; footerText: string; showOnReports: boolean; logoDataUrl?: string | null | undefined }
export const MAX_LOGO_BYTES = 60 * 1024;

/** Reads a PNG or JPEG data URL. Anything else (SVG, GIF, scripts) is refused, and the bytes must really start like that image type. */
export function parseLogo(dataUrl: string): { type: "image/png" | "image/jpeg"; bytes: Buffer } {
  const m = /^data:(image\/png|image\/jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw new BadRequestError("Use a PNG or JPG logo.");
  const bytes = Buffer.from(m[2]!, "base64");
  if (!bytes.length || bytes.length > MAX_LOGO_BYTES) throw new BadRequestError("The logo must be smaller than 60 KB.");
  const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if ((m[1] === "image/png" && !png) || (m[1] === "image/jpeg" && !jpg)) throw new BadRequestError("That file is not a valid image.");
  return { type: m[1] as "image/png" | "image/jpeg", bytes };
}

export interface ClientRow {
  id: string; name: string; slug: string; role: string; roleName: string; region: string;
  /** "ok" when the figures below are real; otherwise why they are missing. */
  access: "ok" | "limited" | "locked";
  note?: string;
  score: number | null; scoreDay: string | null; scoreChange: number | null;
  openRequests: number | null; overdueRequests: number | null;
  openBreaches: number | null; expiredDocuments: number | null; expiringDocuments: number | null;
  needsAttention: boolean; reasons: string[];
}

/** Needs attention when something is overdue, a breach is open, a document has expired, or the score is low. Pure, for tests. */
export function attention(r: Pick<ClientRow, "score" | "overdueRequests" | "openBreaches" | "expiredDocuments">): string[] {
  const out: string[] = [];
  if ((r.overdueRequests ?? 0) > 0) out.push(`${r.overdueRequests} overdue privacy ${r.overdueRequests === 1 ? "request" : "requests"}`);
  if ((r.openBreaches ?? 0) > 0) out.push(`${r.openBreaches} open ${r.openBreaches === 1 ? "breach" : "breaches"}`);
  if ((r.expiredDocuments ?? 0) > 0) out.push(`${r.expiredDocuments} expired ${r.expiredDocuments === 1 ? "document" : "documents"}`);
  if (r.score !== null && r.score < 60) out.push(`readiness score ${r.score}`);
  return out;
}

/**
 * Consultant console: an agency sees all the companies it belongs to in one list. Nothing new is shared:
 * every figure is read with the person's own permissions in that company, so a client that gave only limited access shows less.
 */
export class ConsultantService {
  private readonly cache = new TtlCache<ClientRow[]>(30_000, 500);
  constructor(private readonly db: Db, private readonly resolver: PermissionResolver) {}

  async clients(userId: string, fresh = false): Promise<ClientRow[]> {
    if (fresh) this.cache.clear();
    return this.cache.get(userId, () => this.load(userId));
  }

  private async load(userId: string): Promise<ClientRow[]> {
    const mine = await withUser(this.db, userId, (tx) => tx.membership.findMany({
      where: { userId, status: "active", organization: { status: "active" } },
      select: { organization: { select: { id: true, name: true, slug: true, dataRegion: true } }, role: { select: { key: true, name: true } } },
      orderBy: { createdAt: "asc" }, take: 200,
    }));
    const out: ClientRow[] = new Array(mine.length);
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < mine.length; i = next++) out[i] = await this.one(userId, mine[i]!);
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return out.sort((a, b) => Number(b.needsAttention) - Number(a.needsAttention) || a.name.localeCompare(b.name));
  }

  private async one(userId: string, m: { organization: { id: string; name: string; slug: string; dataRegion: string }; role: { key: string; name: string } }): Promise<ClientRow> {
    const base: ClientRow = { id: m.organization.id, name: m.organization.name, slug: m.organization.slug, role: m.role.key, roleName: m.role.name, region: m.organization.dataRegion,
      access: "ok", score: null, scoreDay: null, scoreChange: null, openRequests: null, overdueRequests: null, openBreaches: null, expiredDocuments: null, expiringDocuments: null, needsAttention: false, reasons: [] };
    let perms: ReadonlySet<string>;
    try {
      const ctx = await this.resolver.resolve(m.organization.id, userId);
      if (!ctx) return { ...base, access: "locked", note: "No access" };
      perms = ctx.permissions;
    } catch {
      return { ...base, access: "locked", note: "This company needs two-step sign-in or restricts who can sign in. Open it to see why." };
    }
    const comp = perms.has("compliance:read"), dsr = perms.has("dsr:read");
    if (!comp && !dsr) return { ...base, access: "limited", note: "Your role here does not include compliance figures." };
    try {
      const org = m.organization.id;
      const r = await withTenant(this.db, { organizationId: org, userId }, async (tx) => {
        const o: Partial<ClientRow> = {};
        if (comp) {
          const h = await tx.$queryRaw<{ day: Date; score: number }[]>`SELECT day, score FROM dpdp_readiness_history WHERE organization_id = ${org}::uuid ORDER BY day DESC LIMIT 2`;
          if (h[0]) { o.score = h[0].score; o.scoreDay = h[0].day.toISOString().slice(0, 10); o.scoreChange = h[1] ? h[0].score - h[1].score : null; }
          const [b] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_incidents WHERE organization_id = ${org}::uuid AND closed_at IS NULL`;
          o.openBreaches = b?.n ?? 0;
          const [d] = await tx.$queryRaw<{ expired: number; expiring: number }[]>`
            SELECT count(*) FILTER (WHERE expires_on < (now() AT TIME ZONE 'UTC')::date)::int AS expired,
                   count(*) FILTER (WHERE expires_on >= (now() AT TIME ZONE 'UTC')::date AND expires_on <= (now() AT TIME ZONE 'UTC')::date + remind_days)::int AS expiring
              FROM library_documents WHERE organization_id = ${org}::uuid AND archived_at IS NULL AND expires_on IS NOT NULL`;
          o.expiredDocuments = d?.expired ?? 0; o.expiringDocuments = d?.expiring ?? 0;
        }
        if (dsr) {
          const [p] = await tx.$queryRaw<{ open: number; overdue: number }[]>`
            SELECT count(*)::int AS open, count(*) FILTER (WHERE due_at < now())::int AS overdue
              FROM privacy_requests WHERE organization_id = ${org}::uuid AND status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED')`;
          o.openRequests = p?.open ?? 0; o.overdueRequests = p?.overdue ?? 0;
        }
        return o;
      });
      const row = { ...base, ...r, access: (comp && dsr ? "ok" : "limited") as ClientRow["access"] };
      row.reasons = attention(row);
      row.needsAttention = row.reasons.length > 0;
      if (row.access === "limited") row.note = "Some figures are hidden by your role here.";
      return row;
    } catch {
      return { ...base, access: "locked", note: "The figures could not be loaded. Try again in a moment." };
    }
  }

  // ---- Agency profile (one per person) ----
  async getProfile(userId: string) {
    const [p] = await withUser(this.db, userId, (tx) => tx.$queryRaw<{ agency_name: string; contact_email: string; website: string; footer_text: string; show_on_reports: boolean; logo: Buffer | null; logo_type: string | null }[]>`
      SELECT agency_name, contact_email, website, footer_text, show_on_reports, logo, logo_type FROM consultant_profiles WHERE user_id = ${userId}::uuid`);
    if (!p) return null;
    return { agencyName: p.agency_name, contactEmail: p.contact_email, website: p.website, footerText: p.footer_text, showOnReports: p.show_on_reports,
      logoDataUrl: p.logo && p.logo_type ? `data:${p.logo_type};base64,${Buffer.from(p.logo).toString("base64")}` : null };
  }

  async saveProfile(userId: string, i: ProfileInput) {
    const logo = i.logoDataUrl ? parseLogo(i.logoDataUrl) : null;
    await withUser(this.db, userId, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO consultant_profiles (user_id, agency_name, contact_email, website, footer_text, show_on_reports, logo, logo_type)
        VALUES (${userId}::uuid, ${i.agencyName}, ${i.contactEmail}, ${i.website}, ${i.footerText}, ${i.showOnReports}, ${logo?.bytes ?? null}, ${logo?.type ?? null})
        ON CONFLICT (user_id) DO UPDATE SET agency_name = EXCLUDED.agency_name, contact_email = EXCLUDED.contact_email, website = EXCLUDED.website, footer_text = EXCLUDED.footer_text,
          show_on_reports = EXCLUDED.show_on_reports, updated_at = now(),
          logo = CASE WHEN ${i.logoDataUrl === undefined} THEN consultant_profiles.logo ELSE EXCLUDED.logo END,
          logo_type = CASE WHEN ${i.logoDataUrl === undefined} THEN consultant_profiles.logo_type ELSE EXCLUDED.logo_type END`;
    });
    this.cache.clear();
    return this.getProfile(userId);
  }

  async removeProfile(userId: string) {
    await withUser(this.db, userId, (tx) => tx.$executeRaw`DELETE FROM consultant_profiles WHERE user_id = ${userId}::uuid`);
  }
}
