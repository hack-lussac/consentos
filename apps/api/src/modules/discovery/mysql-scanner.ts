import mysql from "mysql2/promise";
import { BadRequestError } from "../../common/errors.js";
// Imported directly (not through cookies/index) so this works whichever optional updates are installed.
// eslint-disable-next-line consentos/module-boundaries
import { resolvePublicHost } from "../cookies/safe-target.js";
import { classifyAll, type FoundColumn } from "./classifier.js";
import type { PgConfig, PgSecret, PgScanResult } from "./pg-scanner.js";

/**
 * Reads a customer's MySQL or MariaDB database for Data discovery. Same promises as the PostgreSQL reader: the session is
 * read-only with a time limit, it goes only to public addresses (DNS pinned), the password is never logged or returned, and only
 * counts and masked examples are kept. The database named in the settings is the only one read.
 */
export type MysqlConfig = PgConfig;
export type MysqlSecret = PgSecret;

const MAX_TABLES_SAMPLED = 300;
const MAX_COLUMNS = 20_000;
const SAMPLE_COLUMNS_PER_TABLE = 60;
const SCAN_BUDGET_MS = 90_000;
const SKIP_TYPES = /^(blob|tinyblob|mediumblob|longblob|binary|varbinary|bit|geometry|point|linestring|polygon|multipoint|multilinestring|multipolygon|geometrycollection)$/i;
const q = (id: string) => `\`${id.replace(/`/g, "``")}\``;
const allowPrivate = () => process.env.NODE_ENV !== "production" && process.env.DISCOVERY_ALLOW_PRIVATE_HOSTS === "1";

export function mysqlFriendly(e: unknown): string {
  const err = e as { code?: string; message?: string };
  switch (err.code) {
    case "ENOTFOUND": case "EAI_AGAIN": return "The database address could not be found. Check the host name.";
    case "ECONNREFUSED": return "The database refused the connection. Check the port, and that it accepts connections from the internet.";
    case "ETIMEDOUT": case "ECONNRESET": case "PROTOCOL_CONNECTION_LOST": return "The database did not answer in time. Check the address and the database's firewall.";
    case "ER_ACCESS_DENIED_ERROR": case "ER_ACCESS_DENIED_NO_PASSWORD_ERROR": return "The database refused the user name or password.";
    case "ER_DBACCESS_DENIED_ERROR": case "ER_TABLEACCESS_DENIED_ERROR": case "ER_COLUMNACCESS_DENIED_ERROR": return "The user is not allowed to read that. Give it read access (SELECT) to the tables.";
    case "ER_BAD_DB_ERROR": return "That database name does not exist on the server.";
    case "ER_HOST_NOT_PRIVILEGED": case "ER_HOST_IS_BLOCKED": return "The database does not allow connections from this server. Allow its address in the database's user settings and firewall.";
    case "ER_QUERY_TIMEOUT": case "ER_STATEMENT_TIMEOUT": case "PROTOCOL_SEQUENCE_TIMEOUT": return "The database took too long. Try again later.";
    case "ER_SP_DOES_NOT_EXIST": return "This database version cannot search phone numbers this way (MySQL 8 or MariaDB is needed).";
    case "DEPTH_ZERO_SELF_SIGNED_CERT": case "SELF_SIGNED_CERT_IN_CHAIN": case "UNABLE_TO_VERIFY_LEAF_SIGNATURE": return "The database's certificate could not be verified. Choose \"Encrypted, do not check the certificate\".";
  }
  if (/ssl|secure connection/i.test(err.message ?? "") && /support|require|not/i.test(err.message ?? "")) return "The database does not accept this encryption setting. Change the SSL option.";
  return "The database could not be read. Check the details and try again.";
}

async function connect(cfg: MysqlConfig, secret: MysqlSecret): Promise<mysql.Connection> {
  let host = cfg.host;
  if (!allowPrivate()) {
    const addrs = await resolvePublicHost(cfg.host).catch(() => { throw new BadRequestError("That address is private or not reachable from the internet. Use a public database address."); });
    host = addrs[0]!.address;
  }
  let c: mysql.Connection;
  try {
    c = await mysql.createConnection({
      host, port: cfg.port, database: cfg.database, user: cfg.user, password: secret.password, connectTimeout: 10_000,
      ssl: cfg.ssl === "off" ? undefined : ({ rejectUnauthorized: cfg.ssl === "verify", servername: /^[\d.:]+$/.test(cfg.host) ? undefined : cfg.host } as mysql.SslOptions),
      multipleStatements: false, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
    });
  } catch (e) { throw new BadRequestError(mysqlFriendly(e)); }
  c.on("error", () => undefined); // a dropped connection must never crash the API
  try {
    await c.query("SET SESSION TRANSACTION READ ONLY");
    // MySQL and MariaDB name the time limit differently; whichever one this server knows is applied.
    await c.query("SET SESSION MAX_EXECUTION_TIME = 15000").catch(() => c.query("SET SESSION max_statement_time = 15"));
  } catch (e) { void c.end().catch(() => undefined); throw new BadRequestError(mysqlFriendly(e)); }
  return c;
}

