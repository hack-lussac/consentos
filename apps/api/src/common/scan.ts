import { createConnection } from "node:net";
import { inflateRawSync } from "node:zlib";

/**
 * Checks an uploaded file before it is stored.
 *  1. Built-in checks, always on: the standard antivirus test string, macros and embedded objects in Office files,
 *     active content in PDFs, programs hidden inside images, and zip bombs. These catch common risky files; they are NOT a virus scanner.
 *  2. ClamAV, only when CLAMAV_HOST is set: the file is streamed to a clamd server and any detection rejects it.
 * The result says which engine looked at the file, so nobody believes it was scanned more than it was.
 */
export interface ScanResult { ok: boolean; engine: "built-in" | "clamav+built-in"; reason?: string; note: string }
export interface ClamOptions { host: string; port: number; required: boolean; timeoutMs?: number }

const EICAR = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
const MAX_ENTRIES = 2000, MAX_UNPACKED = 200 * 1024 * 1024, MAX_RATIO = 200;

/** Reads the zip's central directory without unpacking anything. */
export function zipEntries(b: Buffer): { name: string; size: number; packed: number }[] | null {
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]), Math.max(0, b.length - 66000));
  const at = end >= 0 ? end : b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (at < 0 || at + 22 > b.length) return null;
  const count = b.readUInt16LE(at + 10); let off = b.readUInt32LE(at + 16);
  if (count > MAX_ENTRIES * 5) return [{ name: "", size: Number.MAX_SAFE_INTEGER, packed: 1 }];
  const out: { name: string; size: number; packed: number }[] = [];
  for (let i = 0; i < count; i++) {
    if (off + 46 > b.length || b.readUInt32LE(off) !== 0x02014b50) return null;
    const packed = b.readUInt32LE(off + 20), size = b.readUInt32LE(off + 24), n = b.readUInt16LE(off + 28), m = b.readUInt16LE(off + 30), k = b.readUInt16LE(off + 32);
    out.push({ name: b.subarray(off + 46, off + 46 + n).toString("utf8"), size, packed }); off += 46 + n + m + k;
  }
  return out;
}

export function builtInScan(data: Buffer, ext: string): { ok: boolean; reason?: string } {
  if (data.includes(EICAR)) return { ok: false, reason: "The file contains the standard antivirus test signature." };
  if (ext === "docx" || ext === "xlsx") {
    const es = zipEntries(data);
    if (!es) return { ok: false, reason: "The file's structure is damaged." };
    if (es.length > MAX_ENTRIES) return { ok: false, reason: "The file has too many parts." };
    const total = es.reduce((n, e) => n + e.size, 0);
    if (total > MAX_UNPACKED || es.some((e) => e.size > 1000 && e.size / Math.max(1, e.packed) > MAX_RATIO)) return { ok: false, reason: "The file unpacks to an unreasonable size." };
    for (const e of es) {
      const n = e.name.toLowerCase();
      if (n.startsWith("/") || n.includes("..")) return { ok: false, reason: "The file has a part with an unsafe path." };
      if (n.endsWith("vbaproject.bin") || n.includes("/vba")) return { ok: false, reason: "The file contains macros. Send a version without macros." };
      if (n.includes("activex") || n.includes("/embeddings/") || n.endsWith(".exe") || n.endsWith(".dll") || n.endsWith(".js") || n.endsWith(".vbs") || n.endsWith(".bat")) return { ok: false, reason: "The file contains embedded programs or objects." };
    }
    const ct = es.find((e) => e.name === "[Content_Types].xml");
    if (ct && ct.size < 200_000) {
      try {
        const start = data.indexOf(Buffer.from("[Content_Types].xml"));
        const h = start >= 0 ? start - 30 : -1;
        if (h >= 0 && data.readUInt32LE(h) === 0x04034b50 && data.readUInt16LE(h + 8) === 8) {
          const body = inflateRawSync(data.subarray(h + 30 + data.readUInt16LE(h + 26) + data.readUInt16LE(h + 28)), { maxOutputLength: 400_000 }).toString("utf8");
          if (/macroEnabled|vbaProject/i.test(body)) return { ok: false, reason: "The file is macro-enabled. Send a version without macros." };
        }
      } catch { /* a part we can't read is not proof of a problem; the name checks above still apply */ }
    }
  }
  if (ext === "pdf") {
    const s = data.toString("latin1");
    if (/\/(JavaScript|JS|Launch|EmbeddedFile|RichMedia|XFA)\b/.test(s)) return { ok: false, reason: "The PDF contains scripts or embedded files. Send a flattened PDF." };
  }
  if (ext === "png" || ext === "jpg") {
    const s = data.toString("latin1");
    if (/<script|<\?php|<html/i.test(s) || s.includes("MZ\x90\x00")) return { ok: false, reason: "The image contains hidden code." };
  }
  return { ok: true };
}

