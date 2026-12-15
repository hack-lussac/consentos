import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MailchimpConnector, mailchimpDc, ConnectorError } from "../../src/modules/dataconnect/connectors.js";
import { normalizeConnection } from "../../src/modules/dataconnect/dataconnect.service.js";

const KEY = `${"0123456789abcdef".repeat(2)}-us21`;
const md5 = (e: string) => createHash("md5").update(e).digest("hex");

function fakeFetch(opts: { members: Record<string, Record<string, unknown>> }) {
  const calls: { url: string; method: string; auth: string | null }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ url, method, auth: new Headers(init.headers).get("authorization") });
    const u = new URL(url);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (u.pathname === "/3.0/ping") return json(200, { health_status: "Everything's Chimpy!" });
    if (u.pathname === "/3.0/lists") return json(200, { lists: [{ id: "L1", name: "Newsletter" }, { id: "L2", name: "Sales" }] });
    const m = /^\/3\.0\/lists\/(\w+)\/members\/(\w+)(\/actions\/delete-permanent)?$/.exec(u.pathname);
    if (m) {
      const row = opts.members[`${m[1]}:${m[2]}`];
      if (!row) return json(404, { title: "Resource Not Found" });
      if (m[3]) { delete opts.members[`${m[1]}:${m[2]}`]; return new Response(null, { status: 204 }); }
      return json(200, row);
    }
    return json(500, {});
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("Mailchimp connector", () => {
  it("reads the data center from the key", () => {
    expect(mailchimpDc(KEY)).toBe("us21");
    expect(mailchimpDc("nonsense")).toBeNull();
    expect(() => new MailchimpConnector({ apiKey: "bad" })).toThrow(ConnectorError);
  });
  it("finds the person in every audience and erases them", async () => {
    const members = {
      [`L1:${md5("asha@example.com")}`]: { email_address: "Asha@Example.com", status: "subscribed", merge_fields: { FNAME: "Asha", LNAME: "Rao" } },
      [`L2:${md5("asha@example.com")}`]: { email_address: "asha@example.com", status: "unsubscribed", merge_fields: {} },
    };
    const { f, calls } = fakeFetch({ members });
    const c = new MailchimpConnector({ apiKey: KEY }, f);
    expect(await c.test()).toMatch(/Connected/);
    expect(calls[0]!.url).toContain("https://us21.api.mailchimp.com/3.0/");
    expect(calls[0]!.auth).toMatch(/^Basic /);
    const found = await c.find("ASHA@example.com");
    expect(found.records.map((r) => r.fields.Audience)).toEqual(["Newsletter", "Sales"]);
    expect(found.records[0]!.label).toBe("Asha Rao");
    expect((await c.find("nobody@example.com")).records).toHaveLength(0);
    const done = await c.erase("asha@example.com");
    expect(done.status).toBe("done");
    expect(done.erased).toHaveLength(2);
    expect(Object.keys(members)).toHaveLength(0);
    expect((await c.erase("asha@example.com")).status).toBe("not_found");
  });
  it("validates the key when saving", () => {
    expect(normalizeConnection({ provider: "mailchimp", name: "m", apiKey: KEY })).toEqual({ config: { dc: "us21" }, secret: { apiKey: KEY } });
    expect(() => normalizeConnection({ provider: "mailchimp", name: "m", apiKey: "abc" })).toThrow();
  });
});