async function withConn<T>(cfg: MysqlConfig, secret: MysqlSecret, fn: (c: mysql.Connection) => Promise<T>): Promise<T> {
  const c = await connect(cfg, secret);
  try { return await fn(c); } finally { await c.end().catch(() => undefined); }
}

export async function testMysql(cfg: MysqlConfig, secret: MysqlSecret): Promise<string> {
  return withConn(cfg, secret, async (c) => {
    const [rows] = await c.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = ?", [cfg.database]);
    return `Connected. ${rows[0]?.n ?? 0} columns can be read.`;
  });
}

export async function scanMysql(cfg: MysqlConfig, secret: MysqlSecret, words: Map<string, string>, now = new Date()): Promise<PgScanResult> {
  const started = Date.now();
  return withConn(cfg, secret, async (c) => {
    const [cols] = await c.query<mysql.RowDataPacket[]>(
      `SELECT table_name AS t, column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema = ? ORDER BY table_name, ordinal_position LIMIT ${MAX_COLUMNS}`, [cfg.database]);
    const est = new Map<string, number>();
    try {
      const [r] = await c.query<mysql.RowDataPacket[]>("SELECT table_name AS t, table_rows AS n FROM information_schema.tables WHERE table_schema = ?", [cfg.database]);
      for (const x of r) if (x.n !== null && Number(x.n) >= 0) est.set(String(x.t), Number(x.n));
    } catch { /* row counts are optional */ }

    const tables = new Map<string, { name: string; type: string }[]>();
    for (const r of cols) {
      const list = tables.get(String(r.t)) ?? [];
      list.push({ name: String(r.c), type: String(r.d) });
      tables.set(String(r.t), list);
    }
    const found: FoundColumn[] = [];
    const stats = { tables: tables.size, columns: cols.length, sampledTables: 0, skippedTables: 0, rows: 0, problems: [] as string[] };
    const sample = Math.min(Math.max(cfg.sample, 0), 500);
    let sampledCount = 0;
    for (const [table, tcols] of tables) {
      const rowEstimate = est.get(table) ?? null;
      let values: Map<string, string[]> | null = null;
      if (sample > 0 && sampledCount < MAX_TABLES_SAMPLED && Date.now() - started < SCAN_BUDGET_MS) {
        const pick = tcols.filter((x) => !SKIP_TYPES.test(x.type)).slice(0, SAMPLE_COLUMNS_PER_TABLE);
        if (pick.length) {
          sampledCount++;
          try {
            const [rows] = await c.query<mysql.RowDataPacket[]>(`SELECT ${pick.map((x, i) => `LEFT(CAST(${q(x.name)} AS CHAR CHARACTER SET utf8mb4), 300) AS c${i}`).join(", ")} FROM ${q(cfg.database)}.${q(table)} LIMIT ${sample}`);
            values = new Map(pick.map((x, i) => [x.name, rows.map((row) => row[`c${i}`]).filter((v): v is string => typeof v === "string")]));
            stats.sampledTables++; stats.rows += rows.length;
          } catch (e) {
            stats.skippedTables++;
            if (stats.problems.length < 10) stats.problems.push(`${table}: ${mysqlFriendly(e)}`);
          }
        }
      } else if (sample > 0) stats.skippedTables++;
      found.push(...classifyAll(tcols.map((x) => ({ table, column: x.name, dataType: x.type, values: values?.get(x.name) ?? null, rowEstimate })), words, now));
    }
    if (sample > 0 && sampledCount >= MAX_TABLES_SAMPLED) stats.problems.push(`Only the first ${MAX_TABLES_SAMPLED} tables had sample rows read. The rest were checked by column name.`);
    return { found, stats };
  });
}

type Counted = { location: string; column: string; count: number | null; error?: string };
async function countWhere(cfg: MysqlConfig, secret: MysqlSecret, targets: { location: string; column: string }[], where: (col: string) => string, value: string): Promise<Counted[]> {
  return withConn(cfg, secret, async (c) => {
    const out: Counted[] = [];
    for (const t of targets.slice(0, 100)) {
      try {
        const [r] = await c.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM ${q(cfg.database)}.${q(t.location)} WHERE ${where(q(t.column))}`, [value]);
        out.push({ location: t.location, column: t.column, count: Number(r[0]?.n ?? 0) });
      } catch (e) { out.push({ location: t.location, column: t.column, count: null, error: mysqlFriendly(e) }); }
    }
    return out;
  });
}

/** Counts, per table, the rows that belong to one e-mail address. Counts only; no row is returned. */
export const countPersonMysql = (cfg: MysqlConfig, secret: MysqlSecret, targets: { location: string; column: string }[], email: string) =>
  countWhere(cfg, secret, targets, (col) => `LOWER(CAST(${col} AS CHAR)) = LOWER(?)`, email);

/** Counts, per table, the rows that hold one phone number (compared by its last 10 digits). Counts only. */
export const countPersonPhoneMysql = (cfg: MysqlConfig, secret: MysqlSecret, targets: { location: string; column: string }[], last10: string) =>
  countWhere(cfg, secret, targets, (col) => `RIGHT(REGEXP_REPLACE(CAST(${col} AS CHAR), '[^0-9]', ''), 10) = ?`, last10);
