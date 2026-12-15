import { resolveTxt } from "node:dns/promises";
import type { Logger } from "pino";
import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";
import { Prisma, withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import { generateOpaqueToken } from "../auth/index.js";
import { emailDomainAllowed, type OrgContext } from "../permissions/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import { fromPlanLimit } from "../../common/plan-limit.js";

export interface AccessActor {
  userId: string;
  requestId?: string;
  ip?: string | null;
}
export interface Tenant {
  id: string;
  name: string;
  host: string;
}
export interface VercelConfig {
  token: string;
  projectId: string;
  teamId?: string;
}

/** Free mailbox providers: locking an organization to one of these would let anyone in, so they are refused. */
export const PUBLIC_EMAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "yahoo.co.uk", "ymail.com", "rocketmail.com",
  "outlook.com", "outlook.in", "hotmail.com", "hotmail.co.uk", "live.com", "live.in", "msn.com",
  "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.de",
  "mail.com", "zoho.com", "zohomail.in", "yandex.com", "yandex.ru", "rediffmail.com", "tutanota.com", "fastmail.com",
  "hey.com", "qq.com", "163.com", "126.com",
]);

const DOMAIN_RE = /^(?=.{4,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const MAX_EMAIL_DOMAINS = 10;
const MAX_CUSTOM_DOMAINS = 3;
const HOST_CACHE_MS = 60_000;
/** Where a customer domain must point (CNAME) when the web app is on Vercel. */
export const CNAME_TARGET = "cname.vercel-dns.com";
/** Hostnames that belong to hosting providers, never to a customer. */
const RESERVED_SUFFIXES = [".vercel.app", ".onrender.com", ".vercel-dns.com", ".localhost"];

export function normalizeDomain(input: string): string {
  return input.trim().toLowerCase().replace(/^@/, "").replace(/\.$/, "");
}
export function normalizeHost(input: string): string {
  let s = input.trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  return s;
}
const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

export class AccessService {
  private cache: { at: number; byHost: Map<string, Tenant> } | null = null;
  private loading: Promise<Map<string, Tenant>> | null = null;
  private readonly ownHosts: Set<string>;

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    private readonly opts: { publicWebUrl: string; staticOrigins: readonly string[]; vercel?: VercelConfig | null },
    private readonly resolveTxtRecords: (name: string) => Promise<string[][]> = resolveTxt,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.ownHosts = new Set(
      [opts.publicWebUrl, ...opts.staticOrigins]
        .map((u) => { try { return new URL(u).hostname; } catch { return ""; } })
        .filter(Boolean),
    );
  }

  // ------------------------------------------------------------------ cross-tenant lookups (cached)

  private async hosts(): Promise<Map<string, Tenant>> {
    if (this.cache && Date.now() - this.cache.at < HOST_CACHE_MS) return this.cache.byHost;
    this.loading ??= (async () => {
      try {
        const rows = await this.db.$queryRaw<{ hostname: string; organization_id: string; organization_name: string }[]>`
          SELECT hostname, organization_id, organization_name FROM custom_domain_hosts()`;
        const byHost = new Map(rows.map((r) => [r.hostname, { id: r.organization_id, name: r.organization_name, host: r.hostname }]));
        this.cache = { at: Date.now(), byHost };
        return byHost;
      } catch (err) {
        this.logger.error({ err }, "custom domain lookup failed");
        return this.cache?.byHost ?? new Map<string, Tenant>();
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  invalidate() {
    this.cache = null;
  }

  async tenantForHost(host: string | null | undefined): Promise<Tenant | null> {
    if (!host) return null;
    const h = normalizeHost(host);
    if (this.ownHosts.has(h)) return null;
    return (await this.hosts()).get(h) ?? null;
  }

  /** Extra CORS/CSRF origins: https://<verified customer hostname>. */
  async isCustomOrigin(origin: string): Promise<boolean> {
    let u: URL;
    try { u = new URL(origin); } catch { return false; }
    if (u.protocol !== "https:" || u.port !== "" || origin !== u.origin) return false;
    return (await this.tenantForHost(u.hostname)) !== null;
  }

  async allowsLogin(host: string, email: string): Promise<boolean> {
    const [r] = await this.db.$queryRaw<{ ok: boolean }[]>`SELECT custom_domain_allows_login(${normalizeHost(host)}, ${email}) AS ok`;
    return Boolean(r?.ok);
  }

  // ------------------------------------------------------------------ organization settings

  private tx<T>(ctx: OrgContext, actor: AccessActor, fn: (tx: TenantTx) => Promise<T>) {
    return withTenant(this.db, { organizationId: ctx.orgId, userId: actor.userId }, fn);
  }

  private log(tx: TenantTx, ctx: OrgContext, actor: AccessActor, action: string, resourceId: string, metadata: Record<string, unknown>) {
    return this.audit.record(tx, {
      organizationId: ctx.orgId,
      actorUserId: actor.userId,
      requestId: actor.requestId ?? null,
      sourceIp: actor.ip ?? null,
      action,
      resourceType: "organization_access",
      resourceId,
      metadata,
    });
  }

  private txtName(hostname: string) {
    return `_consentos.${hostname}`;
  }
  private txtValue(token: string) {
    return `consentos-verify=${token}`;
  }

  async get(ctx: OrgContext, actor: AccessActor) {
    const me = await this.db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { email: true } });
    return this.tx(ctx, actor, async (tx) => {
      const [org] = await tx.$queryRaw<{ domains: string[] }[]>`
        SELECT allowed_email_domains AS domains FROM organizations WHERE id = ${ctx.orgId}::uuid`;
      const domains = org?.domains ?? [];
      const members = await tx.membership.findMany({
        where: { organizationId: ctx.orgId, status: "active" },
        select: { user: { select: { email: true, mfaEnabledAt: true } } },
      });
      const [mfa] = await tx.$queryRaw<{ on: boolean }[]>`SELECT require_mfa AS "on" FROM organizations WHERE id = ${ctx.orgId}::uuid`;
      const outside = members.map((m) => m.user.email).filter((e) => !emailDomainAllowed(e, domains));
      const rows = await tx.$queryRaw<{ id: string; hostname: string; verification_token: string; verified_at: Date | null; last_checked_at: Date | null; last_error: string | null; created_at: Date }[]>`
        SELECT id, hostname, verification_token, verified_at, last_checked_at, last_error, created_at
        FROM organization_custom_domains WHERE organization_id = ${ctx.orgId}::uuid ORDER BY created_at`;
      return {
        requireMfa: mfa?.on ?? false,
        members: members.map((m) => ({ email: m.user.email, mfaOn: m.user.mfaEnabledAt !== null })),
        emailDomains: domains,
        yourEmailDomain: domainOf(me.email),
        yourEmailDomainIsFree: PUBLIC_EMAIL_DOMAINS.has(domainOf(me.email)),
        membersOutsideDomains: domains.length ? outside : [],
        customDomains: rows.map((r) => ({
          id: r.id,
          hostname: r.hostname,
          verified: r.verified_at !== null,
          verifiedAt: r.verified_at,
          lastCheckedAt: r.last_checked_at,
          lastError: r.last_error,
          dns: {
            txt: { name: this.txtName(r.hostname), value: this.txtValue(r.verification_token) },
            cname: { name: r.hostname, value: CNAME_TARGET },
          },
        })),
        automaticHosting: Boolean(this.opts.vercel),
      };
    });
  }

  async setRequireMfa(ctx: OrgContext, actor: AccessActor, on: boolean) {
    if (on) {
      const me = await this.db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { mfaEnabledAt: true } });
      if (!me.mfaEnabledAt) {
        throw new BadRequestError("Turn on two-step sign-in for your own account first (Settings > Security), or you would lock yourself out.");
      }
    }
    await this.tx(ctx, actor, async (tx) => {
      await tx.$executeRaw`UPDATE organizations SET require_mfa = ${on} WHERE id = ${ctx.orgId}::uuid`;
      await this.log(tx, ctx, actor, "organization.require_mfa_updated", ctx.orgId, { requireMfa: on });
    });
    return this.get(ctx, actor);
  }

  async setEmailDomains(ctx: OrgContext, actor: AccessActor, input: string[]) {
    const domains = [...new Set(input.map(normalizeDomain).filter(Boolean))];
    if (domains.length > MAX_EMAIL_DOMAINS) throw new BadRequestError(`Add at most ${MAX_EMAIL_DOMAINS} domains.`);
    for (const d of domains) {
      if (!DOMAIN_RE.test(d)) throw new BadRequestError(`“${d}” is not a valid domain. Use the part after @, like acme.com.`);
      if (PUBLIC_EMAIL_DOMAINS.has(d)) {
        throw new BadRequestError(`${d} is a free email provider, so anyone could sign up with it. Use your company's own domain.`);
      }
    }
    const me = await this.db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { email: true } });
    if (domains.length && !emailDomainAllowed(me.email, domains)) {
      throw new BadRequestError(
        `Your own address (${me.email}) is not at ${domains.join(" or ")}, so you would lose access. Include ${domainOf(me.email)} or sign in with your work email first.`,
      );
    }
    await this.tx(ctx, actor, async (tx) => {
      await tx.$executeRaw`UPDATE organizations SET allowed_email_domains = ${domains}::text[] WHERE id = ${ctx.orgId}::uuid`;
      await this.log(tx, ctx, actor, "organization.email_domains_updated", ctx.orgId, { domains });
    });
    return this.get(ctx, actor);
  }

  async addCustomDomain(ctx: OrgContext, actor: AccessActor, rawHost: string) {
    const hostname = normalizeHost(rawHost);
    if (!DOMAIN_RE.test(hostname) || hostname.split(".").length < 3) {
      throw new BadRequestError("Enter a subdomain you own, like privacy.acme.com or app.acme.com.");
    }
    if (this.ownHosts.has(hostname) || RESERVED_SUFFIXES.some((s) => hostname.endsWith(s))) {
      throw new BadRequestError("That address belongs to the hosting provider. Use a domain your company owns.");
    }
    try {
      await this.tx(ctx, actor, async (tx) => {
        const [count] = await tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM organization_custom_domains WHERE organization_id = ${ctx.orgId}::uuid`;
        if ((count?.n ?? 0) >= MAX_CUSTOM_DOMAINS) throw new ConflictError(`An organization can have at most ${MAX_CUSTOM_DOMAINS} domains. Remove one first.`);
        const id = uuidv7();
        const token = generateOpaqueToken().slice(0, 32);
        await tx.$executeRaw`
          INSERT INTO organization_custom_domains (id, organization_id, hostname, verification_token, created_by)
          VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${hostname}, ${token}, ${actor.userId}::uuid)`;
        await this.log(tx, ctx, actor, "organization.custom_domain_added", id, { hostname });
      });
    } catch (err) {
      const limit = fromPlanLimit(err);
      if (limit) throw limit;
      if (err instanceof Prisma.PrismaClientKnownRequestError && /unique|23505|P2010/i.test(`${err.code} ${err.message}`)) {
        throw new ConflictError("This domain is already in use by an organization.");
      }
      if (err instanceof Error && /organization_custom_domains_hostname_key/.test(err.message)) {
        throw new ConflictError("This domain is already in use by an organization.");
      }
      throw err;
    }
    return this.get(ctx, actor);
  }

  private async findDomain(tx: TenantTx, ctx: OrgContext, id: string) {
    const [row] = await tx.$queryRaw<{ id: string; hostname: string; verification_token: string; verified_at: Date | null }[]>`
      SELECT id, hostname, verification_token, verified_at FROM organization_custom_domains
      WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
    if (!row) throw new NotFoundError();
    return row;
  }

  async verifyCustomDomain(ctx: OrgContext, actor: AccessActor, id: string) {
    const row = await this.tx(ctx, actor, (tx) => this.findDomain(tx, ctx, id));
    const expected = this.txtValue(row.verification_token);
    let error: string | null = null;
    try {
      const records = (await this.resolveTxtRecords(this.txtName(row.hostname))).map((parts) => parts.join(""));
      if (!records.includes(expected)) {
        error = records.length
          ? `A TXT record exists at ${this.txtName(row.hostname)} but its value is not ${expected}.`
          : `No TXT record found at ${this.txtName(row.hostname)} yet.`;
      }
    } catch (err) {
      const code = (err as { code?: string }).code ?? "";
      error = /ENOTFOUND|ENODATA/.test(code)
        ? `No TXT record found at ${this.txtName(row.hostname)} yet. DNS changes can take up to an hour.`
        : "DNS could not be checked right now. Try again in a few minutes.";
    }
    let hosting: { attached: boolean; message: string | null } | null = null;
    if (!error && this.opts.vercel) hosting = await this.attachToVercel(row.hostname);
    const verifiedNow = !error && !row.verified_at;
    await this.tx(ctx, actor, async (tx) => {
      await tx.$executeRaw`
        UPDATE organization_custom_domains
        SET last_checked_at = ${this.now()}, last_error = ${error},
            verified_at = CASE WHEN ${error === null} THEN COALESCE(verified_at, ${this.now()}) ELSE verified_at END
        WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (verifiedNow) await this.log(tx, ctx, actor, "organization.custom_domain_verified", id, { hostname: row.hostname });
    });
    if (!error) this.invalidate();
    return { verified: !error, error, hosting, access: await this.get(ctx, actor) };
  }

  async removeCustomDomain(ctx: OrgContext, actor: AccessActor, id: string) {
    const row = await this.tx(ctx, actor, async (tx) => {
      const r = await this.findDomain(tx, ctx, id);
      await tx.$executeRaw`DELETE FROM organization_custom_domains WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      await this.log(tx, ctx, actor, "organization.custom_domain_removed", id, { hostname: r.hostname });
      return r;
    });
    this.invalidate();
    if (this.opts.vercel && row.verified_at) await this.detachFromVercel(row.hostname);
    return this.get(ctx, actor);
  }

  // ------------------------------------------------------------------ optional: attach to the Vercel project

  private vercelUrl(path: string) {
    const v = this.opts.vercel!;
    const team = v.teamId ? `?teamId=${encodeURIComponent(v.teamId)}` : "";
    return `https://api.vercel.com${path.replace(":project", encodeURIComponent(v.projectId))}${team}`;
  }

  private async attachToVercel(hostname: string): Promise<{ attached: boolean; message: string | null }> {
    try {
      const r = await fetch(this.vercelUrl("/v10/projects/:project/domains"), {
        method: "POST",
        headers: { Authorization: `Bearer ${this.opts.vercel!.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: hostname }),
        signal: AbortSignal.timeout(10_000),
      });
      if (r.ok) return { attached: true, message: null };
      const body = (await r.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      if (body.error?.code === "domain_already_in_use" || body.error?.code === "domain_already_exists") return { attached: true, message: null };
      this.logger.warn({ status: r.status, code: body.error?.code }, "vercel domain attach failed");
      return { attached: false, message: body.error?.message ?? `Hosting provider answered ${r.status}.` };
    } catch (err) {
      this.logger.warn({ err }, "vercel domain attach failed");
      return { attached: false, message: "The hosting provider could not be reached." };
    }
  }

  private async detachFromVercel(hostname: string) {
    try {
      await fetch(this.vercelUrl(`/v9/projects/:project/domains/${encodeURIComponent(hostname)}`), {
        method: "DELETE",
        headers: { Authorization: `Bearer ${this.opts.vercel!.token}` },
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      this.logger.warn({ err }, "vercel domain detach failed");
    }
  }
}
