import { describe, expect, it } from "vitest";
import { buildXlsx } from "../../src/modules/vendors/xlsx.js";

import { createServer } from "node:net";
import { builtInScan, scanUpload } from "../../src/modules/vendors/scan.js";

describe("upload scanning", () => {
  const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
  it("refuses the antivirus test string, active PDFs and code hidden in images", () => {
    expect(builtInScan(Buffer.concat([Buffer.from("%PDF-1.4\n"), eicar]), "pdf").ok).toBe(false);
    expect(builtInScan(Buffer.from("%PDF-1.4\n1 0 obj<</S/JavaScript /JS (app.alert(1))>>endobj"), "pdf").ok).toBe(false);
    expect(builtInScan(Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj"), "pdf").ok).toBe(true);
    expect(builtInScan(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("<script>alert(1)</script>")]), "png").ok).toBe(false);
  });
  it("accepts a plain workbook and refuses one with macros or a zip bomb", () => {
    expect(builtInScan(buildXlsx([{ name: "s", rows: [["a"]] }]), "xlsx").ok).toBe(true);
    const macro = buildXlsx([{ name: "s", rows: [["a"]] }]);
    const evil = Buffer.concat([macro]);
    // add a fake central-directory entry named like a macro part by building a tiny zip by hand
    const name = Buffer.from("xl/vbaProject.bin"); const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length, 16);
    const z = Buffer.concat([lh, name, cd, name, end]);
    expect(builtInScan(z, "docx").ok).toBe(false);
    expect(evil.length).toBeGreaterThan(0);
    const bomb = Buffer.from(z); const cdAt = 30 + name.length; bomb.writeUInt32LE(5000, cdAt + 20); bomb.writeUInt32LE(900_000_000, cdAt + 24); bomb.write("xl/ok.xml", cdAt + 46); 
    expect(builtInScan(bomb, "docx").ok).toBe(false);
  });
  const fakeClam = (answer: string) => new Promise<{ port: number; close: () => void; got: () => number }>((res) => {
    let received = 0;
    const s = createServer((c) => { c.on("data", (d) => { received += d.length; if (d.subarray(d.length - 4).equals(Buffer.alloc(4))) c.end(answer + "\0"); }); });
    s.listen(0, "127.0.0.1", () => res({ port: (s.address() as { port: number }).port, close: () => s.close(), got: () => received }));
  });
  it("sends the file to clamd and obeys the answer", async () => {
    const ok = await fakeClam("stream: OK"); const r = await scanUpload(Buffer.from("%PDF-1.4 hello"), "pdf", { host: "127.0.0.1", port: ok.port, required: true }); ok.close();
    expect(r).toMatchObject({ ok: true, engine: "clamav+built-in" }); expect(ok.got()).toBeGreaterThan(10);
    const bad = await fakeClam("stream: Win.Test.Thing FOUND"); const r2 = await scanUpload(Buffer.from("%PDF-1.4 hello"), "pdf", { host: "127.0.0.1", port: bad.port, required: false }); bad.close();
    expect(r2.ok).toBe(false);
  });
  it("fails closed when the scanner is required and down, open (with a note) when it is not", async () => {
    const down = { host: "127.0.0.1", port: 9, timeoutMs: 500 };
    expect((await scanUpload(Buffer.from("%PDF-1.4 x"), "pdf", { ...down, required: true })).ok).toBe(false);
    const soft = await scanUpload(Buffer.from("%PDF-1.4 x"), "pdf", { ...down, required: false });
    expect(soft.ok).toBe(true); expect(soft.engine).toBe("built-in"); expect(soft.note).toMatch(/did not scan/);
  });
});
