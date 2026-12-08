import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";
// Imported directly (not through cookies/index) so this works whichever optional updates are installed.
// eslint-disable-next-line consentos/module-boundaries
import { resolvePublicTarget } from "../cookies/safe-target.js";

/**
 * Reads a client's web page for Breach alerts. Only public addresses (DNS pinned, default ports, no credentials),
 * like the cookie scanner; every redirect is checked again. Scripts on the page are not run.
 */
const TIMEOUT_MS = 12_000;
const MAX_BYTES = 3_000_000;
const MAX_REDIRECTS = 5;
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 ANTIMORA-Watch/1.0";

export interface WatchedPage { url: string; status: number; html: string }

async function once(url: URL): Promise<IncomingMessage> {
  const [selected] = await resolvePublicTarget(url);
  const lookup = ((_h: string, opts: number | { all?: boolean }, cb: (...a: unknown[]) => void) => {
    if (typeof opts === "object" && opts.all) cb(null, [selected]); else cb(null, selected!.address, selected!.family);
  }) as unknown as LookupFunction;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const fn = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = fn(url, {
      method: "GET", lookup, timeout: TIMEOUT_MS,
      ...(url.protocol === "https:" && !isIP(host) ? { servername: host } : {}),
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-IN,en;q=0.9", "Accept-Encoding": "gzip, deflate, br" },
    }, resolve);
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error("the page took too long to answer")));
    req.once("error", reject);
    req.end();
  });
}

async function readBody(res: IncomingMessage): Promise<string> {
  const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
  let stream: Readable = res;
  if (enc.includes("br")) stream = res.pipe(createBrotliDecompress());
  else if (enc.includes("gzip")) stream = res.pipe(createGunzip());
  else if (enc.includes("deflate")) stream = res.pipe(createInflate());
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of stream) {
    size += (c as Buffer).length;
    if (size > MAX_BYTES) { res.destroy(); break; }
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchWatchedPage(raw: string): Promise<WatchedPage> {
  let url = new URL(raw);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await once(url);
    const status = res.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(status) && typeof res.headers.location === "string") {
      res.destroy();
      url = new URL(res.headers.location, url);
      continue;
    }
    if (status < 200 || status >= 400) { res.destroy(); throw new Error(`the page answered HTTP ${status}`); }
    return { url: url.toString(), status, html: await readBody(res) };
  }
  throw new Error("the page redirected too many times");
}

/** Have I Been Pwned API v3. The key is only needed for email and domain searches. */
export async function hibpRequest(path: string, key: string | null): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`https://haveibeenpwned.com/api/v3${path}`, {
    headers: { "User-Agent": "ANTIMORA-Breach-Alerts", ...(key ? { "hibp-api-key": key } : {}) },
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  return { status: res.status, body };
}
