import { X509Certificate } from "node:crypto";

/** Rules for company sign-in (SAML), kept free of I/O so they can be tested on their own. */

export type SamlError = "cancelled" | "no_account" | "unavailable" | "failed" | "unsafe_email" | "not_set_up";
export const SAML_PENDING_SECONDS = 600;
export interface SamlPending { o: string; r: string; exp: number }

export const EMAIL_ATTRIBUTES = [
  "email",
  "mail",
  "emailaddress",
  "urn:oid:0.9.2342.19200300.100.1.3",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
  "http://schemas.xmlsoap.org/claims/EmailAddress",
  "http://schemas.microsoft.com/identity/claims/emailaddress",
];

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;
export const looksLikeEmail = (s: string) => s.length <= 254 && EMAIL_RE.test(s);

/** The address the identity provider vouches for: a mail attribute, else the name id when that is an address. Never guessed. */
export function emailFromProfile(profile: Record<string, unknown>): string | null {
  const pick = (v: unknown): string | null => {
    const one = Array.isArray(v) ? v[0] : v;
    return typeof one === "string" && looksLikeEmail(one.trim()) ? one.trim().toLowerCase() : null;
  };
  for (const key of EMAIL_ATTRIBUTES) {
    const hit = pick(profile[key]);
    if (hit) return hit;
  }
  return pick(profile.nameID);
}

/** Checks that pasted text is a real certificate and returns it as clean PEM. */
export function cleanCertificate(input: string): string {
  const body = input.replace(/-----(BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/=]{100,}$/.test(body)) throw new Error("That does not look like a certificate. Paste the X.509 certificate from your identity provider.");
  const pem = `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`;
  let cert: X509Certificate;
  try { cert = new X509Certificate(pem); } catch { throw new Error("That certificate could not be read."); }
  if (new Date(cert.validTo).getTime() < Date.now()) throw new Error("That certificate has expired. Download the current one from your identity provider.");
  return pem;
}

/** The sign-in address must be https (plain http only outside production, for testing). */
export function ssoUrlProblem(url: string, production: boolean): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return "The sign-in URL is not a valid address."; }
  if (u.username || u.password) return "The sign-in URL must not contain a user name or password.";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && !production)) return "The sign-in URL must start with https://.";
  return null;
}

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);

export function samlUrls(webUrl: string, orgId: string) {
  const base = `${webUrl.replace(/\/+$/, "")}/api/v1/auth/saml/${orgId}`;
  return { entityId: `${base}/metadata`, acs: `${base}/acs`, start: `${base}/start`, metadata: `${base}/metadata` };
}

/** What the customer's identity provider needs to know about us. */
export function metadataXml(webUrl: string, orgId: string): string {
  const u = samlUrls(webUrl, orgId);
  return `<?xml version="1.0"?>
<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${esc(u.entityId)}">
  <SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</NameIDFormat>
    <AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${esc(u.acs)}" index="0" isDefault="true"/>
  </SPSSODescriptor>
</EntityDescriptor>
`;
}
