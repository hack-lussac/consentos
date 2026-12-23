import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Logger } from "pino";
import { challengeOf, randomToken, redirectUri, verifiedEmail, type Pending, type Provider, type ProviderId } from "./oidc.js";

interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string }
type Jwks = ReturnType<typeof createRemoteJWKSet>;
const TIMEOUT_MS = 10_000;
const DISCOVERY_TTL_MS = 60 * 60_000;

export class SsoFailure extends Error { constructor(readonly reason: "failed" | "unavailable") { super(reason); } }

export class OidcService {
  private readonly cache = new Map<ProviderId, { at: number; d: Discovery; jwks: Jwks }>();
  constructor(private readonly providers: readonly Provider[], private readonly webUrl: string, private readonly logger: Logger, private readonly local: boolean = false) {}

  list() { return this.providers.map((p) => ({ id: p.id, name: p.name })); }
  get(id: string): Provider | undefined { return this.providers.find((p) => p.id === id); }

  /** The endpoints must be https (a local stand-in may use http while testing). */
  private okUrl(u: string) { return u.startsWith("https://") || (this.local && /^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(u)); }

  private async discovery(p: Provider): Promise<{ d: Discovery; jwks: Jwks }> {
    const hit = this.cache.get(p.id);
    if (hit && Date.now() - hit.at < DISCOVERY_TTL_MS) return hit;
    let res: Response;
    try { res = await fetch(`${p.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" }); } catch { throw new SsoFailure("unavailable"); }
    if (!res.ok) throw new SsoFailure("unavailable");
    const d = (await res.json().catch(() => null)) as Discovery | null;
    if (!d || d.issuer !== p.issuer || ![d.authorization_endpoint, d.token_endpoint, d.jwks_uri].every((u) => typeof u === "string" && this.okUrl(u))) throw new SsoFailure("unavailable");
    const entry = { at: Date.now(), d, jwks: createRemoteJWKSet(new URL(d.jwks_uri), { timeoutDuration: TIMEOUT_MS }) };
    this.cache.set(p.id, entry);
    return entry;
  }

  /** Where to send the browser, plus what to remember (sealed in a cookie) until it comes back. */
  async start(p: Provider): Promise<{ url: string; pending: Omit<Pending, "exp"> }> {
    const { d } = await this.discovery(p);
    const pending = { p: p.id, s: randomToken(), n: randomToken(), v: randomToken(48) };
    const q = new URLSearchParams({ response_type: "code", client_id: p.clientId, redirect_uri: redirectUri(this.webUrl, p.id), scope: "openid email profile", state: pending.s, nonce: pending.n,
      code_challenge: challengeOf(pending.v), code_challenge_method: "S256", prompt: "select_account" });
    return { url: `${d.authorization_endpoint}?${q}`, pending };
  }

  /** Trades the code for the person's identity. Returns the verified email, or null when the email cannot be trusted. */
  async finish(p: Provider, code: string, pending: Pending): Promise<string | null> {
    const { d, jwks } = await this.discovery(p);
    let res: Response;
    try {
      res = await fetch(d.token_endpoint, { method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(this.webUrl, p.id), client_id: p.clientId, client_secret: p.clientSecret, code_verifier: pending.v }) });
    } catch { throw new SsoFailure("unavailable"); }
    if (!res.ok) { this.logger.warn({ provider: p.id, status: res.status }, "sso token exchange refused"); throw new SsoFailure("failed"); }
    const body = (await res.json().catch(() => null)) as { id_token?: unknown } | null;
    if (!body || typeof body.id_token !== "string") throw new SsoFailure("failed");
    try {
      const { payload } = await jwtVerify(body.id_token, jwks, { issuer: p.issuer, audience: p.clientId, clockTolerance: 60, algorithms: ["RS256", "ES256", "PS256"] });
      if (payload.nonce !== pending.n) throw new Error("nonce mismatch");
      return verifiedEmail(p.id, payload as Record<string, unknown>);
    } catch (e) {
      this.logger.warn({ provider: p.id, reason: e instanceof Error ? e.message.slice(0, 80) : "invalid" }, "sso identity token rejected");
      throw new SsoFailure("failed");
    }
  }
}
