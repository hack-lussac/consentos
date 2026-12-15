import { withTenant, type Db } from "../../database/index.js";
import type { ConsentService } from "./consent.service.js";

const csv = (v: unknown) => { const s = v === null || v === undefined ? "" : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : /^[=+\-@]/.test(s) ? `'${s}` : s; };

export class ConsentProofService {
  constructor(private readonly db: Db, private readonly consent: ConsentService) {}
  private tx<T>(orgId: string, userId: string, fn: Parameters<typeof withTenant<T>>[2]) { return withTenant(this.db, { organizationId: orgId, userId }, fn); }

  /**
   * Every consent decision in a period as a spreadsheet: when, which purpose, what the person chose, how, which wording version.
   * People appear only as a short pseudonymous id, never a name or email. The chain hash lets anyone check a row was not altered.
   */
  async eventsCsv(orgId: string, userId: string, q: { websiteId?: string; from: Date; to: Date }) {
    const rows = await this.tx(orgId, userId, (tx) => tx.$queryRaw<{ seq: bigint; at: Date; site: string | null; subj: string; purpose: string; action: string; method: string; jurisdiction: string | null; version: number | null; hash: string }[]>`
      SELECT e.seq, e.occurred_at AS at, w.name AS site, substr(replace(e.data_subject_id::text, '-', ''), 1, 12) AS subj,
             p.key AS purpose, e.action::text, e.method::text, e.jurisdiction, v.version, substr(encode(e.hash, 'hex'), 1, 16) AS hash
      FROM consent_events e JOIN consent_purposes p ON p.id = e.purpose_id LEFT JOIN websites w ON w.id = e.website_id LEFT JOIN consent_versions v ON v.id = e.consent_version_id
      WHERE e.organization_id = ${orgId}::uuid AND e.occurred_at >= ${q.from} AND e.occurred_at < ${q.to} AND (${q.websiteId ?? null}::uuid IS NULL OR e.website_id = ${q.websiteId ?? null}::uuid)
      ORDER BY e.occurred_at, e.seq LIMIT 100001`);
    const truncated = rows.length > 100000;
    const head = "when_utc,website,person_id,purpose,choice,how,region,wording_version,record_fingerprint";
    const lines = rows.slice(0, 100000).map((r) => [r.at.toISOString(), r.site, r.subj, r.purpose, r.action === "grant" ? "agreed" : r.action === "deny" ? "refused" : "withdrawn", r.method.replace(/_/g, " "), r.jurisdiction, r.version, r.hash].map(csv).join(","));
    return { body: [head, ...lines].join("\n") + "\n", rows: Math.min(rows.length, 100000), truncated };
  }

  /** The figures for a consent proof report: rates over time, per purpose, expiring soon, and whether each website's chain checks out. */
  async report(orgId: string, userId: string, days: number) {
    const to = new Date(); const from = new Date(to.getTime() - days * 86_400_000);
    const a = await this.consent.analytics(orgId, { userId }, { from, to });
    const extra = await this.tx(orgId, userId, async (tx) => {
      const soon = await tx.$queryRaw<{ key: string; name: string; n: bigint }[]>`
        SELECT p.key, p.name, count(*) AS n FROM consent_records r JOIN consent_purposes p ON p.id = r.purpose_id
        WHERE r.organization_id = ${orgId}::uuid AND r.status = 'granted' AND r.expires_at > now() AND r.expires_at <= now() + interval '30 days' GROUP BY 1, 2 ORDER BY 3 DESC`;
      const sites = await tx.$queryRaw<{ id: string; name: string }[]>`SELECT id::text, name FROM websites WHERE organization_id = ${orgId}::uuid ORDER BY created_at`;
      const [pp] = await tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM consent_purposes WHERE organization_id = ${orgId}::uuid AND status = 'active'`;
      const [subj] = await tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM data_subjects WHERE organization_id = ${orgId}::uuid`;
      const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
      return { soon, sites, purposes: Number(pp?.n ?? 0), people: Number(subj?.n ?? 0), org: org?.name ?? "" };
    });
    const chains = [];
    for (const s of extra.sites) {
      try { const v = await this.consent.verifyChain(orgId, { userId }, s.id); chains.push({ website: s.name, valid: v.valid, checked: v.valid ? v.checked : 0 }); }
      catch { chains.push({ website: s.name, valid: false, checked: 0 }); }
    }
    const byDay = new Map<string, { day: string; agreed: number; refused: number; withdrawn: number }>();
    for (const d of a.daily) { const r = byDay.get(d.day) ?? { day: d.day, agreed: 0, refused: 0, withdrawn: 0 }; if (d.action === "grant") r.agreed += d.count; else if (d.action === "deny") r.refused += d.count; else if (d.action === "withdraw") r.withdrawn += d.count; byDay.set(d.day, r); }
    const e = a.events; const decided = e.grant + e.deny;
    return {
      generatedAt: to.toISOString(), organization: extra.org, days, from: from.toISOString(), to: to.toISOString(),
      totals: { agreed: e.grant, refused: e.deny, withdrawn: e.withdraw, agreeRate: decided ? Math.round((e.grant / decided) * 1000) / 10 : null, people: extra.people, purposes: extra.purposes },
      current: a.current, byPurpose: a.byPurpose, daily: [...byDay.values()].sort((x, y) => x.day.localeCompare(y.day)),
      expiringSoon: extra.soon.map((s) => ({ purpose: s.key, name: s.name, people: Number(s.n) })), chains,
    };
  }
}
