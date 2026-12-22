import { createServer, type Server } from "node:http";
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
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "set-cookie": "sid=1; Path=/; HttpOnly; SameSite=Lax" });
      return res.end(`<a href="/privacy">Privacy policy</a><form action="/join"><input type="email" name="email"><input type="checkbox" name="offers" checked></form>`);
    }
    if (req.url === "/privacy") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<p>Privacy notice.</p>"); }
    if (req.url === "/.well-known/security.txt") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("Contact: mailto:security@shop.test\n"); }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://localhost:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("deeper checks on a really fetched page", () => {
  it("keeps the response headers", async () => {
    const p = await fetchPage(`${base}/`);
    expect(p.headers?.["x-content-type-options"]).toBe("nosniff");
  });
  it("reads headers, cookie flags, forms and security.txt from a live response", async () => {
    const r = await scanSite(`${base}/`);
    const s = (code: string) => r.checks.find((c) => c.code === code)?.status;
    expect(s("SITE_SECURITY_TXT")).toBe("PASS");
    expect(s("SITE_HEADERS")).toBe("WARN");
    expect(s("SITE_COOKIE_FLAGS")).toBe("PASS");
    expect(s("SITE_PRECHECKED")).toBe("FAIL");
    expect(s("SITE_FORMS")).toBe("FAIL");
  });
});
