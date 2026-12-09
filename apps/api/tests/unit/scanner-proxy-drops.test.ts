import { connect } from "node:net";
import { describe, expect, it } from "vitest";
import { scannerInternals } from "../../src/modules/cookies/browser-scanner.js";

// The browser closes connections at any moment while a page loads. The scanner's proxy must shrug that off:
// an unhandled socket error would stop the whole API (seen as "the server restarted during the audit").
describe("scanner egress proxy", () => {
  it("survives connections that are dropped mid-request", async () => {
    const p = await scannerInternals.startEgressProxy();
    const auth = Buffer.from(`${p.username}:${p.password}`).toString("base64");
    const drop = (req: string, delay: number) => new Promise<void>((done) => {
      const s = connect(p.port, "127.0.0.1", () => { s.write(req); setTimeout(() => { s.resetAndDestroy(); done(); }, delay); });
      s.on("error", () => done());
    });
    for (const d of [0, 2, 20, 150]) {
      await Promise.all([
        drop(`CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`, d),
        drop(`GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`, d),
        drop(`CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n`, d),
        drop("NOT HTTP\r\n\r\n", d),
      ]);
    }
    await new Promise((r) => setTimeout(r, 1500));
    expect(p.blocked()).toBeGreaterThanOrEqual(0); // reaching here means the process didn't crash
    await p.close();
  }, 20_000);
});
