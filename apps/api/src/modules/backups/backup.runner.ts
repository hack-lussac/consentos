import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir, readdir, rm, stat, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import pg from "pg";
import { backupFileName, compareCounts, toPrune, type BackupSettings, type Count } from "./backup-plan.js";

const run = promisify(execFile);
export const COUNT_TABLES = ["organizations", "users", "websites", "consent_records", "privacy_requests", "vendors"] as const;

export interface BackupResult { ok: boolean; file: string | null; bytes: number; tables: number; sha256: string | null; uploaded: boolean; restore: "passed" | "failed" | "skipped"; detail: string }

/** Connection details as environment variables, so the password never appears in the process list or in an error. */
function envFor(url: string, database?: string): NodeJS.ProcessEnv {
  const u = new URL(url);
  return { ...process.env, PGHOST: decodeURIComponent(u.hostname), PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: database ?? decodeURIComponent(u.pathname.replace(/^\//, "")), PGSSLMODE: u.searchParams.get("sslmode") ?? process.env.PGSSLMODE ?? "prefer", PGCONNECT_TIMEOUT: "15" };
}
const withDb = (url: string, database: string) => { const u = new URL(url); u.pathname = `/${database}`; return u.toString(); };
const scrub = (s: string) => s.replace(/(postgres(ql)?:\/\/)[^@\s]+@/gi, "$1***@").slice(0, 300);
const missing = (e: unknown) => (e as { code?: string }).code === "ENOENT";

async function counts(url: string): Promise<Count[]> {
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15_000, statement_timeout: 60_000 });
  c.on("error", () => undefined);
  await c.connect();
  try {
    const out: Count[] = [];
    for (const t of COUNT_TABLES) {
      try { out.push({ table: t, n: Number((await c.query(`SELECT count(*)::text AS n FROM ${t}`)).rows[0].n) }); } catch { /* a table this version does not have */ }
    }
    return out;
  } finally { await c.end().catch(() => undefined); }
}

async function sha256(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest("hex");
}

/** Restores the dump into a temporary database on the same server, compares row counts with the live database, then drops it. */
async function restoreTest(url: string, file: string, live: Count[]): Promise<{ ok: boolean; text: string }> {
  const name = `antimora_restore_check_${Date.now()}`;
  const admin = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15_000 });
  admin.on("error", () => undefined);
  try { await admin.connect(); await admin.query(`CREATE DATABASE ${name}`); }
  catch (e) { await admin.end().catch(() => undefined); return { ok: true, text: `restore test skipped (the database user cannot create a temporary database: ${scrub(e instanceof Error ? e.message : "error")})` }; }
  try {
    try { await run("pg_restore", ["--no-password", "--no-owner", "--dbname", name, file], { env: envFor(url, name), timeout: 15 * 60_000, maxBuffer: 8_000_000 }); }
    catch (e) {
      // pg_restore exits non-zero for harmless warnings (extensions, comments); the row counts below decide.
      if (missing(e)) return { ok: false, text: "pg_restore is not installed" };
    }
    const restored = await counts(withDb(url, name));
    const cmp = compareCounts(live, restored);
    return cmp.ok ? { ok: true, text: `restore test passed (${restored.length} tables compared)` } : { ok: false, text: `restore test FAILED: ${cmp.problems.slice(0, 3).join("; ")}` };
  } catch (e) {
    return { ok: false, text: `restore test failed: ${scrub(e instanceof Error ? e.message : "error")}` };
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => undefined);
    await admin.end().catch(() => undefined);
  }
}

async function upload(s: BackupSettings["s3"] & object, file: string, bytes: number): Promise<void> {
  const client = new S3Client({ region: s.region, endpoint: s.endpoint ?? undefined, forcePathStyle: !!s.endpoint, credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey } });
  try {
    for (const suffix of ["", ".sha256"]) {
      const f = file + suffix, size = suffix ? (await stat(f)).size : bytes;
      await client.send(new PutObjectCommand({ Bucket: s.bucket, Key: `${s.prefix}/${path.basename(f)}`, Body: createReadStream(f), ContentLength: size, ServerSideEncryption: s.endpoint ? undefined : "AES256" }));
    }
  } finally { client.destroy(); }
}

/** Makes one backup: pg_dump to a file, checks it, optionally restores it into a scratch database and uploads it, then removes old ones. */
export async function runBackup(url: string, s: BackupSettings, now = new Date()): Promise<BackupResult> {
  const fail = (detail: string): BackupResult => ({ ok: false, file: null, bytes: 0, tables: 0, sha256: null, uploaded: false, restore: "skipped", detail });
  await mkdir(s.dir, { recursive: true, mode: 0o700 });
  await chmod(s.dir, 0o700).catch(() => undefined);
  await writeFile(path.join(s.dir, ".gitignore"), "*\n", { flag: "a" }).catch(() => undefined);
  const file = path.join(path.resolve(s.dir), backupFileName(now));
  const part = `${file}.part`;
  let live: Count[] = [];
  try {
    const owner = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15_000 }); owner.on("error", () => undefined);
    await owner.connect();
    try { await owner.query("select public.antimora_ensure_backup_policies()"); } catch { /* an older database: the dump below tells */ } finally { await owner.end().catch(() => undefined); }
    live = await counts(url);
    await run("pg_dump", ["--format=custom", "--compress=6", "--enable-row-security", "--no-password", "--file", part], { env: envFor(url), timeout: 30 * 60_000, maxBuffer: 8_000_000 });
  } catch (e) {
    await rm(part, { force: true });
    if (missing(e)) return fail("pg_dump is not installed on this server (install the PostgreSQL client tools)");
    return fail(`the backup failed (${scrub((e as { stderr?: string }).stderr || (e instanceof Error ? e.message : "error"))})`);
  }
  await rename(part, file); await chmod(file, 0o600);
  let tables = 0;
  try { tables = (await run("pg_restore", ["--list", file], { maxBuffer: 32_000_000 })).stdout.split("\n").filter((l) => l.includes(" TABLE DATA ")).length; } catch { /* checked below */ }
  if (tables < 1) { await rm(file, { force: true }); return fail("the backup file looked empty, so it was removed"); }
  const sum = await sha256(file);
  await writeFile(`${file}.sha256`, `${sum}  ${path.basename(file)}\n`, { mode: 0o600 });
  await writeFile(`${file}.counts`, live.map((c) => `${c.table} ${c.n}`).join("\n") + "\n", { mode: 0o600 });
  const bytes = (await stat(file)).size;

  const notes: string[] = [`${tables} tables, ${(bytes / 1_048_576).toFixed(1)} MB`];
  let ok = true, restore: BackupResult["restore"] = "skipped", uploaded = false;
  if (s.restoreTest) {
    const r = await restoreTest(url, file, live);
    notes.push(r.text); restore = r.text.includes("skipped") ? "skipped" : r.ok ? "passed" : "failed";
    if (!r.ok) ok = false;
  }
  if (s.s3) {
    try { await upload(s.s3, file, bytes); uploaded = true; notes.push("copied to the storage bucket"); }
    catch (e) { ok = false; notes.push(`the copy to the storage bucket failed (${scrub(e instanceof Error ? e.message : "error")})`); }
  } else notes.push("kept on this server only (no storage bucket set)");
  for (const old of toPrune(await readdir(s.dir), s.keep)) for (const ext of ["", ".sha256", ".counts"]) await rm(path.join(s.dir, old + ext), { force: true });
  return { ok, file, bytes, tables, sha256: sum, uploaded, restore, detail: notes.join(". ") };
}
