import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import type { AuditService } from "../audit/audit.service.js";

/**
 * IAB TCF v2.2 and GPP.
 *  - Global Vendor List: downloaded from IAB Europe at most once a day and kept in the database; a bundled
 *    snapshot is used until the first download succeeds.
 *  - Per website: TCF / GPP switches, the CMP ID IAB issues on registration (0 = not registered yet),
 *    the regions where TCF applies, and which vendors the website works with.
 */
const GVL_URL = "https://vendor-list.consensu.org/v3/vendor-list.json";
const DAY = 86_400_000;
// apps/api/{src|dist}/modules/iab -> apps/api/src/modules/iab/assets (assets are not compiled)
const ASSETS = fileURLToPath(new URL("../../../src/modules/iab/assets/", import.meta.url));

type Gvl = { vendorListVersion: number; tcfPolicyVersion: number; lastUpdated?: string; vendors: Record<string, { id: number; name: string; deletedDate?: string } & Record<string, unknown>> } & Record<string, unknown>;
export interface IabSettings {
  tcfEnabled: boolean; gppEnabled: boolean; cmpId: number; cmpVersion: number; publisherCc: string;
  tcfRegions: string[]; vendorIds: number[]; gppStateSections: boolean;
}
const DEFAULTS: IabSettings = { tcfEnabled: false, gppEnabled: false, cmpId: 0, cmpVersion: 1, publisherCc: "IN", tcfRegions: ["EU", "UK"], vendorIds: [], gppStateSections: true };

let assetCache: { bundle: string; stubs: string; version: string } | null = null;
/** The IAB browser module and the official stubs (read once). */
export function iabAssets() {
  if (!assetCache) {
    const bundle = readFileSync(`${ASSETS}consentos-iab.js`, "utf8");
    const stubs = `${readFileSync(`${ASSETS}tcf-stub.js`, "utf8")}\n${readFileSync(`${ASSETS}gpp-stub.js`, "utf8")}\n`;
    assetCache = { bundle, stubs, version: createHash("sha1").update(bundle).digest("hex").slice(0, 10) };
  }
  return assetCache;
}

let memo: { gvl: Gvl; source: "live" | "bundled"; at: number } | null = null;
let lastAttempt = 0;
let inflight: Promise<void> | null = null;

function valid(j: unknown): j is Gvl {
  const g = j as Gvl;
  return !!g && typeof g.vendorListVersion === "number" && typeof g.tcfPolicyVersion === "number" && !!g.vendors && typeof g.vendors === "object"
    && !!g.purposes && !!g.specialFeatures;
}

