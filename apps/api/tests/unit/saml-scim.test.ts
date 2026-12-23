import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { cleanCertificate, emailFromProfile, metadataXml, samlUrls, ssoUrlProblem } from "../../src/modules/auth/saml.js";
import { ScimError, pageOf, parseFilter, readPatch, readUser, splitName, userResource } from "../../src/modules/access/scim.js";
import { isProtocolBody } from "../../src/middleware/require-json.js";

const is = (type: string) => (t: string) => (t === type ? type : false);

describe("company sign-in rules", () => {
  it("takes the email from an attribute, else from a name id that is an address, never from anything else", () => {
    expect(emailFromProfile({ nameID: "opaque-1", email: "A.B@Acme.com" })).toBe("a.b@acme.com");
    expect(emailFromProfile({ nameID: "opaque-1", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress": ["x@acme.com"] })).toBe("x@acme.com");
    expect(emailFromProfile({ nameID: "carol@acme.com" })).toBe("carol@acme.com");
    expect(emailFromProfile({ nameID: "opaque-1" })).toBeNull();
    expect(emailFromProfile({ nameID: "a@b", email: "no spaces@x.com" })).toBeNull();
  });
  it("accepts https sign-in addresses, and http only outside production", () => {
    expect(ssoUrlProblem("https://idp.example.com/sso", true)).toBeNull();
    expect(ssoUrlProblem("http://idp.example.com/sso", true)).not.toBeNull();
    expect(ssoUrlProblem("http://localhost:4556/sso", false)).toBeNull();
    expect(ssoUrlProblem("ftp://x/y", false)).not.toBeNull();
    expect(ssoUrlProblem("https://user:pw@idp.example.com/", false)).not.toBeNull();
    expect(ssoUrlProblem("not a url", false)).not.toBeNull();
  });
  it("checks that a pasted certificate is real, current, and tidies it", () => {
    expect(() => cleanCertificate("hello")).toThrow(/certificate/i);
    expect(() => cleanCertificate("A".repeat(200))).toThrow(/could not be read/i);
    const pem = execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "/dev/null", "-days", "5", "-subj", "/CN=t"], { stdio: ["ignore", "pipe", "ignore"] }).toString();
    const clean = cleanCertificate(pem.replace(/\n/g, " "));
    expect(clean.startsWith("-----BEGIN CERTIFICATE-----\n")).toBe(true);
  });
  it("publishes the addresses the identity provider needs", () => {
    const id = "01a24c18-bb44-75e9-a33b-d75e7f824f59";
    const u = samlUrls("https://app.example.com/", id);
    expect(u.acs).toBe(`https://app.example.com/api/v1/auth/saml/${id}/acs`);
    const x = metadataXml("https://app.example.com", id);
    expect(x).toContain(`entityID="${u.entityId}"`);
    expect(x).toContain(`Location="${u.acs}"`);
    expect(x).toContain('WantAssertionsSigned="true"');
  });
  it("lets only the two protocol bodies past the JSON-only rule", () => {
    const org = "01a24c18-bb44-75e9-a33b-d75e7f824f59";
    const form = { method: "POST", is: is("application/x-www-form-urlencoded") };
    expect(isProtocolBody(form, `/api/v1/auth/saml/${org}/acs`)).toBe(true);
    expect(isProtocolBody(form, `/api/v1/auth/saml/${org}/start`)).toBe(false);
    expect(isProtocolBody(form, "/api/v1/auth/login")).toBe(false);
    expect(isProtocolBody({ method: "GET", is: is("application/x-www-form-urlencoded") }, `/api/v1/auth/saml/${org}/acs`)).toBe(false);
    const scim = { method: "POST", is: is("application/scim+json") };
    expect(isProtocolBody(scim, "/api/v1/scim/v2/Users")).toBe(true);
    expect(isProtocolBody(scim, "/api/v1/organizations")).toBe(false);
  });
});

describe("user sync rules", () => {
  it("reads only the lookup filter identity providers use", () => {
    expect(parseFilter(undefined)).toBeNull();
    expect(parseFilter('userName eq "a@b.com"')).toEqual({ attr: "username", value: "a@b.com" });
    expect(parseFilter('externalId EQ "x\\"y"')).toEqual({ attr: "externalid", value: 'x"y' });
    expect(() => parseFilter('userName co "a"')).toThrow(ScimError);
    expect(() => parseFilter('userName eq "a" or userName eq "b"')).toThrow(ScimError);
  });
  it("keeps page sizes sane", () => {
    expect(pageOf(undefined, undefined)).toEqual({ start: 1, count: 50 });
    expect(pageOf("0", "5000")).toEqual({ start: 1, count: 100 });
    expect(pageOf("3", "-4")).toEqual({ start: 3, count: 0 });
  });
  it("reads a user and refuses a userName that is not an email", () => {
    const u = readUser({ userName: " Bo@Acme.com ", name: { givenName: "Bo", familyName: "Lee" }, externalId: "e1", active: "false" });
    expect(u).toEqual({ email: "bo@acme.com", displayName: "Bo Lee", externalId: "e1", active: false });
    expect(readUser({ userName: "x@acme.com" }).displayName).toBe("x");
    expect(() => readUser({ userName: "nope" })).toThrow(ScimError);
    expect(() => readUser(null)).toThrow(ScimError);
  });
  it("reads every shape of PATCH that Okta and Azure send, and refuses what it must", () => {
    expect(readPatch({ Operations: [{ op: "replace", path: "active", value: false }] })).toEqual({ active: false });
    expect(readPatch({ Operations: [{ op: "Replace", path: "active", value: "True" }] })).toEqual({ active: true });
    expect(readPatch({ Operations: [{ op: "replace", value: { active: false, displayName: "Z" } }] })).toEqual({ active: false, displayName: "Z" });
    expect(readPatch({ Operations: [{ op: "add", path: "title", value: "x" }, { op: "remove", path: "title" }] })).toEqual({});
    expect(() => readPatch({ Operations: [{ op: "replace", path: "userName", value: "z@x.com" }] })).toThrow(/cannot be changed/);
    expect(() => readPatch({ Operations: [{ op: "replace", path: "active", value: "maybe" }] })).toThrow(ScimError);
    expect(() => readPatch({ Operations: [{ op: "move" }] })).toThrow(ScimError);
    expect(() => readPatch({})).toThrow(ScimError);
  });
  it("describes a person the standard way", () => {
    expect(splitName("Ada Lovelace King")).toEqual({ givenName: "Ada", familyName: "Lovelace King" });
    const d = new Date("2026-01-02T03:04:05Z");
    const r = userResource({ id: "1", email: "a@b.com", display_name: "Ada L", active: true, external_id: "e", created_at: d, updated_at: d }, "https://x/scim/v2");
    expect(r.userName).toBe("a@b.com");
    expect(r.active).toBe(true);
    expect(r.meta.location).toBe("https://x/scim/v2/Users/1");
  });
});
