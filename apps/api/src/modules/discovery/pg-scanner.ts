import pg from "pg";
import { BadRequestError } from "../../common/errors.js";
// Imported directly (not through cookies/index) so this works whichever optional updates are installed.
// eslint-disable-next-line consentos/module-boundaries
import { resolvePublicHost } from "../cookies/safe-target.js";
import { classifyAll, type FoundColumn } from "./classifier.js";

/**
 * Reads a customer's PostgreSQL database for Data discovery. The connection is read-only, has a time limit, goes only to
 * public addresses (DNS pinned) and the database password is never logged or returned. Only the first rows of each table are
 * read, are classified in memory table by table, and are thrown away: nothing but counts and masked examples is kept.
 */
export interface PgConfig { host: string; port: number; database: string; user: string; ssl: "require" | "verify" | "off"; schemas: string[]; sample: number }
export interface PgSecret { password: string }
export interface PgScanResult { found: FoundColumn[]; stats: { tables: number; columns: number; sampledTables: number; skippedTables: number; rows: number; problems: string[] } }

const MAX_TABLES_SAMPLED = 300;
const MAX_COLUMNS = 20_000;
const SAMPLE_COLUMNS_PER_TABLE = 60;
const SCAN_BUDGET_MS = 90_000;
const SKIP_TYPES = /^(bytea|uuid|boolean|bit|bit varying|tsvector|tsquery|oid|money|point|line|lseg|box|path|polygon|circle|geometry|geography|USER-DEFINED|ARRAY|xml)$/i;
const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

/** Private addresses are refused. Only development and tests may allow them, never production. */
const allowPrivate = () => process.env.NODE_ENV !== "production" && process.env.DISCOVERY_ALLOW_PRIVATE_HOSTS === "1";

export function friendly(e: unknown): string {
  const err = e as { code?: string; message?: string };
  switch (err.code) {
    case "ENOTFOUND": case "EAI_AGAIN": return "The database address could not be found. Check the host name.";
    case "ECONNREFUSED": return "The database refused the connection. Check the port, and that it accepts connections from the internet.";
    case "ETIMEDOUT": case "ECONNRESET": return "The database did not answer in time. Check the address and the database's firewall.";
    case "28P01": case "28000": return "The database refused the user name or password.";
    case "3D000": return "That database name does not exist on the server.";
    case "42501": return "The user is not allowed to read that. Give it read access (SELECT) to the tables.";
    case "57014": return "The database took too long. Try again later.";
    case "SELF_SIGNED_CERT_IN_CHAIN": case "DEPTH_ZERO_SELF_SIGNED_CERT": case "UNABLE_TO_VERIFY_LEAF_SIGNATURE": return "The database's certificate could not be verified. Choose \"Encrypted, do not check the certificate\".";
  }
  if (/does not support SSL|SSL off|ssl/i.test(err.message ?? "") && /support|require/i.test(err.message ?? "")) return "The database does not accept this encryption setting. Change the SSL option.";
  if (/no pg_hba.conf entry/i.test(err.message ?? "")) return "The database does not allow connections from this server. Allow its address in the database's firewall.";
  return "The database could not be read. Check the details and try again.";
}

async function client(cfg: PgConfig, secret: PgSecret): Promise<pg.Client> {
  let host = cfg.host;
  if (!allowPrivate()) {
    const addrs = await resolvePublicHost(cfg.host).catch(() => { throw new BadRequestError("That address is private or not reachable from the internet. Use a public database address."); });
    host = addrs[0]!.address;
  }
  const c = new pg.Client({
    host, port: cfg.port, database: cfg.database, user: cfg.user, password: secret.password,
    ssl: cfg.ssl === "off" ? false : { rejectUnauthorized: cfg.ssl === "verify", servername: /^[\d.:]+$/.test(cfg.host) ? undefined : cfg.host },
    connectionTimeoutMillis: 10_000, statement_timeout: 15_000, query_timeout: 20_000, application_name: "antimora-discovery",
    options: "-c default_transaction_read_only=on -c idle_in_transaction_session_timeout=20000",
  });
  c.on("error", () => undefined); // a dropped connection must never crash the API
  try { await c.connect(); } catch (e) { void c.end().catch(() => undefined); throw new BadRequestError(friendly(e)); }
  return c;
}

async function withClient<T>(cfg: PgConfig, secret: PgSecret, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = await client(cfg, secret);
  try { return await fn(c); } finally { await c.end().catch(() => undefined); }
}

