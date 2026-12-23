import { randomBytes } from "node:crypto";
import { X509Certificate } from "node:crypto";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import { cleanCertificate, hashToken, samlUrls, ssoUrlProblem } from "../auth/index.js";
import type { OrgContext } from "../permissions/index.js";
import type { AccessActor } from "./access.service.js";

export interface SamlInput { idpEntityId: string; ssoUrl: string; idpCert?: string | undefined; enabled: boolean }

/** Settings for company sign-in (SAML) and user sync (SCIM). Both are off until an administrator sets them up. */
export class IdentityService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly o: { publicWebUrl: string; production: boolean }) {}

  private tx<T>(ctx: OrgContext, actor: AccessActor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: ctx.orgId, userId: actor.userId }, fn); }
  private log(tx: TenantTx, ctx: OrgContext, actor: AccessActor, action: string, resourceId: string, metadata: Record<string, unknown>) {
    return this.audit.record(tx, { organizationId: ctx.orgId, actorUserId: actor.userId, requestId: actor.requestId ?? null, sourceIp: actor.ip ?? null, action, resourceType: "organization_identity", resourceId, metadata });
  }

  async get(ctx: OrgContext, actor: AccessActor) {
    return this.tx(ctx, actor, async (tx) => {
      const [c] = await tx.$queryRaw<{ idp_entity_id: string; sso_url: string; idp_cert_pem: string; enabled: boolean; updated_at: Date }[]>`SELECT idp_entity_id, sso_url, idp_cert_pem, enabled, updated_at FROM org_saml_configs WHERE organization_id = ${ctx.orgId}::uuid`;
      const tokens = await tx.$queryRaw<{ id: string; name: string; default_role_key: string; last_used_at: Date | null; revoked_at: Date | null; created_at: Date }[]>`
        SELECT id, name, default_role_key, last_used_at, revoked_at, created_at FROM scim_tokens WHERE organization_id = ${ctx.orgId}::uuid ORDER BY created_at DESC LIMIT 50`;
      const [n] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM scim_links WHERE organization_id = ${ctx.orgId}::uuid`;
      const roles = await tx.$queryRaw<{ key: string; name: string }[]>`SELECT key, name FROM roles WHERE organization_id = ${ctx.orgId}::uuid AND key <> 'org_admin' ORDER BY name`;
      const u = samlUrls(this.o.publicWebUrl, ctx.orgId);
      let certExpires: string | null = null;
      if (c) { try { certExpires = new Date(new X509Certificate(c.idp_cert_pem).validTo).toISOString(); } catch { certExpires = null; } }
      return {
        saml: { configured: !!c, enabled: !!c?.enabled, idpEntityId: c?.idp_entity_id ?? null, ssoUrl: c?.sso_url ?? null, certExpires, updatedAt: c?.updated_at ?? null,
          signInUrl: u.start, entityId: u.entityId, acsUrl: u.acs, metadataUrl: u.metadata },
        scim: { baseUrl: `${this.o.publicWebUrl.replace(/\/+$/, "")}/api/v1/scim/v2`, managedPeople: n?.n ?? 0,
          roles, tokens: tokens.map((t) => ({ id: t.id, name: t.name, roleKey: t.default_role_key, lastUsedAt: t.last_used_at, revokedAt: t.revoked_at, createdAt: t.created_at })) },
      };
    });
  }

  async saveSaml(ctx: OrgContext, actor: AccessActor, input: SamlInput) {
    const entity = input.idpEntityId.trim();
    if (entity.length < 3) throw new BadRequestError("Enter the identity provider's entity ID (also called issuer).");
    const problem = ssoUrlProblem(input.ssoUrl.trim(), this.o.production);
    if (problem) throw new BadRequestError(problem);
    let pem: string | null = null;
    if (input.idpCert && input.idpCert.trim()) {
      try { pem = cleanCertificate(input.idpCert); } catch (e) { throw new BadRequestError((e as Error).message); }
    }
    await this.tx(ctx, actor, async (tx) => {
      const [cur] = await tx.$queryRaw<{ idp_cert_pem: string }[]>`SELECT idp_cert_pem FROM org_saml_configs WHERE organization_id = ${ctx.orgId}::uuid`;
      const cert = pem ?? cur?.idp_cert_pem;
      if (!cert) throw new BadRequestError("Paste the certificate from your identity provider.");
      await tx.$executeRaw`
        INSERT INTO org_saml_configs (organization_id, idp_entity_id, sso_url, idp_cert_pem, enabled, updated_by)
        VALUES (${ctx.orgId}::uuid, ${entity}, ${input.ssoUrl.trim()}, ${cert}, ${input.enabled}, ${actor.userId}::uuid)
        ON CONFLICT (organization_id) DO UPDATE SET idp_entity_id = EXCLUDED.idp_entity_id, sso_url = EXCLUDED.sso_url, idp_cert_pem = EXCLUDED.idp_cert_pem,
          enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      await this.log(tx, ctx, actor, "organization.saml_saved", ctx.orgId, { enabled: input.enabled, entityId: entity, certChanged: !!pem });
    });
    return this.get(ctx, actor);
  }

  async removeSaml(ctx: OrgContext, actor: AccessActor) {
    await this.tx(ctx, actor, async (tx) => {
      await tx.$executeRaw`DELETE FROM org_saml_configs WHERE organization_id = ${ctx.orgId}::uuid`;
      await this.log(tx, ctx, actor, "organization.saml_removed", ctx.orgId, {});
    });
    return this.get(ctx, actor);
  }

  /** The token is shown once, here. Only its fingerprint is kept. */
  async createScimToken(ctx: OrgContext, actor: AccessActor, input: { name: string; roleKey: string }) {
    if (input.roleKey === "org_admin") throw new BadRequestError("User sync cannot create administrators. Choose another role.");
    const token = `scim_${randomBytes(36).toString("base64url")}`;
    const id = uuidv7();
    await this.tx(ctx, actor, async (tx) => {
      const [role] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM roles WHERE organization_id = ${ctx.orgId}::uuid AND key = ${input.roleKey}`;
      if (!role) throw new BadRequestError("Unknown role.");
      await tx.$executeRaw`INSERT INTO scim_tokens (id, organization_id, name, token_hash, default_role_key, created_by) VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${input.name.trim()}, ${hashToken(token)}, ${input.roleKey}, ${actor.userId}::uuid)`;
      await this.log(tx, ctx, actor, "organization.scim_token_created", id, { name: input.name.trim(), role: input.roleKey });
    });
    return { id, token };
  }

  async revokeScimToken(ctx: OrgContext, actor: AccessActor, id: string) {
    await this.tx(ctx, actor, async (tx) => {
      const n = await tx.$executeRaw`UPDATE scim_tokens SET revoked_at = now() WHERE organization_id = ${ctx.orgId}::uuid AND id = ${id}::uuid AND revoked_at IS NULL`;
      if (!n) throw new NotFoundError("Token");
      await this.log(tx, ctx, actor, "organization.scim_token_revoked", id, {});
    });
    return this.get(ctx, actor);
  }
}