/** Latest Global Vendor List: memory, then database, then IAB (daily), then the bundled snapshot. Never throws. */
export async function latestGvl(db: Db): Promise<{ gvl: Gvl; source: "live" | "bundled" }> {
  const now = Date.now();
  if (memo && now - memo.at < DAY) return memo;
  try {
    const [row] = await withTenant(db, { organizationId: "00000000-0000-4000-8000-000000000000", userId: null }, (tx) =>
      tx.$queryRaw<{ data: Gvl; fetched_at: Date }[]>`SELECT data, fetched_at FROM iab_vendor_lists ORDER BY version DESC LIMIT 1`);
    if (row) memo = { gvl: row.data, source: "live", at: new Date(row.fetched_at).getTime() };
  } catch { /* table missing or db down: fall through */ }
  if ((!memo || now - memo.at >= DAY) && now - lastAttempt > 3_600_000) {
    lastAttempt = now;
    inflight ??= (async () => {
      try {
        const res = await fetch(GVL_URL, { signal: AbortSignal.timeout(20_000), headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j: unknown = await res.json();
        if (!valid(j)) throw new Error("unexpected vendor list format");
        await withTenant(db, { organizationId: "00000000-0000-4000-8000-000000000000", userId: null }, (tx) => tx.$executeRaw`
          INSERT INTO iab_vendor_lists (version, tcf_policy_version, last_updated, data)
          VALUES (${j.vendorListVersion}, ${j.tcfPolicyVersion}, ${j.lastUpdated ? new Date(j.lastUpdated) : null}, ${JSON.stringify(j)}::jsonb)
          ON CONFLICT (version) DO NOTHING`);
        memo = { gvl: j, source: "live", at: Date.now() };
      } catch { /* keep what we have; retried within the hour */ }
      finally { inflight = null; }
    })();
    // Answer at once with what we have; the download finishes in the background.
    if (!memo) await inflight;
  }
  if (memo) return memo;
  const fallback = JSON.parse(readFileSync(`${ASSETS}vendor-list-fallback.json`, "utf8")) as Gvl;
  memo = { gvl: fallback, source: "bundled", at: 0 };
  return memo;
}

const activeVendors = (g: Gvl) => Object.values(g.vendors).filter((v) => !v.deletedDate);

export class IabService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  private tx<T>(orgId: string, userId: string | null, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId }, fn); }

  private async read(tx: TenantTx, orgId: string, websiteId: string): Promise<IabSettings> {
    const [r] = await tx.$queryRaw<{ tcf_enabled: boolean; gpp_enabled: boolean; cmp_id: number; cmp_version: number; publisher_cc: string; tcf_regions: string[]; vendor_ids: number[]; gpp_state_sections: boolean }[]>`
      SELECT tcf_enabled, gpp_enabled, cmp_id, cmp_version, publisher_cc, tcf_regions, vendor_ids, gpp_state_sections
      FROM website_iab_settings WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`;
    return r ? { tcfEnabled: r.tcf_enabled, gppEnabled: r.gpp_enabled, cmpId: r.cmp_id, cmpVersion: r.cmp_version, publisherCc: r.publisher_cc,
                 tcfRegions: r.tcf_regions, vendorIds: r.vendor_ids, gppStateSections: r.gpp_state_sections } : { ...DEFAULTS };
  }

  async get(orgId: string, userId: string, websiteId: string) {
    const settings = await this.tx(orgId, userId, async (tx) => {
      const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM websites WHERE organization_id = ${orgId}::uuid AND id = ${websiteId}::uuid`;
      if (!w) throw new NotFoundError("Website not found.");
      return this.read(tx, orgId, websiteId);
    });
    const { gvl, source } = await latestGvl(this.db);
    return { settings, vendorList: { version: gvl.vendorListVersion, tcfPolicyVersion: gvl.tcfPolicyVersion, lastUpdated: gvl.lastUpdated ?? null, source, vendors: activeVendors(gvl).length } };
  }

  async save(orgId: string, userId: string, websiteId: string, s: IabSettings) {
    const { gvl } = await latestGvl(this.db);
    const unknown = s.vendorIds.filter((id) => !gvl.vendors[String(id)]);
    if (unknown.length) throw new BadRequestError(`Not in the Global Vendor List: ${unknown.slice(0, 10).join(", ")}.`);
    return this.tx(orgId, userId, async (tx) => {
      const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM websites WHERE organization_id = ${orgId}::uuid AND id = ${websiteId}::uuid`;
      if (!w) throw new NotFoundError("Website not found.");
      await tx.$executeRaw`
        INSERT INTO website_iab_settings (organization_id, website_id, tcf_enabled, gpp_enabled, cmp_id, cmp_version, publisher_cc, tcf_regions, vendor_ids, gpp_state_sections, updated_by)
        VALUES (${orgId}::uuid, ${websiteId}::uuid, ${s.tcfEnabled}, ${s.gppEnabled}, ${s.cmpId}, ${s.cmpVersion}, ${s.publisherCc}, ${s.tcfRegions}, ${[...new Set(s.vendorIds)]}, ${s.gppStateSections}, ${userId}::uuid)
        ON CONFLICT (organization_id, website_id) DO UPDATE SET tcf_enabled = EXCLUDED.tcf_enabled, gpp_enabled = EXCLUDED.gpp_enabled, cmp_id = EXCLUDED.cmp_id,
          cmp_version = EXCLUDED.cmp_version, publisher_cc = EXCLUDED.publisher_cc, tcf_regions = EXCLUDED.tcf_regions, vendor_ids = EXCLUDED.vendor_ids,
          gpp_state_sections = EXCLUDED.gpp_state_sections, updated_at = now(), updated_by = EXCLUDED.updated_by`;
      await this.audit.record(tx, { organizationId: orgId, actorUserId: userId, actorType: "user", action: "iab.settings_changed", resourceType: "website",
        resourceId: websiteId, requestId: null, sourceIp: null, metadata: { tcf: s.tcfEnabled, gpp: s.gppEnabled, cmpId: s.cmpId, vendors: s.vendorIds.length } });
      return { saved: true, note: "Live within 5 minutes (the snippet is cached for up to 5 minutes)." };
    });
  }

  async vendors(q: string) {
    const { gvl, source } = await latestGvl(this.db);
    const term = q.trim().toLowerCase();
    const list = activeVendors(gvl)
      .filter((v) => !term || v.name.toLowerCase().includes(term) || String(v.id) === term)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((v) => {
        const x = v as unknown as { purposes: number[]; legIntPurposes: number[]; specialFeatures: number[]; urls?: { privacy?: string }[]; cookieMaxAgeSeconds?: number | null };
        return { id: v.id, name: v.name, purposes: x.purposes, legIntPurposes: x.legIntPurposes, specialFeatures: x.specialFeatures,
                 privacyUrl: x.urls?.[0]?.privacy ?? null, cookieDays: x.cookieMaxAgeSeconds ? Math.round(x.cookieMaxAgeSeconds / 86400) : null };
      });
    return { version: gvl.vendorListVersion, source, total: list.length, vendors: list.slice(0, 300),
             purposes: Object.fromEntries(Object.entries(gvl.purposes as Record<string, { name: string }>).map(([k, p]) => [k, p.name])) };
  }

  /** Snippet settings for a website, or null when TCF and GPP are both off. */
  async snippetSettings(orgId: string, websiteId: string) {
    try {
      const s = await this.tx(orgId, null, (tx) => this.read(tx, orgId, websiteId));
      if (!s.tcfEnabled && !s.gppEnabled) return null;
      return { tcf: s.tcfEnabled, gpp: s.gppEnabled, cmpId: s.cmpId, cmpVersion: s.cmpVersion, tcfRegions: s.tcfRegions, gppStateSections: s.gppStateSections, v: iabAssets().version };
    } catch { return null; }
  }

  /** What the browser module needs for TCF: the vendor list narrowed to this website's vendors. */
  async publicTcf(orgId: string, websiteId: string, siteName: string) {
    const s = await this.tx(orgId, null, (tx) => this.read(tx, orgId, websiteId));
    if (!s.tcfEnabled) return null;
    const { gvl } = await latestGvl(this.db);
    const chosen = new Set(s.vendorIds.map(String));
    const vendors = Object.fromEntries(Object.entries(gvl.vendors).filter(([id, v]) => !v.deletedDate && (!chosen.size || chosen.has(id))));
    return { gvl: { ...gvl, vendors }, publisherCountryCode: s.publisherCc, siteName };
  }
}