export async function testPostgres(cfg: PgConfig, secret: PgSecret): Promise<string> {
  return withClient(cfg, secret, async (c) => {
    const r = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM information_schema.columns WHERE table_schema NOT IN ('pg_catalog','information_schema') AND table_schema NOT LIKE 'pg\\_%'`);
    return `Connected. ${r.rows[0]?.n ?? 0} columns can be read.`;
  });
}

export async function scanPostgres(cfg: PgConfig, secret: PgSecret, words: Map<string, string>, now = new Date()): Promise<PgScanResult> {
  const started = Date.now();
  return withClient(cfg, secret, async (c) => {
    const schemaFilter = cfg.schemas.length ? "AND c.table_schema = ANY($1::text[])" : "";
    const cols = await c.query<{ table_schema: string; table_name: string; column_name: string; data_type: string }>(
      `SELECT c.table_schema, c.table_name, c.column_name, c.data_type FROM information_schema.columns c
         JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
        WHERE c.table_schema NOT IN ('pg_catalog','information_schema') AND c.table_schema NOT LIKE 'pg\\_%' ${schemaFilter}
        ORDER BY c.table_schema, c.table_name, c.ordinal_position LIMIT ${MAX_COLUMNS}`, cfg.schemas.length ? [cfg.schemas] : []);
    const est = new Map<string, number>();
    try {
      const r = await c.query<{ s: string; t: string; n: string }>(`SELECT n.nspname AS s, c.relname AS t, c.reltuples::bigint::text AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','m','v')`);
      for (const x of r.rows) if (Number(x.n) >= 0) est.set(`${x.s}.${x.t}`, Number(x.n));
    } catch { /* row counts are optional */ }

    const tables = new Map<string, { schema: string; table: string; cols: { name: string; type: string }[] }>();
    for (const r of cols.rows) {
      const key = `${r.table_schema}.${r.table_name}`;
      const t = tables.get(key) ?? { schema: r.table_schema, table: r.table_name, cols: [] };
      t.cols.push({ name: r.column_name, type: r.data_type });
      tables.set(key, t);
    }
    const found: FoundColumn[] = [];
    const stats = { tables: tables.size, columns: cols.rows.length, sampledTables: 0, skippedTables: 0, rows: 0, problems: [] as string[] };
    const sample = Math.min(Math.max(cfg.sample, 0), 500);
    let sampledCount = 0;
    for (const [key, t] of tables) {
      const location = cfg.schemas.length === 1 || t.schema === "public" ? t.table : key;
      const rowEstimate = est.get(key) ?? null;
      let values: Map<string, string[]> | null = null;
      if (sample > 0 && sampledCount < MAX_TABLES_SAMPLED && Date.now() - started < SCAN_BUDGET_MS) {
        const pick = t.cols.filter((x) => !SKIP_TYPES.test(x.type)).slice(0, SAMPLE_COLUMNS_PER_TABLE);
        if (pick.length) {
          sampledCount++;
          try {
            const r = await c.query<Record<string, string | null>>(`SELECT ${pick.map((x, i) => `left(${q(x.name)}::text, 300) AS c${i}`).join(", ")} FROM ${q(t.schema)}.${q(t.table)} LIMIT ${sample}`);
            values = new Map(pick.map((x, i) => [x.name, r.rows.map((row) => row[`c${i}`]).filter((v): v is string => typeof v === "string")]));
            stats.sampledTables++; stats.rows += r.rows.length;
          } catch (e) {
            stats.skippedTables++;
            if (stats.problems.length < 10) stats.problems.push(`${location}: ${friendly(e)}`);
          }
        }
      } else if (sample > 0) stats.skippedTables++;
      found.push(...classifyAll(t.cols.map((x) => ({ table: location, column: x.name, dataType: x.type, values: values?.get(x.name) ?? null, rowEstimate })), words, now));
    }
    if (sample > 0 && sampledCount >= MAX_TABLES_SAMPLED) stats.problems.push(`Only the first ${MAX_TABLES_SAMPLED} tables had sample rows read. The rest were checked by column name.`);
    return { found, stats };
  });
}

/** Counts, per table, the rows that hold one phone number (compared by its last 10 digits, so +91 and spacing do not matter). Counts only. */
export async function countPersonPhone(cfg: PgConfig, secret: PgSecret, targets: { location: string; column: string }[], last10: string): Promise<{ location: string; column: string; count: number | null; error?: string }[]> {
  return withClient(cfg, secret, async (c) => {
    const out: { location: string; column: string; count: number | null; error?: string }[] = [];
    for (const t of targets.slice(0, 100)) {
      const parts = t.location.split(".");
      const [schema, table] = parts.length === 2 ? [parts[0]!, parts[1]!] : ["public", t.location];
      try {
        const r = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${q(schema)}.${q(table)} WHERE right(regexp_replace(${q(t.column)}::text, '\\D', '', 'g'), 10) = $1`, [last10]);
        out.push({ location: t.location, column: t.column, count: Number(r.rows[0]?.n ?? 0) });
      } catch (e) { out.push({ location: t.location, column: t.column, count: null, error: friendly(e) }); }
    }
    return out;
  });
}

/** Counts, per table, the rows that belong to one e-mail address. Counts only; no row is returned. */
export async function countPerson(cfg: PgConfig, secret: PgSecret, targets: { location: string; column: string }[], email: string): Promise<{ location: string; column: string; count: number | null; error?: string }[]> {
  return withClient(cfg, secret, async (c) => {
    const out: { location: string; column: string; count: number | null; error?: string }[] = [];
    for (const t of targets.slice(0, 100)) {
      const parts = t.location.split(".");
      const [schema, table] = parts.length === 2 ? [parts[0]!, parts[1]!] : ["public", t.location];
      try {
        const r = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${q(schema)}.${q(table)} WHERE lower(${q(t.column)}::text) = lower($1)`, [email]);
        out.push({ location: t.location, column: t.column, count: Number(r.rows[0]?.n ?? 0) });
      } catch (e) { out.push({ location: t.location, column: t.column, count: null, error: friendly(e) }); }
    }
    return out;
  });
}
