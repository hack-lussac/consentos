import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { configureScanner, refuseIfUnsafe, scannerStatus } from "../../src/common/scan.js";

const fake = (reply: (cmd: string) => string) => new Promise<{ port: number; close: () => void }>((resolve) => {
  const srv = createServer((s) => { let buf = Buffer.alloc(0); s.on("data", (c) => { buf = Buffer.concat([buf, c]); if (buf.toString("latin1").startsWith("zVERSION")) s.end(reply("VERSION") + "\0"); }); });
  srv.listen(0, "127.0.0.1", () => resolve({ port: (srv.address() as { port: number }).port, close: () => srv.close() }));
});

describe("upload scanner status", () => {
  it("says so when no scanner is configured", async () => {
    expect(await scannerStatus(undefined)).toMatchObject({ configured: false, connected: false });
  });
  it("reports the version when the scanner answers", async () => {
    const s = await fake(() => "ClamAV 9.9.9/1/Mon");
    const r = await scannerStatus({ host: "127.0.0.1", port: s.port, required: true });
    s.close();
    expect(r).toMatchObject({ configured: true, connected: true, required: true });
    expect(r.version).toContain("ClamAV");
  });
  it("reports a scanner that is down without throwing", async () => {
    const r = await scannerStatus({ host: "127.0.0.1", port: 1, required: false }, 800);
    expect(r).toMatchObject({ configured: true, connected: false });
    expect(r.error).not.toBe("");
  });
});

describe("shared upload check", () => {
  it("refuses the antivirus test string and accepts a plain text file", async () => {
    configureScanner(undefined);
    const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
    expect(await refuseIfUnsafe({ originalname: "a.txt", buffer: eicar })).not.toBeNull();
    expect(await refuseIfUnsafe({ originalname: "a.txt", buffer: Buffer.from("hello") })).toBeNull();
  });
  it("refuses everything when a required scanner is down", async () => {
    configureScanner({ host: "127.0.0.1", port: 1, required: true, timeoutMs: 800 });
    expect(await refuseIfUnsafe({ originalname: "a.txt", buffer: Buffer.from("hello") })).toMatch(/not available/);
    configureScanner(undefined);
  });
});
