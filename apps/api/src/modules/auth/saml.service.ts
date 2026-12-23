import { InMemoryCacheProvider, SAML, ValidateInResponseTo } from "@node-saml/node-saml";
import type { Logger } from "pino";
import { type Db } from "../../database/index.js";
import { emailFromProfile, samlUrls } from "./saml.js";

export class SamlFailure extends Error {
  constructor(public reason: "failed" | "not_set_up") { super(reason); }
}
export interface SamlConfig { idpEntityId: string; ssoUrl: string; idpCertPem: string }

/**
 * Company sign-in. The answer from the identity provider is accepted only when it is signed by the certificate the organization
 * saved, is meant for us, has not expired, answers a request we made a moment ago, and has not been used before.
 */
export class SamlService {
  // One shared memory of the requests we made and the answers we have seen, so an answer cannot be used twice.
  private readonly cache = new InMemoryCacheProvider({ keyExpirationPeriodMs: 15 * 60_000 });
  constructor(private readonly db: Db, private readonly webUrl: string, private readonly log: Logger) {}

  async config(orgId: string): Promise<SamlConfig | null> {
    const rows = await this.db.$queryRaw<{ idp_entity_id: string; sso_url: string; idp_cert_pem: string }[]>`SELECT * FROM saml_config_for(${orgId}::uuid)`;
    const r = rows[0];
    return r ? { idpEntityId: r.idp_entity_id, ssoUrl: r.sso_url, idpCertPem: r.idp_cert_pem } : null;
  }

  private saml(orgId: string, c: SamlConfig): SAML {
    const u = samlUrls(this.webUrl, orgId);
    return new SAML({
      callbackUrl: u.acs, entryPoint: c.ssoUrl, issuer: u.entityId, audience: u.entityId, idpIssuer: c.idpEntityId, idpCert: c.idpCertPem,
      wantAssertionsSigned: false, wantAuthnResponseSigned: false, // at least one of the two must be signed; the library enforces that
      validateInResponseTo: ValidateInResponseTo.always, rejectReplayedAssertions: true, cacheProvider: this.cache,
      requestIdExpirationPeriodMs: 10 * 60_000, acceptedClockSkewMs: 60_000,
      disableRequestedAuthnContext: true, identifierFormat: "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
    });
  }

  async start(orgId: string, relayState: string): Promise<string> {
    const c = await this.config(orgId);
    if (!c) throw new SamlFailure("not_set_up");
    return this.saml(orgId, c).getAuthorizeUrlAsync(relayState, undefined, {});
  }

  /** The email address the identity provider vouches for, or throws. */
  async finish(orgId: string, form: Record<string, string>): Promise<string | null> {
    const c = await this.config(orgId);
    if (!c) throw new SamlFailure("not_set_up");
    try {
      const { profile } = await this.saml(orgId, c).validatePostResponseAsync(form);
      if (!profile) throw new Error("no profile");
      return emailFromProfile(profile as unknown as Record<string, unknown>);
    } catch (e) {
      this.log.warn({ orgId, err: (e as Error).message }, "company sign-in answer refused");
      throw new SamlFailure("failed");
    }
  }
}
