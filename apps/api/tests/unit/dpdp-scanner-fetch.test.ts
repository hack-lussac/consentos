import { createServer, type Server } from "node:http";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Let the scanner reach a local test server (production code only ever connects to public addresses).
vi.mock("../../src/modules/cookies/index.js", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/cookies/index.js")>()),
  resolvePublicTarget: async () => [{ address: "127.0.0.1", family: 4 }],
}));
const { fetchPage, scanSite } = await import("../../src/modules/dpdp/site-scanner.js");

let server: Server; let base = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/") { res.writeHead(301, { location: "/home", "set-cookie": "_ga=GA1.2.3; Path=/" }); return res.end(); }
    if (req.url === "/home") {
      res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
      return res.end(gzipSync(`<html><body><script src="https://connect.facebook.net/en_US/fbevents.js"></script><a href="/privacy">Privacy policy</a></body></html>`));
    }
    if (req.url === "/privacy") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<p>Under the DPDP Act you can withdraw consent. Write to grievance officer dpo@shop.test.</p>"); }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://localhost:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("website scan fetch", () => {
  it("follows redirects, keeps cookies set on the way and unzips the page", async () => {
    const p = await fetchPage(`${base}/`);
    expect(p.url).toBe(`${base}/home`);
    expect(p.setCookies.join()).toMatch(/_ga=/);
    expect(p.html).toMatch(/fbevents/);
  });
  it("scans the home page and the linked privacy notice", async () => {
    const r = await scanSite(`${base}/`);
    const s = (code: string) => r.checks.find((c) => c.code === code)?.status;
    expect(r.findings.privacyUrl).toBe(`${base}/privacy`);
    expect(s("SITE_COOKIES")).toBe("FAIL");
    expect(s("SITE_TRACKERS")).toBe("FAIL");
    expect(s("SITE_NOTICE_DPDP")).toBe("PASS");
    expect(s("SITE_WITHDRAW")).toBe("PASS");
    expect(s("SITE_CONTACT")).toBe("PASS");
  });
  it("explains an address that isn't a website", async () => {
    await expect(fetchPage(`${base}/missing`)).rejects.toThrow(/HTTP 404/);
  });
});
