import { createHash, randomBytes } from "node:crypto";

/**
 * Pure helpers for "Sign in with Google / Microsoft" (OpenID Connect, authorization code flow with PKCE).
 * Providers switch on only when their client id and secret are set in the environment.
 */
export type ProviderId = "google" | "microsoft";
export interface Provider { id: ProviderId; name: string; issuer: string; clientId: string; clientSecret: string }

export const PROVIDER_IDS: readonly ProviderId[] = ["google", "microsoft"];
const NAMES: Record<ProviderId, string> = { google: "Google", microsoft: "Microsoft" };
/** A Microsoft tenant must be one company's own directory. "common" and friends accept any Microsoft account, whose email claim anyone can set. */
const SHARED_TENANTS = new Set(["common", "organizations", "consumers"]);
const TENANT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9.-]+\.[a-z]{2,})$/i;

function issuerOf(env: NodeJS.ProcessEnv, id: ProviderId): string | null {
  const override = env[`OIDC_${id.toUpperCase()}_ISSUER`]?.trim();
  // The override exists so the sign-in can be tested against a local stand-in. It is ignored in production.
  if (override && env.NODE_ENV !== "production") return override.replace(/\/+$/, "");
  if (id === "google") return "https://accounts.google.com";
  const tenant = env.OIDC_MICROSOFT_TENANT?.trim() ?? "";
  if (!tenant || SHARED_TENANTS.has(tenant.toLowerCase()) || !TENANT.test(tenant)) return null;
  return `https://login.microsoftonline.com/${tenant}/v2.0`;
}

export function providersFrom(env: NodeJS.ProcessEnv): Provider[] {
  const out: Provider[] = [];
  for (const id of PROVIDER_IDS) {
    const clientId = env[`OIDC_${id.toUpperCase()}_CLIENT_ID`]?.trim();
    const clientSecret = env[`OIDC_${id.toUpperCase()}_CLIENT_SECRET`]?.trim();
    const issuer = issuerOf(env, id);
    if (clientId && clientSecret && issuer) out.push({ id, name: NAMES[id], issuer, clientId, clientSecret });
  }
  return out;
}

/** Why a provider is half set up (shown in the server log at start), or null. */
export function providerProblem(env: NodeJS.ProcessEnv): string | null {
  if ((env.OIDC_MICROSOFT_CLIENT_ID || env.OIDC_MICROSOFT_CLIENT_SECRET) && !issuerOf(env, "microsoft"))
    return "Microsoft sign-in needs OIDC_MICROSOFT_TENANT set to your own directory (a tenant id or domain), not common, organizations or consumers.";
  return null;
}

const b64u = (b: Buffer) => b.toString("base64url");
export const randomToken = (bytes = 32) => b64u(randomBytes(bytes));
export const challengeOf = (verifier: string) => b64u(createHash("sha256").update(verifier).digest());

export const redirectUri = (webUrl: string, id: ProviderId) => `${webUrl.replace(/\/+$/, "")}/api/v1/auth/oidc/${id}/callback`;

export interface Pending { p: ProviderId; s: string; n: string; v: string; exp: number }
export const PENDING_SECONDS = 600;

/** What the browser sees if sign-in cannot finish. Fixed codes only, never details. */
export const SSO_ERRORS = ["cancelled", "no_account", "unavailable", "failed", "unsafe_email"] as const;
export type SsoError = (typeof SSO_ERRORS)[number];

/** Picks the verified email from the provider's identity claims, or null when it cannot be trusted. */
export function verifiedEmail(id: ProviderId, c: Record<string, unknown>): string | null {
  const s = (k: string) => (typeof c[k] === "string" ? (c[k] as string).trim().toLowerCase() : "");
  const shape = /^[^\s@<>()[\],;:"\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/;
  if (id === "google") {
    const e = s("email");
    return c.email_verified === true && shape.test(e) ? e : null;
  }
  // Microsoft does not say whether an email was verified; the single company tenant is what makes the claim trustworthy.
  const e = s("email") || s("preferred_username");
  return shape.test(e) ? e : null;
}
