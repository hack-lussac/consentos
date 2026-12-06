import { describe, expect, it } from "vitest";
import { HubSpotConnector, SalesforceConnector, ShopifyConnector } from "../../src/modules/dataconnect/connectors.js";
import { normalizeConnection } from "../../src/modules/dataconnect/dataconnect.service.js";

type Call = { url: string; method: string; headers: Headers; body: string };
function fakeFetch(handler: (c: Call) => { status?: number; body?: unknown }) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const c = { url: String(url), method: init.method ?? "GET", headers: new Headers(init.headers), body: String(init.body ?? "") };
    calls.push(c);
    const r = handler(c);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("customer system settings", () => {
  it("accepts only myshopify.com store addresses and Salesforce domains", () => {
    expect(normalizeConnection({ provider: "shopify", name: "", shop: "acme", accessToken: "t" }).config.shop).toBe("acme.myshopify.com");
    expect(() => normalizeConnection({ provider: "shopify", name: "", shop: "evil.com", accessToken: "t" })).toThrow(/myshopify/);
    expect(() => normalizeConnection({ provider: "salesforce", name: "", instanceUrl: "https://evil.example.com", clientId: "a", clientSecret: "b" })).toThrow(/Salesforce/);
    expect(normalizeConnection({ provider: "salesforce", name: "", instanceUrl: "acme.my.salesforce.com/x", clientId: "a", clientSecret: "b" }).config.instanceUrl).toBe("https://acme.my.salesforce.com");
  });
});

describe("Shopify", () => {
  it("keeps only the exact address and asks Shopify to erase each match", async () => {
    const { f, calls } = fakeFetch((c) => {
      const q = JSON.parse(c.body).query as string;
      if (q.includes("customers(")) return { body: { data: { customers: { nodes: [{ id: "gid://1", email: "Riya@Example.com" }, { id: "gid://2", email: "riya.x@example.com" }] } } } };
      return { body: { data: { customerRequestDataErasure: { customerId: "gid://1", userErrors: [] } } } };
    });
    const r = await new ShopifyConnector({ shop: "acme.myshopify.com" }, { accessToken: "shpat_x" }, f).erase("riya@example.com");
    expect(r).toMatchObject({ status: "queued", erased: [{ id: "gid://1" }] });
    expect(calls.every((c) => c.url.startsWith("https://acme.myshopify.com/") && c.headers.get("x-shopify-access-token") === "shpat_x")).toBe(true);
  });
});

describe("HubSpot", () => {
  it("uses the GDPR delete by email only when the contact exists", async () => {
    const { f, calls } = fakeFetch((c) => (c.url.endsWith("/search") ? { body: { results: [{ id: "9", properties: { email: "a@b.co" } }] } } : { status: 204 }));
    const r = await new HubSpotConnector({ accessToken: "pat-x" }, f).erase("a@b.co");
    expect(r.status).toBe("done");
    expect(calls[1]).toMatchObject({ url: "https://api.hubapi.com/crm/v3/objects/contacts/gdpr-delete", method: "POST" });
    expect(JSON.parse(calls[1]!.body)).toEqual({ idProperty: "email", objectId: "a@b.co" });
    const none = fakeFetch(() => ({ body: { results: [] } }));
    expect((await new HubSpotConnector({ accessToken: "pat-x" }, none.f).erase("a@b.co")).status).toBe("not_found");
    expect(none.calls).toHaveLength(1);
  });
});

describe("Salesforce", () => {
  it("escapes the address in SOQL and ignores an instance_url outside Salesforce", async () => {
    const { f, calls } = fakeFetch((c) => (c.url.endsWith("/oauth2/token") ? { body: { access_token: "tok", instance_url: "https://attacker.example" } } : { body: { records: [] } }));
    await new SalesforceConnector({ instanceUrl: "https://acme.my.salesforce.com" }, { clientId: "a", clientSecret: "b" }, f).find("o'brien@x.co");
    const q = calls.filter((c) => c.url.includes("/query"));
    expect(q).toHaveLength(2);
    expect(q.every((c) => c.url.startsWith("https://acme.my.salesforce.com/"))).toBe(true);
    expect(decodeURIComponent(q[0]!.url)).toContain("Email = 'o\\'brien@x.co'");
  });
});
