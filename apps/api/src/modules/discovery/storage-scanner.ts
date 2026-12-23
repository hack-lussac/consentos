import { Agent } from "node:https";
import { Agent as HttpAgent } from "node:http";
import { GetBucketPolicyStatusCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { BadRequestError } from "../../common/errors.js";
// eslint-disable-next-line consentos/module-boundaries
import { resolvePublicHost } from "../cookies/safe-target.js";
import { classifyAll, type FoundColumn } from "./classifier.js";
import type { PgScanResult } from "./pg-scanner.js";
import { scanFile } from "./scanners.js";

/**
 * Reads a customer's cloud storage bucket (any S3-compatible service: AWS S3, Cloudflare R2, Backblaze B2, MinIO) for Data discovery.
 * Read-only: it lists object names and reads the first part of CSV, TSV and JSON files. Other files (PDFs, images, office files) are
 * judged by their name only. Nothing is downloaded in full or kept: only counts and masked examples are stored. The secret key is
 * never logged or returned, and a custom endpoint must be a public address.
 */
export interface StorageConfig { endpoint: string; region: string; bucket: string; prefix: string; sample: number; maxObjects: number }
export interface StorageSecret { password: string; accessKeyId: string }

const READABLE = /\.(csv|tsv|json|ndjson|jsonl)$/i;
const NAME_ONLY = /\.(pdf|png|jpe?g|gif|webp|heic|tiff?|bmp|docx?|xlsx?|pptx?|odt|ods|txt|rtf|zip|7z|rar|tar|gz|tgz|sql|dump|bak|mdb|sqlite|parquet|avro)$/i;
const READ_BYTES = 256 * 1024;
const MAX_FILES_READ = 60;
const MAX_NAME_ONLY = 4000;
const BUDGET_MS = 90_000;
const allowPrivate = () => process.env.NODE_ENV !== "production" && process.env.DISCOVERY_ALLOW_PRIVATE_HOSTS === "1";

export const isReadable = (key: string) => READABLE.test(key);
export const isNameOnly = (key: string) => NAME_ONLY.test(key) && !READABLE.test(key);

/**
 * Only the start of a big file is read, so the last row is usually cut in half. This drops the cut part so the rest parses:
 * CSV, TSV and line-per-record JSON are cut at the last new line, and a JSON list at the last complete record.
 */
export function wholeRecordsOnly(text: string, key: string, truncated: boolean): string {
  if (!truncated) return text;
  const t = text.replace(/^\uFEFF/, "");
  if (/\.json$/i.test(key) && /^\s*\[/.test(t)) {
    let end = t.lastIndexOf("}");
    for (let tries = 0; end > 0 && tries < 50; tries++, end = t.lastIndexOf("}", end - 1)) {
      const candidate = `${t.slice(0, end + 1)}]`;
      try { JSON.parse(candidate); return candidate; } catch { /* try an earlier record */ }
    }
    return t;
  }
  const nl = t.lastIndexOf("\n");
  return nl > 0 ? t.slice(0, nl) : t;
}

/** The part of an object key shown as the "table": the folder, so that all files in one folder read as one place. */
const where = (key: string) => key.slice(0, 200);

export function storageFriendly(e: unknown): string {
  const err = e as { name?: string; Code?: string; code?: string; $metadata?: { httpStatusCode?: number } };
  const code = err.name ?? err.Code ?? err.code ?? "";
  switch (code) {
    case "NoSuchBucket": return "That bucket does not exist. Check the bucket name and region.";
    case "InvalidAccessKeyId": return "The access key ID was not recognised.";
    case "SignatureDoesNotMatch": return "The secret key does not match the access key ID.";
    case "AccessDenied": case "AllAccessDisabled": case "Forbidden": return "The key is not allowed to list or read this bucket. Give it read-only access (list and get objects).";
    case "PermanentRedirect": case "AuthorizationHeaderMalformed": case "IllegalLocationConstraintException": return "The region looks wrong for this bucket. Check the region.";
    case "ENOTFOUND": case "EAI_AGAIN": return "The storage address could not be found. Check the endpoint.";
    case "ECONNREFUSED": return "The storage service refused the connection. Check the endpoint.";
    case "ETIMEDOUT": case "ECONNRESET": case "TimeoutError": case "RequestTimeout": return "The storage service did not answer in time. Try again.";
    case "SlowDown": case "ServiceUnavailable": return "The storage service is busy. Try again later.";
  }
  if (err.$metadata?.httpStatusCode === 403) return "The key is not allowed to list or read this bucket. Give it read-only access (list and get objects).";
  if (err.$metadata?.httpStatusCode === 404) return "That bucket or address was not found. Check the bucket name and endpoint.";
  return "The bucket could not be read. Check the details and try again.";
}

export function normalizeEndpoint(raw: string): string {
  const v = raw.trim();
  if (!v) return "";
  let u: URL;
  try { u = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`); } catch { throw new BadRequestError("The endpoint is not a valid web address."); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && allowPrivate())) throw new BadRequestError("The endpoint must start with https://.");
  if (u.username || u.password) throw new BadRequestError("Do not put a user name or password in the endpoint. Use the key fields.");
  return `${u.protocol}//${u.host}`;
}

async function client(cfg: StorageConfig, secret: StorageSecret): Promise<S3Client> {
  let requestHandler: Record<string, unknown>;
  if (cfg.endpoint) {
    const u = new URL(cfg.endpoint);
    let pinned: { address: string; family: number } | null = null;
    if (!allowPrivate()) {
      const addrs = await resolvePublicHost(u.hostname).catch(() => { throw new BadRequestError("That address is private or not reachable from the internet. Use a public storage address."); });
      pinned = addrs[0]!;
    }
    // The address checked above is the one used, so a changed DNS answer cannot redirect the connection.
    const lookup = pinned ? ((_h: string, _o: unknown, cb: (e: Error | null, a: string, f: number) => void) => cb(null, pinned!.address, pinned!.family)) : undefined;
    const opts = { keepAlive: false, ...(lookup ? { lookup } : {}) } as never;
    requestHandler = { httpsAgent: new Agent(opts), httpAgent: new HttpAgent(opts), connectionTimeout: 10_000, requestTimeout: 30_000 };
  } else requestHandler = { connectionTimeout: 10_000, requestTimeout: 30_000 };
  return new S3Client({
    region: cfg.region || "us-east-1", endpoint: cfg.endpoint || undefined, forcePathStyle: !!cfg.endpoint, maxAttempts: 2, requestHandler: requestHandler as never,
    credentials: { accessKeyId: secret.accessKeyId, secretAccessKey: secret.password },
  });
}

export async function testStorage(cfg: StorageConfig, secret: StorageSecret): Promise<string> {
  const c = await client(cfg, secret);
  try {
    const r = await c.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: cfg.prefix || undefined, MaxKeys: 1000 }));
    const n = r.Contents?.length ?? 0;
    return `Connected. ${n}${r.IsTruncated ? " or more" : ""} object${n === 1 ? "" : "s"} can be listed${cfg.prefix ? ` under ${cfg.prefix}` : ""}.`;
  } catch (e) { throw new BadRequestError(storageFriendly(e)); }
  finally { c.destroy(); }
}