/** clamd INSTREAM: length-prefixed chunks, then a zero-length chunk; the reply is "stream: OK" or "stream: <name> FOUND". */
export function clamScan(data: Buffer, o: ClamOptions): Promise<{ clean: boolean; reply: string }> {
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host: o.host, port: o.port });
    let reply = ""; let done = false;
    const end = (fn: () => void) => { if (!done) { done = true; sock.destroy(); fn(); } };
    sock.setTimeout(o.timeoutMs ?? 20_000, () => end(() => reject(new Error("The virus scanner timed out."))));
    sock.on("error", (e) => end(() => reject(e)));
    sock.on("data", (c) => { reply += c.toString("utf8"); });
    sock.on("close", () => end(() => { const r = reply.replace(/\0/g, "").trim(); if (r) resolve({ clean: /\bOK$/.test(r), reply: r }); else reject(new Error("The virus scanner gave no answer.")); }));
    sock.on("connect", () => {
      sock.write("zINSTREAM\0");
      for (let i = 0; i < data.length; i += 65536) { const part = data.subarray(i, Math.min(data.length, i + 65536)); const len = Buffer.alloc(4); len.writeUInt32BE(part.length); sock.write(len); sock.write(part); }
      sock.write(Buffer.alloc(4));
    });
  });
}

export async function scanUpload(data: Buffer, ext: string, clam?: ClamOptions): Promise<ScanResult> {
  const b = builtInScan(data, ext);
  if (!b.ok) return { ok: false, engine: "built-in", reason: b.reason ?? "The file was refused.", note: b.reason ?? "" };
  if (!clam) return { ok: true, engine: "built-in", note: "Built-in checks passed (no antivirus engine is connected)." };
  try {
    const r = await clamScan(data, clam);
    if (!r.clean) return { ok: false, engine: "clamav+built-in", reason: "The antivirus scan found a problem with this file.", note: r.reply.slice(0, 200) };
    return { ok: true, engine: "clamav+built-in", note: "Scanned with ClamAV and built-in checks." };
  } catch (e) {
    if (clam.required) return { ok: false, engine: "clamav+built-in", reason: "The virus scanner is not available right now, so the file can't be accepted. Try again later.", note: (e as Error).message.slice(0, 200) };
    return { ok: true, engine: "built-in", note: "Built-in checks passed. The antivirus engine could not be reached, so it did not scan this file." };
  }
}

// ---------------------------------------------------------------------------------------------- shared by every upload route
let configured: ClamOptions | undefined;
/** Called once at start-up with the ClamAV settings (or nothing, for built-in checks only). */
export function configureScanner(o: ClamOptions | undefined) { configured = o; }
export function uploadScanner(): ClamOptions | undefined { return configured; }

/** Asks clamd whether it is alive and which version it runs. Never throws. */
export function scannerStatus(o: ClamOptions | undefined = configured, timeoutMs = 2500): Promise<{ configured: boolean; connected: boolean; required: boolean; version: string; error: string }> {
  if (!o) return Promise.resolve({ configured: false, connected: false, required: false, version: "", error: "" });
  return new Promise((resolve) => {
    const sock = createConnection({ host: o.host, port: o.port });
    let reply = ""; let done = false;
    const end = (error: string) => { if (done) return; done = true; sock.destroy(); const r = reply.replace(/\0/g, "").trim(); resolve({ configured: true, connected: !error && r !== "", required: o.required, version: r, error }); };
    sock.setTimeout(timeoutMs, () => end("The scanner did not answer in time."));
    sock.on("error", () => end("The scanner could not be reached."));
    sock.on("data", (c) => { reply += c.toString("utf8"); });
    sock.on("close", () => end(""));
    sock.on("connect", () => sock.write("zVERSION\0"));
  });
}

/** For routes that have already read a file into memory. Returns the refusal reason, or null when the file may be stored. */
export async function refuseIfUnsafe(file: { originalname: string; buffer: Buffer }): Promise<string | null> {
  const ext = (file.originalname.split(".").pop() ?? "").toLowerCase();
  const r = await scanUpload(file.buffer, ext, configured);
  return r.ok ? null : (r.reason ?? "This file was refused by the safety checks.");
}
