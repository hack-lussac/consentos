import { createHash } from "node:crypto";
import { AppError, BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";
import type { EmailSender } from "../notifications/index.js";
// Imported directly (not through each module's index) so this works whichever optional updates are installed.
// eslint-disable-next-line consentos/module-boundaries
import { decryptSecret, encryptSecret } from "../dataconnect/crypto.js";
// eslint-disable-next-line consentos/module-boundaries
import { fetchWatchedPage, type WatchedPage } from "../breaches/watch.fetch.js";
// eslint-disable-next-line consentos/module-boundaries
import type { RecordsService } from "../records/records.service.js";
import {
  CATEGORY_LABEL, GAP_WORDS, SENSITIVITY_RANK, TYPES, classifyAll, typeOf, type FoundColumn, type Sensitivity,
} from "./classifier.js";
import { normalizeEndpoint, scanStorage, testStorage, type StorageConfig, type StorageSecret } from "./storage-scanner.js";
import { countPersonMysql, countPersonPhoneMysql, scanMysql, testMysql } from "./mysql-scanner.js";
import { countPerson, countPersonPhone, scanPostgres, testPostgres, type PgConfig, type PgScanResult, type PgSecret } from "./pg-scanner.js";
import { MAX_CONTENT, PLATFORM_FIELDS, parseSchemaText, readForms, scanFile, scanPlatform, type ScanColumns } from "./scanners.js";

export interface Actor { userId: string | null; requestId?: string | null; ip?: string | null }
const SYSTEM: Actor = { userId: null };
export const SOURCE_TYPES = ["POSTGRES", "MYSQL", "STORAGE", "FILE", "SCHEMA", "WEBSITE", "CONNECTION"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
export const SCHEDULES = ["MANUAL", "DAILY", "WEEKLY", "MONTHLY"] as const;
type Schedule = (typeof SCHEDULES)[number];
const SCHEDULE_DAYS: Record<Schedule, number> = { MANUAL: 0, DAILY: 1, WEEKLY: 7, MONTHLY: 30 };
const DAY = 86_400_000;
const MAX_SOURCES = 25;
const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
const STALE_MINUTES = 10;
const MAX_FINDINGS = 5000;

export interface SourceInput {
  type: SourceType; name?: string; owner?: string | null; schedule?: Schedule;
  connectionString?: string; host?: string; port?: number; database?: string; user?: string; password?: string; ssl?: PgConfig["ssl"]; schemas?: string[]; sample?: number;
  endpoint?: string; region?: string; bucket?: string; prefix?: string; accessKeyId?: string; secretKey?: string; maxObjects?: number;
  fileName?: string; content?: string; urls?: string[]; follow?: boolean; connectionId?: string;
}
type SourceRow = {
  id: string; type: SourceType; name: string; config: Record<string, unknown>; secret_encrypted: string | null; owner_user_id: string | null; owner_name: string | null;
  schedule: Schedule; next_scan_at: Date | null; status: string; last_scan_at: Date | null; last_error: string | null; stats: Record<string, unknown>;
  created_at: Date; open_findings: number; serious_findings: number; new_findings: number;
};
type FindingRow = {
  id: string; source_id: string; source_name: string; location: string; column_name: string; data_type: string | null; kind: string; category: string; sensitivity: Sensitivity;
  confidence: number; basis: string; match_ratio: string | null; sampled: number; row_estimate: string | null; samples: string[]; notes: string[]; status: string;
  review_note: string | null; reviewer_name: string | null; reviewed_at: Date | null; first_seen_at: Date; last_seen_at: Date;
  fix_status: "NONE" | "OPEN" | "DONE"; fix_owner: string | null; fix_owner_name: string | null; fix_due_at: Date | null; fix_action: string | null; fix_done_at: Date | null;
};
export interface DiscoveryOptions {
  records?: Pick<RecordsService, "saveActivity"> | null;
  fetchPage?: (url: string) => Promise<WatchedPage>;
  scanPostgres?: typeof scanPostgres;
  testPostgres?: typeof testPostgres;
  scanMysql?: typeof scanMysql;
  testMysql?: typeof testMysql;
  scanStorage?: typeof scanStorage;
  testStorage?: typeof testStorage;
  countPerson?: typeof countPerson;
  warn?: (msg: string, err?: unknown) => void;
  /** Sends the alert and reminder emails. Without it nothing is emailed. */
  email?: EmailSender;
  publicWebUrl?: string;
}

const clean = (s: string | undefined | null) => (s ?? "").trim();
const messageOf = (e: unknown) => (e instanceof AppError ? e.publicMessage : "The scan could not be finished. Try again.");
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const cell = (x: unknown) => { let s = x === null || x === undefined ? "" : Array.isArray(x) ? x.join("; ") : String(x); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
const level = (s: Sensitivity) => s.charAt(0) + s.slice(1).toLowerCase();

/** Reads a connection string like postgres://user:password@host:5432/database?sslmode=require. */
export function parseConnectionString(raw: string, kind: "POSTGRES" | "MYSQL" = "POSTGRES"): Partial<SourceInput> {
  let u: URL;
  const example = kind === "MYSQL" ? "mysql://user:password@host:3306/database" : "postgres://user:password@host:5432/database";
  try { u = new URL(raw.trim()); } catch { throw new BadRequestError(`That connection string could not be read. It looks like ${example}`); }
  if (kind === "MYSQL" ? u.protocol !== "mysql:" && u.protocol !== "mariadb:" : !/^postgres(ql)?:$/.test(u.protocol)) {
    throw new BadRequestError(kind === "MYSQL" ? "Only MySQL or MariaDB connection strings (starting with mysql://) are supported here." : "Only PostgreSQL connection strings (starting with postgres://) are supported.");
  }
  const mode = (kind === "MYSQL" ? u.searchParams.get("ssl-mode") ?? u.searchParams.get("sslmode") ?? "" : u.searchParams.get("sslmode") ?? "").toLowerCase();
  return {
    host: decodeURIComponent(u.hostname), port: u.port ? Number(u.port) : kind === "MYSQL" ? 3306 : 5432, database: decodeURIComponent(u.pathname.replace(/^\//, "")),
    user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
    ssl: mode === "disable" || mode === "disabled" ? "off" : ["verify-full", "verify-ca", "verify_identity", "verify_ca"].includes(mode) ? "verify" : "require",
  };
}

/** Checks a source's details and splits them into settings (shown), credentials (encrypted, never shown) and content. */
export function normalizeSource(i: SourceInput, existing?: { config: Record<string, unknown> }): { config: Record<string, unknown>; secret: (PgSecret & { accessKeyId?: string }) | null; defaultName: string } {
  const prev = existing?.config ?? {};
  if (i.type === "STORAGE") {
    const endpoint = i.endpoint !== undefined ? normalizeEndpoint(i.endpoint) : (prev.endpoint as string | undefined) ?? "";
    const region = clean(i.region ?? (prev.region as string | undefined) ?? "") || (endpoint ? "auto" : "us-east-1");
    const bucket = clean(i.bucket ?? (prev.bucket as string | undefined) ?? "");
    const prefix = clean(i.prefix ?? (prev.prefix as string | undefined) ?? "").replace(/^\/+/, "");
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/i.test(bucket)) throw new BadRequestError("Enter the bucket name, like my-company-exports.");
    if (!/^[a-z0-9-]{2,40}$/i.test(region)) throw new BadRequestError("Enter the region, like ap-south-1 (use auto for Cloudflare R2).");
    if (prefix.length > 300) throw new BadRequestError("The folder is too long.");
    const keyId = clean(i.accessKeyId), secretKey = clean(i.secretKey);
    if (!!keyId !== !!secretKey) throw new BadRequestError("Enter both the access key ID and the secret key, or neither to keep the saved ones.");
    if (!existing && !keyId) throw new BadRequestError("Enter the access key ID and the secret key.");
    if (keyId && !/^[A-Za-z0-9/+=_.-]{3,128}$/.test(keyId)) throw new BadRequestError("The access key ID looks wrong.");
    const sample = Math.min(Math.max(Math.round(Number(i.sample ?? prev.sample ?? 100)), 0), 500);
    const maxObjects = Math.min(Math.max(Math.round(Number(i.maxObjects ?? prev.maxObjects ?? 500)), 50), 2000);
    return { config: { endpoint, region, bucket, prefix, sample, maxObjects }, secret: keyId ? { password: secretKey.slice(0, 500), accessKeyId: keyId } : null, defaultName: `${bucket}${prefix ? `/${prefix}` : ""}`.slice(0, 80) };
  }
  if (i.type === "POSTGRES" || i.type === "MYSQL") {
    const mysql = i.type === "MYSQL";
    const cs = i.connectionString ? parseConnectionString(i.connectionString, i.type) : {};
    const host = clean(i.host ?? cs.host ?? (prev.host as string)).toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "");
    const port = Number(i.port ?? cs.port ?? prev.port ?? (mysql ? 3306 : 5432));
    const database = clean(i.database ?? cs.database ?? (prev.database as string));
    const user = clean(i.user ?? cs.user ?? (prev.user as string));
    const password = i.password ?? cs.password;
    if (!/^(?=.{1,253}$)[a-z0-9]([a-z0-9.-]*[a-z0-9])?$|^[0-9a-f:]+$/i.test(host)) throw new BadRequestError("Enter the database's host name, like db.example.com.");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestError("The port must be a number between 1 and 65535.");
    if (!database || database.length > 128) throw new BadRequestError("Enter the database name.");
    if (!user || user.length > 128) throw new BadRequestError("Enter the database user.");
    if (!existing && !password) throw new BadRequestError("Enter the database password.");
    const sample = Math.min(Math.max(Math.round(Number(i.sample ?? prev.sample ?? 100)), 0), 500);
    const schemas = mysql ? [] : (i.schemas ?? (prev.schemas as string[] | undefined) ?? []).map((s) => clean(s)).filter((s) => /^[A-Za-z0-9_$-]{1,63}$/.test(s)).slice(0, 20);
    const ssl = i.ssl ?? cs.ssl ?? (prev.ssl as PgConfig["ssl"] | undefined) ?? "require";
    return { config: { host, port, database, user, ssl, schemas, sample }, secret: password ? { password: password.slice(0, 500) } : null, defaultName: `${database} on ${host}`.slice(0, 80) };
  }
  if (i.type === "FILE") {
    const fileName = clean(i.fileName ?? (prev.fileName as string)).slice(0, 160) || "uploaded file";
    return { config: { fileName, sample: Math.min(Math.max(Math.round(Number(i.sample ?? prev.sample ?? 300)), 0), 1000) }, secret: null, defaultName: fileName.slice(0, 80) };
  }
  if (i.type === "SCHEMA") {
    const text = i.content ?? (prev.text as string | undefined) ?? "";
    if (!text.trim()) throw new BadRequestError("Paste the table and column list.");
    if (text.length > MAX_CONTENT) throw new BadRequestError("That list is too long. Paste up to 60,000 characters, or split it.");
    return { config: { text }, secret: null, defaultName: "Pasted column list" };
  }
  if (i.type === "WEBSITE") {
    const raw = i.urls ?? (prev.urls as string[] | undefined) ?? [];
    const urls: string[] = [];
    for (const r of raw.map(clean).filter(Boolean)) {
      let u: URL;
      try { u = new URL(/^https?:\/\//i.test(r) ? r : `https://${r}`); } catch { throw new BadRequestError(`"${r.slice(0, 80)}" is not a web address.`); }
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) throw new BadRequestError(`"${r.slice(0, 80)}" is not a public web address.`);
      urls.push(`${u.protocol}//${u.host}${u.pathname === "/" ? "/" : u.pathname.replace(/\/$/, "")}${u.search}`);
    }
    if (!urls.length) throw new BadRequestError("Enter at least one page address.");
    if (urls.length > 10) throw new BadRequestError("Add at most 10 pages. Tick \"also check linked pages\" to find sign-up and contact pages.");
    return { config: { urls: [...new Set(urls)], follow: i.follow ?? (prev.follow as boolean | undefined) ?? true }, secret: null, defaultName: new URL(urls[0]!).hostname.replace(/^www\./, "") };
  }
  return { config: { connectionId: clean(i.connectionId ?? (prev.connectionId as string)) }, secret: null, defaultName: "Connected system" };
}

export class DiscoveryService {
  private readonly o: DiscoveryOptions;
  constructor(private readonly db: Db, private readonly audit: AuditService, options: DiscoveryOptions = {}) { this.o = options; }

  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  private log(tx: TenantTx, orgId: string, a: Actor, action: string, type: string, id: string, metadata: Record<string, unknown> = {}) {
    return this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: a.userId ? "user" : "system", requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action, resourceType: type, resourceId: id, metadata });
  }
  private async wordMap(tx: TenantTx, orgId: string): Promise<Map<string, string>> {
    const rows = await tx.$queryRaw<{ word: string; kind: string }[]>`SELECT word, kind FROM discovery_keywords WHERE organization_id = ${orgId}::uuid`;
    return new Map(rows.map((r) => [r.word, r.kind]));
  }

  // ------------------------------------------------------------------------------------------------ sources
  private sourceSql(tx: TenantTx, orgId: string, id: string | null) {
    return tx.$queryRaw<SourceRow[]>`
      SELECT s.id, s.type, s.name, s.config, s.secret_encrypted, s.owner_user_id, u.display_name AS owner_name, s.schedule, s.next_scan_at, s.status, s.last_scan_at, s.last_error, s.stats, s.created_at,
        (SELECT count(*)::int FROM discovery_findings f WHERE f.source_id = s.id AND f.status IN ('NEW', 'CONFIRMED')) AS open_findings,
        (SELECT count(*)::int FROM discovery_findings f WHERE f.source_id = s.id AND f.status IN ('NEW', 'CONFIRMED') AND f.sensitivity IN ('HIGH', 'CRITICAL')) AS serious_findings,
        (SELECT count(*)::int FROM discovery_findings f WHERE f.source_id = s.id AND f.status = 'NEW') AS new_findings
      FROM discovery_sources s LEFT JOIN users u ON u.id = s.owner_user_id
      WHERE s.organization_id = ${orgId}::uuid AND (${id}::uuid IS NULL OR s.id = ${id}::uuid) ORDER BY s.created_at`;
  }
  private view(r: SourceRow) {
    const c = r.config;
    const where = r.type === "POSTGRES" || r.type === "MYSQL" ? `${c.database as string} on ${c.host as string}` : r.type === "STORAGE" ? `${c.bucket as string}${c.prefix ? `/${c.prefix as string}` : ""}` : r.type === "FILE" ? (c.fileName as string) : r.type === "WEBSITE" ? (c.urls as string[]).join(", ")
      : r.type === "CONNECTION" ? PLATFORM_FIELDS[c.provider as string]?.label ?? "Connected system" : "Pasted list";
    const { text: _t, ...config } = c;
    return {
      id: r.id, type: r.type, name: r.name, where, config, owner: r.owner_user_id, ownerName: r.owner_name, schedule: r.schedule, nextScanAt: r.next_scan_at, status: r.status,
      lastScanAt: r.last_scan_at, lastError: r.last_error, stats: r.stats, createdAt: r.created_at, openFindings: r.open_findings, seriousFindings: r.serious_findings, newFindings: r.new_findings,
    };
  }
  private async source(tx: TenantTx, orgId: string, id: string): Promise<SourceRow> {
    const [r] = await this.sourceSql(tx, orgId, id);
    if (!r) throw new NotFoundError("Source not found.");
    return r;
  }
  private async member(tx: TenantTx, orgId: string, userId: string | null | undefined) {
    if (!userId) return;
    const [m] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM memberships WHERE organization_id = ${orgId}::uuid AND user_id = ${userId}::uuid AND status::text = 'active'`;
    if (!m?.n) throw new BadRequestError("The owner must be an active member of this organization.");
  }

  async listSources(ctx: OrgContext, a: Actor) {
    return (await this.tx(ctx.orgId, a, (tx) => this.sourceSql(tx, ctx.orgId, null))).map((r) => this.view(r));
  }

  async createSource(ctx: OrgContext, a: Actor, input: SourceInput) {
    const orgId = ctx.orgId;
    let provider: string | undefined;
    let n = normalizeSource(input);
    if (input.type === "CONNECTION") {
      provider = await this.tx(orgId, a, async (tx) => {
        const [c] = await tx.$queryRaw<{ provider: string; name: string }[]>`SELECT provider, name FROM data_connections WHERE organization_id = ${orgId}::uuid AND id = ${n.config.connectionId as string}::uuid`.catch(() => []);
        if (!c || !PLATFORM_FIELDS[c.provider]) throw new BadRequestError("Choose one of your connected systems.");
        n = { config: { connectionId: n.config.connectionId, provider: c.provider }, secret: null, defaultName: `${PLATFORM_FIELDS[c.provider]!.label}: ${c.name}`.slice(0, 80) };
        return c.provider;
      });
    }
    if (input.type === "FILE" && !clean(input.content)) throw new BadRequestError("Choose a file to scan.");
    const id = uuidv7();
    const name = clean(input.name) || n.defaultName;
    const schedule = input.type === "FILE" ? "MANUAL" : input.schedule ?? "WEEKLY";
    await this.tx(orgId, a, async (tx) => {
      const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM discovery_sources WHERE organization_id = ${orgId}::uuid`;
      if ((c?.n ?? 0) >= MAX_SOURCES) throw new ConflictError(`An organization can add at most ${MAX_SOURCES} sources.`);
      await this.member(tx, orgId, input.owner);
      const next = SCHEDULE_DAYS[schedule] ? new Date(Date.now() + SCHEDULE_DAYS[schedule] * DAY) : null;
      await tx.$executeRaw`
        INSERT INTO discovery_sources (id, organization_id, type, name, config, secret_encrypted, owner_user_id, schedule, next_scan_at, created_by)
        VALUES (${id}::uuid, ${orgId}::uuid, ${input.type}, ${name}, ${JSON.stringify(n.config)}::jsonb, ${n.secret ? encryptSecret(JSON.stringify(n.secret)) : null},
                ${input.owner ?? null}::uuid, ${schedule}, ${next}, ${a.userId}::uuid)`;
      await this.log(tx, orgId, a, "discovery.source_created", "discovery_source", id, { type: input.type, name, ...(provider ? { provider } : {}) });
    });
    if (input.type === "STORAGE") {
      try { await (this.o.testStorage ?? testStorage)(n.config as unknown as StorageConfig, n.secret as StorageSecret); }
      catch (e) { await this.tx(orgId, a, (tx) => tx.$executeRaw`DELETE FROM discovery_sources WHERE id = ${id}::uuid AND organization_id = ${orgId}::uuid`); throw e; }
    }
    if (input.type === "POSTGRES" || input.type === "MYSQL") {
      // Fail early on a wrong password: nothing is kept that cannot connect.
      try { await (input.type === "MYSQL" ? this.o.testMysql ?? testMysql : this.o.testPostgres ?? testPostgres)(n.config as unknown as PgConfig, n.secret!); }
      catch (e) { await this.tx(orgId, a, (tx) => tx.$executeRaw`DELETE FROM discovery_sources WHERE id = ${id}::uuid AND organization_id = ${orgId}::uuid`); throw e; }
    }
    const scan = await this.startScan(ctx, a, id, input.type === "FILE" || input.type === "SCHEMA" ? { content: input.content } : {});
    return { source: (await this.listSources(ctx, a)).find((s) => s.id === id)!, scan };
  }

  async updateSource(ctx: OrgContext, a: Actor, id: string, patch: SourceInput & { type?: SourceType }) {
    const orgId = ctx.orgId;
    await this.tx(orgId, a, async (tx) => {
      const row = await this.source(tx, orgId, id);
      const n = normalizeSource({ ...patch, type: row.type }, { config: row.config });
      const secret = n.secret ? encryptSecret(JSON.stringify(n.secret)) : row.secret_encrypted;
      const schedule = row.type === "FILE" ? "MANUAL" : patch.schedule ?? row.schedule;
      await this.member(tx, orgId, patch.owner);
      const next = schedule === "MANUAL" ? null : schedule === row.schedule && row.next_scan_at ? row.next_scan_at : new Date(Date.now() + SCHEDULE_DAYS[schedule] * DAY);
      const owner = patch.owner === undefined ? row.owner_user_id : patch.owner;
      await tx.$executeRaw`
        UPDATE discovery_sources SET name = ${clean(patch.name) || row.name}, config = ${JSON.stringify(n.config)}::jsonb, secret_encrypted = ${secret}, owner_user_id = ${owner}::uuid,
               schedule = ${schedule}, next_scan_at = ${next}, updated_at = now()
        WHERE id = ${id}::uuid AND organization_id = ${orgId}::uuid`;
      await this.log(tx, orgId, a, "discovery.source_updated", "discovery_source", id, { schedule, ...(n.secret ? { credentialsChanged: true } : {}) });
    });
    return (await this.listSources(ctx, a)).find((s) => s.id === id)!;
  }

  async deleteSource(ctx: OrgContext, a: Actor, id: string) {
    await this.tx(ctx.orgId, a, async (tx) => {
      const [r] = await tx.$queryRaw<{ name: string; type: string }[]>`DELETE FROM discovery_sources WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid RETURNING name, type`;
      if (!r) throw new NotFoundError("Source not found.");
      await this.log(tx, ctx.orgId, a, "discovery.source_deleted", "discovery_source", id, { name: r.name, type: r.type });
    });
  }

  async testSource(ctx: OrgContext, a: Actor, id: string) {
    const row = await this.tx(ctx.orgId, a, (tx) => this.source(tx, ctx.orgId, id));
    if (row.type === "STORAGE") {
      try { return { ok: true, message: await (this.o.testStorage ?? testStorage)(row.config as unknown as StorageConfig, JSON.parse(decryptSecret(row.secret_encrypted!)) as StorageSecret) }; }
      catch (e) { return { ok: false, message: messageOf(e) }; }
    }
    if (row.type !== "POSTGRES" && row.type !== "MYSQL") return { ok: true, message: "Nothing to connect to for this kind of source." };
    try {
      const message = await (row.type === "MYSQL" ? this.o.testMysql ?? testMysql : this.o.testPostgres ?? testPostgres)(row.config as unknown as PgConfig, JSON.parse(decryptSecret(row.secret_encrypted!)) as PgSecret);
      return { ok: true, message };
    } catch (e) { return { ok: false, message: messageOf(e) }; }
  }

  // ------------------------------------------------------------------------------------------------ scans
  /**
   * Starts a scan. Files and pasted lists are done before this returns; databases and websites run in the background
   * (poll the scan list). Only one scan runs for a source at a time.
   */
  async startScan(ctx: OrgContext, a: Actor, sourceId: string, opts: { content?: string; fileName?: string; trigger?: "USER" | "SCHEDULE"; wait?: boolean } = {}) {
    const orgId = ctx.orgId;
    const trigger = opts.trigger ?? "USER";
    const scanId = uuidv7();
    const row = await this.tx(orgId, a, async (tx) => {
      const r = await this.source(tx, orgId, sourceId);
      await tx.$executeRaw`UPDATE discovery_scans SET status = 'FAILED', finished_at = now(), error = 'Stopped before it finished (the server restarted).'
        WHERE organization_id = ${orgId}::uuid AND source_id = ${sourceId}::uuid AND status = 'RUNNING' AND started_at < now() - make_interval(mins => ${STALE_MINUTES})`;
      const [busy] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM discovery_scans WHERE organization_id = ${orgId}::uuid AND source_id = ${sourceId}::uuid AND status = 'RUNNING'`;
      if (busy?.n) throw new ConflictError("A scan of this source is already running.");
      if (r.type === "FILE" && !clean(opts.content)) throw new BadRequestError("Choose the file to scan again. Files are not kept.");
      if (opts.content && opts.content.length > MAX_CONTENT) throw new BadRequestError("That file is too large. Only the first 60,000 characters are needed: the first few hundred rows are enough.");
      await tx.$executeRaw`INSERT INTO discovery_scans (id, organization_id, source_id, trigger, actor_user_id) VALUES (${scanId}::uuid, ${orgId}::uuid, ${sourceId}::uuid, ${trigger}, ${a.userId}::uuid)`;
      await tx.$executeRaw`UPDATE discovery_sources SET status = 'SCANNING', updated_at = now() WHERE id = ${sourceId}::uuid AND organization_id = ${orgId}::uuid`;
      if (trigger === "USER") await this.log(tx, orgId, a, "discovery.scan_started", "discovery_source", sourceId, { scanId });
      return r;
    });
    const run = this.execute(orgId, a, row, scanId, opts.content, opts.fileName);
    if (opts.wait || row.type === "FILE" || row.type === "SCHEMA" || row.type === "CONNECTION") await run; else void run;
    return { id: scanId, status: opts.wait || row.type === "FILE" || row.type === "SCHEMA" || row.type === "CONNECTION" ? await this.scanStatus(orgId, scanId) : "RUNNING" };
  }

  private async scanStatus(orgId: string, scanId: string): Promise<string> {
    const [s] = await this.tx(orgId, SYSTEM, (tx) => tx.$queryRaw<{ status: string }[]>`SELECT status FROM discovery_scans WHERE id = ${scanId}::uuid AND organization_id = ${orgId}::uuid`);
    return s?.status ?? "FAILED";
  }

  private async gather(orgId: string, row: SourceRow, words: Map<string, string>, content?: string, fileName?: string): Promise<{ found: FoundColumn[]; stats: Record<string, unknown>; complete: boolean }> {
    const now = new Date();
    const fromColumns = (s: ScanColumns) => ({ found: classifyAll(s.columns, words, now), stats: { ...s.stats, problems: [] as string[] }, complete: true });
    if (row.type === "STORAGE") {
      const r: PgScanResult = await (this.o.scanStorage ?? scanStorage)(row.config as unknown as StorageConfig, JSON.parse(decryptSecret(row.secret_encrypted!)) as StorageSecret, words, now);
      return { found: r.found, stats: r.stats, complete: true };
    }
    if (row.type === "POSTGRES" || row.type === "MYSQL") {
      const r: PgScanResult = await (row.type === "MYSQL" ? this.o.scanMysql ?? scanMysql : this.o.scanPostgres ?? scanPostgres)(row.config as unknown as PgConfig, JSON.parse(decryptSecret(row.secret_encrypted!)) as PgSecret, words, now);
      return { found: r.found, stats: r.stats, complete: true };
    }
    if (row.type === "FILE") {
      try { return fromColumns(scanFile(fileName ?? (row.config.fileName as string), content!, Number(row.config.sample ?? 300))); }
      catch (e) { throw new BadRequestError(e instanceof Error ? e.message : "That file could not be read."); }
    }
    if (row.type === "SCHEMA") {
      const s = parseSchemaText((row.config.text as string) ?? content ?? "");
      if (!s.columns.length) throw new BadRequestError("No columns were found in that text. Paste CREATE TABLE statements, or lines like users.email.");
      return fromColumns(s);
    }
    if (row.type === "CONNECTION") {
      const provider = row.config.provider as string;
      return fromColumns(scanPlatform(provider));
    }
    // WEBSITE
    const fetchPage = this.o.fetchPage ?? fetchWatchedPage;
    const urls = [...(row.config.urls as string[])];
    const seen = new Set<string>();
    const found: FoundColumn[] = [];
    const problems: string[] = [];
    let pages = 0, forms = 0, fields = 0;
    const queue = [...urls];
    const follow = row.config.follow !== false;
    while (queue.length && seen.size < (follow ? 18 : urls.length)) {
      const url = queue.shift()!;
      if (seen.has(url)) continue;
      seen.add(url);
      let page: WatchedPage;
      try { page = await fetchPage(url); } catch (e) { problems.push(`${url}: ${e instanceof AppError ? e.publicMessage : "the page could not be read"}`); continue; }
      if (page.status >= 400) { problems.push(`${url}: the page answered HTTP ${page.status}`); continue; }
      pages++;
      const facts = readForms(page.html, page.url || url);
      if (follow && urls.includes(url)) for (const l of facts.links) if (!seen.has(l) && queue.length + seen.size < 18) queue.push(l);
      for (const f of facts.forms) {
        forms++; fields += f.fields.length;
        const hits = classifyAll(f.fields.map((x) => ({ ...x.input, table: f.location })), words, now);
        for (const h of hits) {
          const display = f.fields.find((x) => x.input.column === h.column)?.display ?? h.column;
          const personal = h.code !== "PASSWORD" && h.code !== "OTP";
          const extra = personal && !f.hasConsent
            ? [facts.hasPrivacyLink ? "No consent checkbox next to this form. DPDP needs consent or another lawful ground, and a notice before you collect." : "No consent checkbox or privacy notice link was found near this form. DPDP needs a notice before you collect."]
            : [];
          found.push({ ...h, column: display, notes: [...h.notes, ...extra] });
        }
      }
    }
    if (!pages) throw new BadRequestError(problems[0] ? `No page could be read. ${problems[0]}` : "No page could be read.");
    return { found, stats: { tables: forms, columns: fields, pages, rows: 0, problems: problems.slice(0, 10) }, complete: problems.length === 0 };
  }

  private async execute(orgId: string, a: Actor, row: SourceRow, scanId: string, content?: string, fileName?: string): Promise<void> {
    try {
      const words = await this.tx(orgId, SYSTEM, (tx) => this.wordMap(tx, orgId));
      const { found, stats, complete } = await this.gather(orgId, row, words, content, fileName);
      if (found.length > MAX_FINDINGS) found.length = MAX_FINDINGS;
      let added = 0, resolved = 0;
      await this.tx(orgId, SYSTEM, async (tx) => {
        for (let i = 0; i < found.length; i += 400) {
          const chunk = found.slice(i, i + 400).map((f) => ({
            id: uuidv7(), location: f.location.slice(0, 300), column_name: f.column.slice(0, 200), data_type: f.dataType, kind: f.code, category: f.category, sensitivity: f.sensitivity,
            confidence: f.confidence, basis: f.basis, match_ratio: f.ratio, sampled: f.sampled, row_estimate: f.rowEstimate, samples: f.samples, notes: f.notes,
          }));
          const r = await tx.$queryRaw<{ inserted: boolean }[]>`
            INSERT INTO discovery_findings (id, organization_id, source_id, location, column_name, data_type, kind, category, sensitivity, confidence, basis, match_ratio, sampled, row_estimate, samples, notes, last_scan_id)
            SELECT x.id, ${orgId}::uuid, ${row.id}::uuid, x.location, x.column_name, x.data_type, x.kind, x.category, x.sensitivity, x.confidence, x.basis, x.match_ratio, x.sampled, x.row_estimate, x.samples, x.notes, ${scanId}::uuid
            FROM jsonb_to_recordset(${JSON.stringify(chunk)}::jsonb) AS x(id uuid, location text, column_name text, data_type text, kind text, category text, sensitivity text, confidence int, basis text,
                                                                           match_ratio numeric, sampled int, row_estimate bigint, samples jsonb, notes jsonb)
            ON CONFLICT (source_id, location, column_name) DO UPDATE SET
              data_type = EXCLUDED.data_type, category = EXCLUDED.category, sensitivity = EXCLUDED.sensitivity, confidence = EXCLUDED.confidence, basis = EXCLUDED.basis,
              match_ratio = EXCLUDED.match_ratio, sampled = EXCLUDED.sampled, row_estimate = COALESCE(EXCLUDED.row_estimate, discovery_findings.row_estimate), samples = EXCLUDED.samples,
              notes = EXCLUDED.notes,
              status = CASE WHEN discovery_findings.status = 'RESOLVED' OR discovery_findings.kind <> EXCLUDED.kind THEN 'NEW' ELSE discovery_findings.status END,
              kind = EXCLUDED.kind, last_seen_at = now(), last_scan_id = EXCLUDED.last_scan_id
            RETURNING (xmax = 0) AS inserted`;
          added += r.filter((x) => x.inserted).length;
        }
        if (complete) {
          const gone = await tx.$queryRaw<{ id: string }[]>`
            UPDATE discovery_findings SET status = 'RESOLVED', last_seen_at = now()
            WHERE organization_id = ${orgId}::uuid AND source_id = ${row.id}::uuid AND last_scan_id IS DISTINCT FROM ${scanId}::uuid AND status <> 'RESOLVED' RETURNING id`;
          resolved = gone.length;
        }
        const out = { ...stats, found: found.length, new: added, resolved };
        await tx.$executeRaw`UPDATE discovery_scans SET status = 'DONE', finished_at = now(), stats = ${JSON.stringify(out)}::jsonb WHERE id = ${scanId}::uuid AND organization_id = ${orgId}::uuid`;
        await tx.$executeRaw`
          UPDATE discovery_sources SET status = 'OK', last_scan_at = now(), last_error = NULL, stats = ${JSON.stringify(out)}::jsonb, updated_at = now(),
                 next_scan_at = CASE WHEN schedule = 'MANUAL' THEN NULL WHEN schedule = 'DAILY' THEN now() + interval '1 day' WHEN schedule = 'WEEKLY' THEN now() + interval '7 days' ELSE now() + interval '30 days' END
          WHERE id = ${row.id}::uuid AND organization_id = ${orgId}::uuid`;
        await this.log(tx, orgId, a, "discovery.scan_finished", "discovery_source", row.id, { scanId, found: found.length, new: added, resolved });
      });
      await this.notifyNew(orgId, row.name, scanId).catch((e) => this.o.warn?.("discovery alert email failed", e));
    } catch (e) {
      if (!(e instanceof AppError)) this.o.warn?.("discovery scan failed", e);
      const message = messageOf(e);
      try {
        await this.tx(orgId, SYSTEM, async (tx) => {
          await tx.$executeRaw`UPDATE discovery_scans SET status = 'FAILED', finished_at = now(), error = ${message} WHERE id = ${scanId}::uuid AND organization_id = ${orgId}::uuid`;
          await tx.$executeRaw`UPDATE discovery_sources SET status = 'ERROR', last_error = ${message}, updated_at = now(),
            next_scan_at = CASE WHEN schedule = 'MANUAL' THEN NULL ELSE now() + interval '1 day' END WHERE id = ${row.id}::uuid AND organization_id = ${orgId}::uuid`;
        });
      } catch (inner) { this.o.warn?.("discovery scan could not record its failure", inner); }
    }
  }

  async scans(ctx: OrgContext, a: Actor, sourceId: string | null) {
    return this.tx(ctx.orgId, a, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT sc.id, sc.source_id AS "sourceId", s.name AS "sourceName", sc.status, sc.trigger, sc.started_at AS "startedAt", sc.finished_at AS "finishedAt", sc.stats, sc.error, u.display_name AS "actorName"
      FROM discovery_scans sc JOIN discovery_sources s ON s.id = sc.source_id LEFT JOIN users u ON u.id = sc.actor_user_id
      WHERE sc.organization_id = ${ctx.orgId}::uuid AND (${sourceId}::uuid IS NULL OR sc.source_id = ${sourceId}::uuid)
      ORDER BY sc.started_at DESC LIMIT 30`);
  }

  /** Called by the background worker: scans every source whose time has come. */
  async runDue(now = new Date()): Promise<{ sources: number; failed: number }> {
    const due = await this.db.$queryRaw<{ organization_id: string; id: string }[]>`SELECT organization_id, id FROM discovery_due_sources(${now})`;
    let failed = 0;
    for (const d of due) {
      const ctx = { orgId: d.organization_id } as OrgContext;
      try {
        // Move the next time forward first, so a second worker does not pick the same source up.
        const claimed = await this.tx(d.organization_id, SYSTEM, (tx) => tx.$executeRaw`
          UPDATE discovery_sources SET next_scan_at = now() + interval '1 hour' WHERE id = ${d.id}::uuid AND organization_id = ${d.organization_id}::uuid AND next_scan_at <= ${now}`);
        if (!claimed) continue;
        await this.startScan(ctx, SYSTEM, d.id, { trigger: "SCHEDULE", wait: true });
      } catch { failed++; }
    }
    return { sources: due.length, failed };
  }

  // ------------------------------------------------------------------------------------------------ findings
  async findings(ctx: OrgContext, a: Actor, f: { sourceId?: string; status?: string; sensitivity?: string; category?: string; kind?: string; q?: string; page?: number; fix?: string }) {
    const orgId = ctx.orgId;
    const limit = 50, offset = Math.max((f.page ?? 1) - 1, 0) * limit;
    const status = f.status ?? "open";
    const q = f.q ? `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
    return this.tx(orgId, a, async (tx) => {
      const where = tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM discovery_findings f
        WHERE f.organization_id = ${orgId}::uuid AND (${f.sourceId ?? null}::uuid IS NULL OR f.source_id = ${f.sourceId ?? null}::uuid)
          AND (${status} = 'all' OR (${status} = 'open' AND f.status IN ('NEW', 'CONFIRMED')) OR f.status = ${status})
          AND (${f.sensitivity ?? null}::text IS NULL OR f.sensitivity = ${f.sensitivity ?? null}) AND (${f.category ?? null}::text IS NULL OR f.category = ${f.category ?? null})
          AND (${f.kind ?? null}::text IS NULL OR f.kind = ${f.kind ?? null})
          AND (${f.fix ?? null}::text IS NULL OR (${f.fix ?? null} = 'open' AND f.fix_status = 'OPEN') OR (${f.fix ?? null} = 'overdue' AND f.fix_status = 'OPEN' AND f.fix_due_at < now()) OR f.fix_status = ${f.fix ?? null})
          AND (${q}::text IS NULL OR f.location ILIKE ${q} OR f.column_name ILIKE ${q})`;
      const rows = await tx.$queryRaw<FindingRow[]>`
        SELECT f.id, f.source_id, s.name AS source_name, f.location, f.column_name, f.data_type, f.kind, f.category, f.sensitivity, f.confidence, f.basis, f.match_ratio::text, f.sampled,
               f.row_estimate::text, f.samples, f.notes, f.status, f.review_note, u.display_name AS reviewer_name, f.reviewed_at, f.first_seen_at, f.last_seen_at,
               f.fix_status, f.fix_owner, fo.display_name AS fix_owner_name, f.fix_due_at, f.fix_action, f.fix_done_at
        FROM discovery_findings f JOIN discovery_sources s ON s.id = f.source_id LEFT JOIN users u ON u.id = f.reviewed_by LEFT JOIN users fo ON fo.id = f.fix_owner
        WHERE f.organization_id = ${orgId}::uuid AND (${f.sourceId ?? null}::uuid IS NULL OR f.source_id = ${f.sourceId ?? null}::uuid)
          AND (${status} = 'all' OR (${status} = 'open' AND f.status IN ('NEW', 'CONFIRMED')) OR f.status = ${status})
          AND (${f.sensitivity ?? null}::text IS NULL OR f.sensitivity = ${f.sensitivity ?? null}) AND (${f.category ?? null}::text IS NULL OR f.category = ${f.category ?? null})
          AND (${f.kind ?? null}::text IS NULL OR f.kind = ${f.kind ?? null})
          AND (${f.fix ?? null}::text IS NULL OR (${f.fix ?? null} = 'open' AND f.fix_status = 'OPEN') OR (${f.fix ?? null} = 'overdue' AND f.fix_status = 'OPEN' AND f.fix_due_at < now()) OR f.fix_status = ${f.fix ?? null})
          AND (${q}::text IS NULL OR f.location ILIKE ${q} OR f.column_name ILIKE ${q})
        ORDER BY CASE f.sensitivity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END DESC, f.confidence DESC, s.name, f.location, f.column_name
        LIMIT ${limit} OFFSET ${offset}`;
      const [{ n: total } = { n: 0 }] = await where;
      return {
        total, page: Math.floor(offset / limit) + 1, pageSize: limit,
        data: rows.map((r) => ({
          id: r.id, sourceId: r.source_id, sourceName: r.source_name, location: r.location, column: r.column_name, dataType: r.data_type, kind: r.kind, label: typeOf(r.kind)?.label ?? r.kind,
          category: r.category, categoryLabel: CATEGORY_LABEL[r.category as keyof typeof CATEGORY_LABEL] ?? r.category, sensitivity: r.sensitivity, confidence: r.confidence, basis: r.basis,
          matchRatio: r.match_ratio === null ? null : Number(r.match_ratio), sampled: r.sampled, rowEstimate: r.row_estimate === null ? null : Number(r.row_estimate), samples: r.samples, notes: r.notes,
          status: r.status, reviewNote: r.review_note, reviewerName: r.reviewer_name, reviewedAt: r.reviewed_at, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at,
          fixStatus: r.fix_status, fixOwner: r.fix_owner, fixOwnerName: r.fix_owner_name, fixDueAt: r.fix_due_at, fixAction: r.fix_action, fixDoneAt: r.fix_done_at,
        })),
      };
    });
  }

  async review(ctx: OrgContext, a: Actor, ids: string[], status: "NEW" | "CONFIRMED" | "DISMISSED", note: string | null) {
    if (status === "DISMISSED" && (!note || note.trim().length < 3)) throw new BadRequestError("Say why this is not personal data, for example \"product names, not people\".");
    return this.tx(ctx.orgId, a, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        UPDATE discovery_findings SET status = ${status}, review_note = ${status === "NEW" ? null : note?.trim().slice(0, 1000) ?? null}, reviewed_by = ${status === "NEW" ? null : a.userId}::uuid,
               reviewed_at = CASE WHEN ${status} = 'NEW' THEN NULL ELSE now() END
        WHERE organization_id = ${ctx.orgId}::uuid AND id = ANY(${ids}::uuid[]) AND status <> 'RESOLVED' RETURNING id`;
      if (!rows.length) throw new NotFoundError("Nothing to update.");
      await this.log(tx, ctx.orgId, a, `discovery.finding_${status.toLowerCase()}`, "discovery_finding", rows[0]!.id, { count: rows.length, ...(note ? { note: note.slice(0, 300) } : {}) });
      return { updated: rows.length };
    });
  }

  // ------------------------------------------------------------------------------------------------ overview and inventory
  async overview(ctx: OrgContext, a: Actor) {
    const orgId = ctx.orgId;
    return this.tx(orgId, a, async (tx) => {
      const [s] = await tx.$queryRaw<{ total: number; scanned: number; failing: number; last: Date | null }[]>`
        SELECT count(*)::int AS total, count(last_scan_at)::int AS scanned, count(*) FILTER (WHERE status = 'ERROR')::int AS failing, max(last_scan_at) AS last
        FROM discovery_sources WHERE organization_id = ${orgId}::uuid`;
      const open = await tx.$queryRaw<{ status: string; sensitivity: string; category: string; kind: string; n: number }[]>`
        SELECT status, sensitivity, category, kind, count(*)::int AS n FROM discovery_findings WHERE organization_id = ${orgId}::uuid AND status IN ('NEW', 'CONFIRMED') GROUP BY 1, 2, 3, 4`;
      const bySensitivity: Record<string, number> = {}, byCategory: Record<string, number> = {};
      let total = 0, fresh = 0;
      const kinds = new Map<string, number>();
      for (const r of open) {
        total += r.n; if (r.status === "NEW") fresh += r.n;
        bySensitivity[r.sensitivity] = (bySensitivity[r.sensitivity] ?? 0) + r.n;
        byCategory[r.category] = (byCategory[r.category] ?? 0) + r.n;
        kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + r.n);
      }
      const risks = await tx.$queryRaw<{ id: string; source_name: string; location: string; column_name: string; kind: string; sensitivity: Sensitivity; notes: string[]; status: string }[]>`
        SELECT f.id, s.name AS source_name, f.location, f.column_name, f.kind, f.sensitivity, f.notes, f.status FROM discovery_findings f JOIN discovery_sources s ON s.id = f.source_id
        WHERE f.organization_id = ${orgId}::uuid AND f.status IN ('NEW', 'CONFIRMED') AND f.sensitivity IN ('CRITICAL', 'HIGH') AND f.confidence >= 60
        ORDER BY CASE f.sensitivity WHEN 'CRITICAL' THEN 2 ELSE 1 END DESC, f.confidence DESC LIMIT 8`;
      const text = (await tx.$queryRaw<{ t: string }[]>`
        SELECT lower(concat_ws(' ', personal_data::text, systems::text, name)) AS t FROM processing_activities WHERE organization_id = ${orgId}::uuid AND status <> 'ARCHIVED'`.catch(() => [])).map((r) => r.t).join(" ");
      const gaps = [...kinds.entries()].filter(([k]) => !(GAP_WORDS[k] ?? [typeOf(k)?.label.toLowerCase() ?? k]).some((w) => text.includes(w.toLowerCase())))
        .map(([k, n]) => ({ kind: k, label: typeOf(k)?.label ?? k, sensitivity: typeOf(k)?.sensitivity ?? "LOW", fields: n })).sort((x, y) => SENSITIVITY_RANK[y.sensitivity as Sensitivity] - SENSITIVITY_RANK[x.sensitivity as Sensitivity]);
      const [kid] = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM discovery_findings WHERE organization_id = ${orgId}::uuid AND status IN ('NEW', 'CONFIRMED') AND (kind = 'CHILD_INDICATOR' OR notes::text ILIKE '%under 18%')`;
      const [tk] = await tx.$queryRaw<{ open: number; overdue: number; done: number }[]>`
        SELECT count(*) FILTER (WHERE fix_status = 'OPEN')::int AS open, count(*) FILTER (WHERE fix_status = 'OPEN' AND fix_due_at < now())::int AS overdue, count(*) FILTER (WHERE fix_status = 'DONE')::int AS done
        FROM discovery_findings WHERE organization_id = ${orgId}::uuid`;
      const [st] = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM discovery_sources WHERE organization_id = ${orgId}::uuid AND type IN ('POSTGRES', 'MYSQL', 'STORAGE', 'WEBSITE', 'CONNECTION') AND (last_scan_at IS NULL OR last_scan_at < now() - interval '30 days') AND created_at < now() - interval '2 days'`;
      return {
        staleSources: st?.n ?? 0,
        tasks: { open: tk?.open ?? 0, overdue: tk?.overdue ?? 0, done: tk?.done ?? 0 },
        sources: { total: s?.total ?? 0, scanned: s?.scanned ?? 0, failing: s?.failing ?? 0 }, lastScanAt: s?.last ?? null,
        findings: { open: total, new: fresh, bySensitivity, byCategory: Object.entries(byCategory).map(([category, n]) => ({ category, label: CATEGORY_LABEL[category as keyof typeof CATEGORY_LABEL] ?? category, n })).sort((x, y) => y.n - x.n) },
        risks: risks.map((r) => ({ id: r.id, sourceName: r.source_name, location: r.location, column: r.column_name, label: typeOf(r.kind)?.label ?? r.kind, sensitivity: r.sensitivity, note: r.notes[0] ?? "", status: r.status })),
        gaps, childrenData: (kid?.n ?? 0) > 0,
      };
    });
  }

  /** Where each kind of personal data lives: the data map built from what was found. */
  async inventory(ctx: OrgContext, a: Actor) {
    const rows = await this.tx(ctx.orgId, a, (tx) => tx.$queryRaw<{ kind: string; category: string; sensitivity: Sensitivity; source_id: string; source_name: string; fields: number; confirmed: number; rows: string | null }[]>`
      SELECT f.kind, min(f.category) AS category, (array_agg(f.sensitivity ORDER BY CASE f.sensitivity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END DESC))[1] AS sensitivity,
             s.id AS source_id, s.name AS source_name, count(*)::int AS fields, count(*) FILTER (WHERE f.status = 'CONFIRMED')::int AS confirmed, max(f.row_estimate)::text AS rows
      FROM discovery_findings f JOIN discovery_sources s ON s.id = f.source_id
      WHERE f.organization_id = ${ctx.orgId}::uuid AND f.status IN ('NEW', 'CONFIRMED') GROUP BY f.kind, s.id, s.name`);
    const kinds = new Map<string, { kind: string; label: string; category: string; categoryLabel: string; sensitivity: Sensitivity; fields: number; confirmed: number; sources: { id: string; name: string; fields: number }[]; people: number | null }>();
    for (const r of rows) {
      const k = kinds.get(r.kind) ?? { kind: r.kind, label: typeOf(r.kind)?.label ?? r.kind, category: r.category, categoryLabel: CATEGORY_LABEL[r.category as keyof typeof CATEGORY_LABEL] ?? r.category, sensitivity: r.sensitivity, fields: 0, confirmed: 0, sources: [], people: null };
      k.fields += r.fields; k.confirmed += r.confirmed; k.sources.push({ id: r.source_id, name: r.source_name, fields: r.fields });
      if (r.rows !== null) k.people = Math.max(k.people ?? 0, Number(r.rows));
      if (SENSITIVITY_RANK[r.sensitivity] > SENSITIVITY_RANK[k.sensitivity]) k.sensitivity = r.sensitivity;
      kinds.set(r.kind, k);
    }
    const data = [...kinds.values()].sort((x, y) => SENSITIVITY_RANK[y.sensitivity] - SENSITIVITY_RANK[x.sensitivity] || y.fields - x.fields);
    const sources = await this.listSources(ctx, a);
    return { data, sources: sources.map((s) => ({ id: s.id, name: s.name, type: s.type, openFindings: s.openFindings, seriousFindings: s.seriousFindings, lastScanAt: s.lastScanAt, drafted: false })) };
  }

  /** Every finding with its review status and fix task, for audits and for sharing with the person who fixes things. */
  async findingsCsv(ctx: OrgContext, a: Actor): Promise<string> {
    const all = await this.findings(ctx, a, { status: "all" });
    const pages = Math.ceil(all.total / all.pageSize);
    const data = [...all.data];
    for (let p = 2; p <= Math.min(pages, 100); p++) data.push(...(await this.findings(ctx, a, { status: "all", page: p })).data);
    const state: Record<string, string> = { NEW: "To review", CONFIRMED: "Confirmed", DISMISSED: "Not personal data", RESOLVED: "Gone in the latest scan" };
    const head = ["Source", "Place (table or form)", "Field", "Kind of data", "Sensitivity", "Confidence %", "Review", "Review note", "Reviewed by", "First seen", "Last seen", "Fix task", "Fix owner", "Fix by", "What to do", "Notes"];
    return [head, ...data.map((f) => [f.sourceName, f.location, f.column, f.label, level(f.sensitivity), f.confidence, state[f.status] ?? f.status, f.reviewNote ?? "", f.reviewerName ?? "",
      day(f.firstSeenAt), day(f.lastSeenAt), f.fixStatus === "OPEN" ? "Open" : f.fixStatus === "DONE" ? "Done" : "", f.fixOwnerName ?? "", f.fixDueAt ? day(f.fixDueAt) : "", f.fixAction ?? "", f.notes.join(" ")])]
      .map((r) => r.map(cell).join(",")).join("\r\n");
  }

  async inventoryCsv(ctx: OrgContext, a: Actor): Promise<string> {
    const all = await this.findings(ctx, a, { status: "open" });
    const pages = Math.ceil(all.total / all.pageSize);
    const data = [...all.data];
    for (let p = 2; p <= Math.min(pages, 100); p++) data.push(...(await this.findings(ctx, a, { status: "open", page: p })).data);
    const head = ["Source", "Place (table or form)", "Field", "Kind of data", "Group", "Sensitivity", "Confidence %", "Status", "Approx. rows", "Found by", "Notes"];
    return [head, ...data.map((f) => [f.sourceName, f.location, f.column, f.label, f.categoryLabel, level(f.sensitivity), f.confidence, f.status === "CONFIRMED" ? "Confirmed" : "To review", f.rowEstimate ?? "",
      f.basis === "BOTH" ? "Name and values" : f.basis === "VALUES" ? "Values" : f.basis === "KEYWORD" ? "Your keyword" : "Name", f.notes.join(" ")])].map((r) => r.map(cell).join(",")).join("\r\n");
  }

  /** Adds the personal data found in a source to the data list (records of processing) as a draft entry. */
  async draftActivity(ctx: OrgContext, a: Actor, sourceId: string) {
    if (!this.o.records) throw new BadRequestError("The data list is not available.");
    const orgId = ctx.orgId;
    const { src, found, exists } = await this.tx(orgId, a, async (tx) => {
      const src = await this.source(tx, orgId, sourceId);
      const found = await tx.$queryRaw<{ kind: string; sensitivity: Sensitivity; notes: string[] }[]>`
        SELECT kind, sensitivity, notes FROM discovery_findings WHERE organization_id = ${orgId}::uuid AND source_id = ${sourceId}::uuid AND status IN ('NEW', 'CONFIRMED') AND confidence >= 60`;
      const [exists] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM processing_activities WHERE organization_id = ${orgId}::uuid AND source_ref = ${`discovery:${sourceId}`} LIMIT 1`;
      return { src, found, exists };
    });
    if (exists) throw new ConflictError("This source is already in the data list. Open it there to edit it.");
    if (!found.length) throw new BadRequestError("No personal data was found in this source yet. Scan it first.");
    const labels = [...new Set(found.map((f) => typeOf(f.kind)?.label ?? f.kind))];
    const sensitive = found.some((f) => ["HEALTH", "SENSITIVE", "GOVERNMENT_ID", "FINANCIAL"].includes(typeOf(f.kind)?.category ?? "") || f.sensitivity === "CRITICAL");
    const children = found.some((f) => f.kind === "CHILD_INDICATOR" || f.notes.some((n) => /under 18/.test(n)));
    const activity = await this.o.records.saveActivity(orgId, { userId: a.userId as string, requestId: a.requestId ?? null }, null, {
      name: `Personal data in ${src.name}`.slice(0, 120), purpose: "Describe why this data is collected and used. (Added from Data discovery; complete the details.)", lawfulBasis: "CONSENT",
      dataSubjects: [], personalData: labels, recipients: [], transfers: null, retention: null, securityMeasures: [], owner: src.owner_user_id, status: "DRAFT", systems: [src.name], vendors: [],
      flags: { ...(sensitive ? { sensitive: true } : {}), ...(children ? { children: true } : {}) }, reviewAt: null, note: "Added from Data discovery",
    }, { kind: "DISCOVERED", ref: `discovery:${sourceId}` });
    await this.tx(orgId, a, (tx) => this.log(tx, orgId, a, "discovery.activity_drafted", "discovery_source", sourceId, { types: labels.length }));
    return { activityId: (activity as { id?: string } | undefined)?.id ?? null, types: labels };
  }

  // ------------------------------------------------------------------------------------------------ find a person
  /** Counts the rows that belong to one e-mail address in every database source (counts only; no data is shown). */
  async findPerson(ctx: OrgContext, a: Actor, email: string) {
    const orgId = ctx.orgId;
    const em = clean(email).toLowerCase();
    if (!/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(em)) throw new BadRequestError("Enter a valid email address.");
    const { sources, targets } = await this.tx(orgId, a, async (tx) => {
      const sources = (await this.sourceSql(tx, orgId, null)).filter((s) => s.type === "POSTGRES" || s.type === "MYSQL");
      const targets = await tx.$queryRaw<{ source_id: string; location: string; column_name: string }[]>`
        SELECT source_id, location, column_name FROM discovery_findings WHERE organization_id = ${orgId}::uuid AND kind = 'EMAIL' AND status IN ('NEW', 'CONFIRMED') AND confidence >= 60 AND source_id = ANY(${sources.map((s) => s.id)}::uuid[])`;
      return { sources, targets };
    });
    const out: { sourceId: string; sourceName: string; error: string | null; places: { location: string; column: string; count: number | null; error?: string }[] }[] = [];
    for (const s of sources) {
      const mine = targets.filter((t) => t.source_id === s.id).map((t) => ({ location: t.location, column: t.column_name }));
      if (!mine.length) continue;
      try {
        const places = await (s.type === "MYSQL" ? countPersonMysql : this.o.countPerson ?? countPerson)(s.config as unknown as PgConfig, JSON.parse(decryptSecret(s.secret_encrypted!)) as PgSecret, mine, em);
        out.push({ sourceId: s.id, sourceName: s.name, error: null, places });
      } catch (e) { out.push({ sourceId: s.id, sourceName: s.name, error: messageOf(e), places: [] }); }
    }
    await this.tx(orgId, a, (tx) => this.log(tx, orgId, a, "discovery.person_searched", "discovery_source", sources[0]?.id ?? orgId, { emailRef: sha(`${orgId}:${em}`), sources: out.length }));
    return { sourcesSearched: out.length, results: out, note: out.length ? null : "No database source has an email column to search yet. Add a PostgreSQL or MySQL source and scan it first." };
  }

  /** Same as findPerson, by phone number: columns found as phone numbers are searched by their last 10 digits. Counts only. */
  async findPersonPhone(ctx: OrgContext, a: Actor, phone: string) {
    const orgId = ctx.orgId;
    const last10 = clean(phone).replace(/\D/g, "").slice(-10);
    if (last10.length < 10) throw new BadRequestError("Enter a phone number with at least 10 digits.");
    const { sources, targets } = await this.tx(orgId, a, async (tx) => {
      const sources = (await this.sourceSql(tx, orgId, null)).filter((s) => s.type === "POSTGRES" || s.type === "MYSQL");
      const targets = await tx.$queryRaw<{ source_id: string; location: string; column_name: string }[]>`
        SELECT source_id, location, column_name FROM discovery_findings WHERE organization_id = ${orgId}::uuid AND kind = 'PHONE' AND status IN ('NEW', 'CONFIRMED') AND confidence >= 60`;
      return { sources, targets };
    });
    const out: { sourceId: string; sourceName: string; error: string | null; places: { location: string; column: string; count: number | null; error?: string }[] }[] = [];
    for (const s of sources) {
      const mine = targets.filter((t) => t.source_id === s.id).map((t) => ({ location: t.location, column: t.column_name }));
      if (!mine.length) continue;
      try {
        const places = await (s.type === "MYSQL" ? countPersonPhoneMysql : countPersonPhone)(s.config as unknown as PgConfig, JSON.parse(decryptSecret(s.secret_encrypted!)) as PgSecret, mine, last10);
        out.push({ sourceId: s.id, sourceName: s.name, error: null, places });
      } catch (e) { out.push({ sourceId: s.id, sourceName: s.name, error: messageOf(e), places: [] }); }
    }
    await this.tx(orgId, a, (tx) => this.log(tx, orgId, a, "discovery.person_searched", "discovery_source", sources[0]?.id ?? orgId, { phoneRef: sha(`${orgId}:${last10}`), sources: out.length }));
    return { sourcesSearched: out.length, results: out, note: out.length ? null : "No database source has a phone column to search yet. Add a PostgreSQL or MySQL source and scan it first." };
  }

  // ------------------------------------------------------------------------------------------------ settings, alerts and fix tasks
  async settings(ctx: OrgContext, a: Actor) {
    const [r] = await this.tx(ctx.orgId, a, (tx) => tx.$queryRaw<{ email_alerts: "ALL" | "HIGH" | "NONE" }[]>`SELECT email_alerts FROM discovery_settings WHERE organization_id = ${ctx.orgId}::uuid`);
    return { emailAlerts: r?.email_alerts ?? "HIGH" };
  }
  async updateSettings(ctx: OrgContext, a: Actor, emailAlerts: "ALL" | "HIGH" | "NONE") {
    await this.tx(ctx.orgId, a, async (tx) => {
      await tx.$executeRaw`INSERT INTO discovery_settings (organization_id, email_alerts) VALUES (${ctx.orgId}::uuid, ${emailAlerts})
        ON CONFLICT (organization_id) DO UPDATE SET email_alerts = EXCLUDED.email_alerts, updated_at = now()`;
      await this.log(tx, ctx.orgId, a, "discovery.settings_changed", "discovery_settings", ctx.orgId, { emailAlerts });
    });
    return { emailAlerts };
  }

  private async managers(tx: TenantTx, orgId: string) {
    const rows = await tx.$queryRaw<{ email: string; name: string }[]>`
      SELECT DISTINCT u.email::text AS email, u.display_name AS name
      FROM memberships m JOIN users u ON u.id = m.user_id
      JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
      WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'compliance:manage' LIMIT 25`;
    return rows;
  }
  private link(orgId: string, tab: string) { return this.o.publicWebUrl ? `${this.o.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/data-discovery#${tab}` : ""; }
  private async mail(to: { email: string; name: string }, orgName: string, subject: string, body: string): Promise<boolean> {
    if (!this.o.email) return false;
    try { await this.o.email.send({ template: "breach_notice", to: to.email, data: { name: to.name, orgName, subject: subject.slice(0, 300), body } }); return true; } catch { return false; }
  }

  /** One email per scan to the people who manage compliance: new serious findings that nobody has been told about yet. */
  private async notifyNew(orgId: string, sourceName: string, scanId: string) {
    if (!this.o.email) return;
    const ctx = await this.tx(orgId, SYSTEM, async (tx) => {
      const [s] = await tx.$queryRaw<{ m: string }[]>`SELECT email_alerts AS m FROM discovery_settings WHERE organization_id = ${orgId}::uuid`;
      const mode = s?.m ?? "HIGH";
      if (mode === "NONE") return null;
      const fresh = await tx.$queryRaw<{ id: string; location: string; column_name: string; kind: string; sensitivity: Sensitivity; notes: string[] }[]>`
        SELECT id, location, column_name, kind, sensitivity, notes FROM discovery_findings
        WHERE organization_id = ${orgId}::uuid AND last_scan_id = ${scanId}::uuid AND status = 'NEW' AND alerted_at IS NULL AND confidence >= 60
          AND (${mode} = 'ALL' OR sensitivity IN ('HIGH', 'CRITICAL'))
        ORDER BY CASE sensitivity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END DESC LIMIT 200`;
      if (!fresh.length) return null;
      const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
      return { fresh, org: org?.name ?? "your organization", managers: await this.managers(tx, orgId) };
    });
    if (!ctx || !ctx.managers.length) return;
    const top = ctx.fresh;
    const subject = `Data discovery: ${top.length === 1 ? "1 new finding" : `${top.length} new findings`} in ${sourceName}`;
    const body = [
      `A scan of ${sourceName} found personal data that needs your attention at ${ctx.org}.`, "",
      ...top.slice(0, 10).flatMap((f) => [`${level(f.sensitivity).toUpperCase()}: ${typeOf(f.kind)?.label ?? f.kind} in ${f.location} > ${f.column_name}`, f.notes[0] ?? "", ""]),
      top.length > 10 ? `And ${top.length - 10} more.` : "",
      "Confirm each finding or mark it as not personal data, and give the serious ones a fix task with an owner and a date.",
      this.link(orgId, "findings") ? `Review the findings: ${this.link(orgId, "findings")}` : "",
    ].filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
    let sent = 0;
    for (const m of ctx.managers) if (await this.mail(m, ctx.org, subject, body)) sent++;
    if (sent) await this.tx(orgId, SYSTEM, (tx) => tx.$executeRaw`UPDATE discovery_findings SET alerted_at = now() WHERE organization_id = ${orgId}::uuid AND id = ANY(${top.map((f) => f.id)}::uuid[])`);
  }

  /** Gives findings a fix task: what to do, who does it and by when. Also closes and re-opens tasks. */
  async setTasks(ctx: OrgContext, a: Actor, input: { ids: string[]; status: "OPEN" | "DONE" | "NONE"; owner?: string | null; dueAt?: string | null; action?: string | null }) {
    if (input.status === "OPEN" && input.dueAt && Number.isNaN(Date.parse(input.dueAt))) throw new BadRequestError("Choose a valid date.");
    return this.tx(ctx.orgId, a, async (tx) => {
      if (input.owner) await this.member(tx, ctx.orgId, input.owner);
      const kinds = await tx.$queryRaw<{ id: string; kind: string; fix_action: string | null }[]>`
        SELECT id, kind, fix_action FROM discovery_findings WHERE organization_id = ${ctx.orgId}::uuid AND id = ANY(${input.ids}::uuid[]) AND status <> 'RESOLVED'`;
      if (!kinds.length) throw new NotFoundError("Nothing to update.");
      const due = input.dueAt ? new Date(input.dueAt) : null;
      for (const f of kinds) {
        const action = (input.action?.trim() || f.fix_action || typeOf(f.kind)?.advice || "").slice(0, 500) || null;
        if (input.status === "OPEN") {
          await tx.$executeRaw`UPDATE discovery_findings SET fix_status = 'OPEN', fix_owner = ${input.owner ?? null}::uuid, fix_due_at = ${due}, fix_action = ${action}, fix_done_at = NULL, fix_reminded_at = NULL,
            status = CASE WHEN status = 'NEW' THEN 'CONFIRMED' ELSE status END, reviewed_by = CASE WHEN status = 'NEW' THEN ${a.userId}::uuid ELSE reviewed_by END, reviewed_at = CASE WHEN status = 'NEW' THEN now() ELSE reviewed_at END
            WHERE id = ${f.id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
        } else if (input.status === "DONE") {
          await tx.$executeRaw`UPDATE discovery_findings SET fix_status = 'DONE', fix_done_at = now() WHERE id = ${f.id}::uuid AND organization_id = ${ctx.orgId}::uuid AND fix_status = 'OPEN'`;
        } else {
          await tx.$executeRaw`UPDATE discovery_findings SET fix_status = 'NONE', fix_owner = NULL, fix_due_at = NULL, fix_done_at = NULL WHERE id = ${f.id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
        }
      }
      await this.log(tx, ctx.orgId, a, `discovery.fix_${input.status.toLowerCase()}`, "discovery_finding", kinds[0]!.id, { count: kinds.length });
      return { updated: kinds.length };
    });
  }

  /** Called by the background worker: reminds owners of fix tasks that are due within two days or late (at most every three days). */
  async remindTasks(now = new Date()): Promise<{ organizations: number; emails: number }> {
    if (!this.o.email) return { organizations: 0, emails: 0 };
    const orgs = await this.db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM discovery_task_organization_ids(${now})`;
    let emails = 0;
    for (const { organization_id: orgId } of orgs) {
      try {
        const ctx = await this.tx(orgId, SYSTEM, async (tx) => {
          const tasks = await tx.$queryRaw<{ id: string; location: string; column_name: string; kind: string; fix_action: string | null; fix_due_at: Date; email: string | null; name: string | null }[]>`
            SELECT f.id, f.location, f.column_name, f.kind, f.fix_action, f.fix_due_at, u.email::text AS email, u.display_name AS name
            FROM discovery_findings f LEFT JOIN users u ON u.id = f.fix_owner
            WHERE f.organization_id = ${orgId}::uuid AND f.fix_status = 'OPEN' AND f.fix_due_at IS NOT NULL AND f.fix_due_at < ${now}::timestamptz + interval '2 days'
              AND (f.fix_reminded_at IS NULL OR f.fix_reminded_at < ${now}::timestamptz - interval '3 days') LIMIT 500`;
          const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
          return { tasks, org: org?.name ?? "your organization", managers: await this.managers(tx, orgId) };
        });
        const per = new Map<string, { to: { email: string; name: string }; tasks: typeof ctx.tasks }>();
        for (const t of ctx.tasks) for (const to of t.email ? [{ email: t.email, name: t.name ?? "" }] : ctx.managers) {
          const e = per.get(to.email) ?? { to, tasks: [] }; e.tasks.push(t); per.set(to.email, e);
        }
        const done: string[] = [];
        for (const { to, tasks } of per.values()) {
          const late = tasks.filter((t) => t.fix_due_at < now).length;
          const subject = late ? `Data discovery: ${late} fix task${late === 1 ? " is" : "s are"} overdue` : `Data discovery: ${tasks.length} fix task${tasks.length === 1 ? " is" : "s are"} due soon`;
          const body = [`These data discovery fix tasks at ${ctx.org} are due soon or late:`, "",
            ...tasks.slice(0, 15).map((t) => `- ${typeOf(t.kind)?.label ?? t.kind} in ${t.location} > ${t.column_name}: ${t.fix_action ?? "fix it"} (due ${t.fix_due_at.toISOString().slice(0, 10)}${t.fix_due_at < now ? ", overdue" : ""})`),
            tasks.length > 15 ? `And ${tasks.length - 15} more.` : "", "", this.link(orgId, "tasks") ? `Open the tasks: ${this.link(orgId, "tasks")}` : ""].filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
          if (await this.mail(to, ctx.org, subject, body)) { emails++; done.push(...tasks.map((t) => t.id)); }
        }
        if (done.length) await this.tx(orgId, SYSTEM, (tx) => tx.$executeRaw`UPDATE discovery_findings SET fix_reminded_at = ${now} WHERE organization_id = ${orgId}::uuid AND id = ANY(${done}::uuid[])`);
      } catch (e) { this.o.warn?.("discovery task reminders failed", e); }
    }
    return { organizations: orgs.length, emails };
  }

  // ------------------------------------------------------------------------------------------------ your own words
  async keywords(ctx: OrgContext, a: Actor) {
    const rows = await this.tx(ctx.orgId, a, (tx) => tx.$queryRaw<{ id: string; word: string; kind: string }[]>`SELECT id, word, kind FROM discovery_keywords WHERE organization_id = ${ctx.orgId}::uuid ORDER BY word`);
    return { data: rows.map((r) => ({ ...r, label: typeOf(r.kind)?.label ?? r.kind })), kinds: TYPES.map((t) => ({ code: t.code, label: t.label })) };
  }
  async addKeyword(ctx: OrgContext, a: Actor, word: string, kind: string) {
    const w = word.trim().toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    if (w.length < 2) throw new BadRequestError("Enter a word of at least 2 letters, like \"guardian phone\".");
    if (!typeOf(kind)) throw new BadRequestError("Choose a kind of data.");
    return this.tx(ctx.orgId, a, async (tx) => {
      const [n] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM discovery_keywords WHERE organization_id = ${ctx.orgId}::uuid`;
      if ((n?.n ?? 0) >= 200) throw new ConflictError("You can add up to 200 words.");
      const id = uuidv7();
      await tx.$executeRaw`INSERT INTO discovery_keywords (id, organization_id, word, kind, created_by) VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${w}, ${kind}, ${a.userId}::uuid)
        ON CONFLICT (organization_id, word) DO UPDATE SET kind = EXCLUDED.kind`;
      await this.log(tx, ctx.orgId, a, "discovery.keyword_saved", "discovery_keyword", id, { word: w, kind });
      return { id, word: w, kind };
    });
  }
  async removeKeyword(ctx: OrgContext, a: Actor, id: string) {
    await this.tx(ctx.orgId, a, async (tx) => {
      const r = await tx.$executeRaw`DELETE FROM discovery_keywords WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (!r) throw new NotFoundError();
      await this.log(tx, ctx.orgId, a, "discovery.keyword_removed", "discovery_keyword", id);
    });
  }
}