async function readStart(c: S3Client, bucket: string, key: string): Promise<{ text: string; truncated: boolean }> {
  const r = await c.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${READ_BYTES - 1}` }));
  const bytes = await r.Body!.transformToByteArray();
  const total = Number(/\/(\d+)$/.exec(r.ContentRange ?? "")?.[1] ?? bytes.length);
  return { text: new TextDecoder("utf-8", { fatal: false }).decode(bytes), truncated: total > bytes.length };
}

export async function scanStorage(cfg: StorageConfig, secret: StorageSecret, words: Map<string, string>, now = new Date()): Promise<PgScanResult> {
  const started = Date.now();
  const c = await client(cfg, secret);
  const problems: string[] = [];
  try {
    const keys: { key: string; size: number }[] = [];
    let token: string | undefined; let more = false;
    try {
      do {
        const r = await c.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: cfg.prefix || undefined, MaxKeys: 1000, ContinuationToken: token }));
        for (const o of r.Contents ?? []) if (o.Key && !o.Key.endsWith("/")) keys.push({ key: o.Key, size: Number(o.Size ?? 0) });
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
        if (keys.length >= cfg.maxObjects && token) { more = true; token = undefined; }
      } while (token);
    } catch (e) { throw new BadRequestError(storageFriendly(e)); }
    const listed = keys.slice(0, cfg.maxObjects);
    if (more || keys.length > cfg.maxObjects) problems.push(`Only the first ${cfg.maxObjects} objects were checked. Narrow the folder (prefix) to check the rest.`);

    // Is the whole bucket open to the internet? Only some services can answer this; the others are skipped.
    try {
      const st = await c.send(new GetBucketPolicyStatusCommand({ Bucket: cfg.bucket }));
      if (st.PolicyStatus?.IsPublic) problems.push("This bucket is publicly readable. Anyone on the internet can read what is in it. Make it private unless the files are meant to be public.");
    } catch { /* not supported or not allowed */ }

    const columns: Parameters<typeof classifyAll>[0] = [];
    let rows = 0, read = 0, skipped = 0, nameOnly = 0;
    const sample = Math.min(Math.max(cfg.sample, 0), 500);
    for (const o of listed) {
      if (isReadable(o.key)) {
        if (sample === 0 || read >= MAX_FILES_READ || Date.now() - started > BUDGET_MS || o.size === 0) { skipped++; continue; }
        try {
          const { text, truncated } = await readStart(c, cfg.bucket, o.key);
          const s = scanFile(o.key, wholeRecordsOnly(text, o.key, truncated), sample);
          read++; rows += s.columns.reduce((m, x) => Math.max(m, x.values?.length ?? 0), 0);
          for (const col of s.columns) columns.push({ ...col, table: where(o.key), rowEstimate: truncated ? null : s.stats.rows });
        } catch (e) {
          skipped++;
          if (problems.length < 10) problems.push(`${o.key.slice(0, 80)}: ${e instanceof BadRequestError ? e.publicMessage : e instanceof Error && /JSON|empty/.test(e.message) ? e.message : "could not be read"}`);
        }
      } else if (isNameOnly(o.key) && nameOnly < MAX_NAME_ONLY) {
        nameOnly++;
        const slash = o.key.lastIndexOf("/");
        const base = o.key.slice(slash + 1).replace(/\.[^.]+$/, "").replace(/[_.-]+/g, " ");
        columns.push({ table: where(o.key.slice(0, slash + 1) || "(bucket root)/"), column: base, dataType: "file", values: null, rowEstimate: null });
      }
    }
    if (read >= MAX_FILES_READ) problems.push(`Only the first ${MAX_FILES_READ} readable files had their contents checked. The rest were not opened.`);
    // A file name alone is weak evidence ("holiday_photo.png"), so name-only hits must be fairly sure to be listed.
    const found: FoundColumn[] = classifyAll(columns, words, now).filter((f) => f.dataType !== "file" || f.confidence >= 70);
    return { found, stats: { tables: new Set(columns.map((x) => x.table)).size, columns: columns.length, sampledTables: read, skippedTables: skipped, rows, problems } };
  } finally { c.destroy(); }
}
