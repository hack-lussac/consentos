import { describe, expect, it } from "vitest";
import { challengeOf, providerProblem, providersFrom, redirectUri, verifiedEmail } from "../../src/modules/auth/oidc.js";

const env = (o: Record<string, string>) => o as NodeJS.ProcessEnv;

describe("providersFrom", () => {
  it("turns a provider on only when its id and secret are both set", () => {
    expect(providersFrom(env({}))).toEqual([]);
    expect(providersFrom(env({ OIDC_GOOGLE_CLIENT_ID: "a" }))).toEqual([]);
    expect(providersFrom(env({ OIDC_GOOGLE_CLIENT_ID: "a", OIDC_GOOGLE_CLIENT_SECRET: "b" })).map((p) => p.id)).toEqual(["google"]);
  });
  it("refuses a shared Microsoft tenant", () => {
    const base = { OIDC_MICROSOFT_CLIENT_ID: "a", OIDC_MICROSOFT_CLIENT_SECRET: "b" };
    for (const t of ["common", "Organizations", "consumers", "", "not a tenant"]) expect(providersFrom(env({ ...base, OIDC_MICROSOFT_TENANT: t }))).toEqual([]);
    const ok = providersFrom(env({ ...base, OIDC_MICROSOFT_TENANT: "contoso.com" }));
    expect(ok[0]?.issuer).toBe("https://login.microsoftonline.com/contoso.com/v2.0");
    expect(providersFrom(env({ ...base, OIDC_MICROSOFT_TENANT: "123e4567-e89b-12d3-a456-426614174000" }))).toHaveLength(1);
  });
  it("explains a half-set Microsoft setup", () => {
    expect(providerProblem(env({ OIDC_MICROSOFT_CLIENT_ID: "a", OIDC_MICROSOFT_TENANT: "common" }))).toMatch(/own directory/);
    expect(providerProblem(env({}))).toBeNull();
  });
  it("ignores the test issuer override in production", () => {
    const e = { OIDC_GOOGLE_CLIENT_ID: "a", OIDC_GOOGLE_CLIENT_SECRET: "b", OIDC_GOOGLE_ISSUER: "http://localhost:1" };
    expect(providersFrom(env({ ...e, NODE_ENV: "production" }))[0]?.issuer).toBe("https://accounts.google.com");
    expect(providersFrom(env({ ...e, NODE_ENV: "development" }))[0]?.issuer).toBe("http://localhost:1");
  });
});

describe("verifiedEmail", () => {
  it("Google: needs email_verified to be true", () => {
    expect(verifiedEmail("google", { email: "A@Acme.com", email_verified: true })).toBe("a@acme.com");
    expect(verifiedEmail("google", { email: "a@acme.com", email_verified: false })).toBeNull();
    expect(verifiedEmail("google", { email: "a@acme.com", email_verified: "true" })).toBeNull();
    expect(verifiedEmail("google", { email_verified: true })).toBeNull();
  });
  it("Microsoft: takes email, else an email-shaped preferred_username", () => {
    expect(verifiedEmail("microsoft", { email: "a@acme.com" })).toBe("a@acme.com");
    expect(verifiedEmail("microsoft", { preferred_username: "b@acme.com" })).toBe("b@acme.com");
    expect(verifiedEmail("microsoft", { preferred_username: "not-an-email" })).toBeNull();
  });
  it("rejects odd addresses", () => { expect(verifiedEmail("google", { email: "a b@acme.com", email_verified: true })).toBeNull(); });
});

describe("helpers", () => {
  it("builds the return address on the web origin, where the proxy forwards it", () => expect(redirectUri("https://app.example.com/", "google")).toBe("https://app.example.com/api/v1/auth/oidc/google/callback"));
  it("PKCE challenge matches the RFC 7636 example", () => expect(challengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"));
});
