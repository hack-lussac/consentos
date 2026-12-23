import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import internals from "@prisma/internals";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireEnv } from "../helpers/env.js";

/**
 * Hand-written SQL migrations are authoritative DDL; schema.prisma generates the client.
 * This test fails if they disagree about anything the Prisma client uses, so a model change without a migration
 * cannot merge. It compares Prisma's DMMF with the live catalogue: tables, columns, types, nullability, enums, FKs.
 *
 * Later modules (privacy, vendors, breaches, DPDP, discovery, cookies, billing) use plain SQL, so the database has
 * tables, columns and foreign keys that schema.prisma does not model. That is allowed here. Every table is still
 * classified for row-level security by rls-coverage.test.ts, which fails when a new table is not.
 */
type DmmfField = {
  name: string;
  dbName?: string | null;
  kind: string;
  type: string;
  isRequired: boolean;
  isList: boolean;
  nativeType?: [string, string[]] | null;
  relationFromFields?: string[];
  relationToFields?: string[];
  relationOnDelete?: string;
  isUpdatedAt: boolean;
};
type DmmfModel = { name: string; dbName: string | null; fields: DmmfField[] };
type DmmfEnum = { name: string; dbName?: string | null; values: { name: string; dbName?: string | null }[] };

const SCHEMA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../prisma/schema.prisma");
let models: DmmfModel[];
let enums: DmmfEnum[];
let c: pg.Client;

const SCALAR_PG: Record<string, string> = {
  String: "text",
  Int: "integer",
  BigInt: "bigint",
  Boolean: "boolean",
  DateTime: "timestamp without time zone",
  Json: "jsonb",
  Bytes: "bytea",
  Float: "double precision",
  Decimal: "numeric",
};
const NATIVE_PG: Record<string, string> = {
  Uuid: "uuid",
  Citext: "citext",
  Inet: "inet",
  Timestamptz: "timestamp with time zone",
  Text: "text",
  VarChar: "character varying",
  Char: "character",
  SmallInt: "smallint",
};
const ON_DELETE: Record<string, string> = { Cascade: "c", Restrict: "r", SetNull: "n", NoAction: "a", SetDefault: "d" };

beforeAll(async () => {
  const dmmf = await internals.getDMMF({ datamodel: await readFile(SCHEMA, "utf8") });
  models = dmmf.datamodel.models as unknown as DmmfModel[];
  enums = dmmf.datamodel.enums as unknown as DmmfEnum[];
  c = new pg.Client({ connectionString: requireEnv("DATABASE_MIGRATION_URL") });
  await c.connect();
});
afterAll(async () => {
  await c?.end();
});

const tableOf = (m: DmmfModel) => m.dbName ?? m.name;
const colOf = (f: DmmfField) => f.dbName ?? f.name;
const enumDbName = (name: string) => enums.find((e) => e.name === name)?.dbName ?? name;

describe("schema.prisma <-> migrations drift", () => {
  it("every model has a table", async () => {
    const { rows } = await c.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
    );
    const tables = new Set(rows.map((r) => r.tablename));
    expect(models.map(tableOf).filter((t) => !tables.has(t))).toEqual([]);
  });

  it("every modelled column exists with the same type and nullability", async () => {
    const problems: string[] = [];
    for (const m of models) {
      const { rows } = await c.query<{ column_name: string; data_type: string; udt_name: string; is_nullable: string }>(
        `SELECT column_name, data_type, udt_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [tableOf(m)],
      );
      const db = new Map(rows.map((r) => [r.column_name, r]));
      const scalars = m.fields.filter((f) => f.kind === "scalar" || f.kind === "enum");
      for (const f of scalars) {
        const col = db.get(colOf(f));
        if (!col) {
          problems.push(`${tableOf(m)}.${colOf(f)}: missing column`);
          continue;
        }
        const expected = f.isList
          ? "ARRAY"
          : f.kind === "enum" ? "USER-DEFINED" : f.nativeType ? NATIVE_PG[f.nativeType[0]] : SCALAR_PG[f.type];
        const actual = col.data_type === "USER-DEFINED" && f.kind !== "enum" ? col.udt_name : col.data_type;
        if (expected !== actual) problems.push(`${tableOf(m)}.${colOf(f)}: type ${actual}, schema expects ${expected}`);
        if (f.kind === "enum" && col.udt_name !== enumDbName(f.type))
          problems.push(`${tableOf(m)}.${colOf(f)}: enum ${col.udt_name} != ${enumDbName(f.type)}`);
        if ((col.is_nullable === "NO") !== f.isRequired)
          problems.push(`${tableOf(m)}.${colOf(f)}: nullability mismatch`);
      }
      // Columns added later by plain-SQL migrations are not in schema.prisma; the Prisma client simply does not see them.
    }
    expect(problems).toEqual([]);
  });

  it("enum types have exactly the modelled values, in order", async () => {
    for (const e of enums) {
      const { rows } = await c.query<{ v: string }>(
        `SELECT e.enumlabel AS v FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 ORDER BY e.enumsortorder`,
        [e.dbName ?? e.name],
      );
      expect(
        rows.map((r) => r.v),
        e.name,
      ).toEqual(e.values.map((v) => v.dbName ?? v.name));
    }
  });

  it("every modelled relation has a matching foreign key with the same ON DELETE behaviour", async () => {
    const { rows } = await c.query<{ tbl: string; cols: string[]; ref: string; refcols: string[]; del: string }>(`
      SELECT tc.relname AS tbl, rc.relname AS ref, con.confdeltype AS del,
             array(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY o)::text[] AS cols,
             array(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY o)::text[] AS refcols
      FROM pg_constraint con JOIN pg_class tc ON tc.oid = con.conrelid JOIN pg_class rc ON rc.oid = con.confrelid
      JOIN pg_namespace n ON n.oid = tc.relnamespace WHERE con.contype = 'f' AND n.nspname = 'public'`);
    const key = (t: string, cols: string[], ref: string, refcols: string[]) =>
      `${t}(${cols.join(",")})->${ref}(${refcols.join(",")})`;
    const dbFks = new Map(rows.map((r) => [key(r.tbl, r.cols, r.ref, r.refcols), r.del]));
    const expected = new Map<string, string>();
    for (const m of models) {
      for (const f of m.fields.filter((x) => x.kind === "object" && x.relationFromFields?.length)) {
        const target = models.find((x) => x.name === f.type)!;
        const fromCols = f.relationFromFields!.map((n) => colOf(m.fields.find((x) => x.name === n)!));
        const toCols = f.relationToFields!.map((n) => colOf(target.fields.find((x) => x.name === n)!));
        // Prisma defaults: Restrict for required relations, SetNull for optional ones.
        const optional = f.relationFromFields!.some((n) => !m.fields.find((x) => x.name === n)!.isRequired);
        const onDelete = f.relationOnDelete ?? (optional ? "SetNull" : "Restrict");
        expected.set(key(tableOf(m), fromCols, tableOf(target), toCols), ON_DELETE[onDelete]!);
      }
    }
    const problems: string[] = [];
    for (const [k, del] of expected) {
      if (!dbFks.has(k)) problems.push(`${k}: missing in the database`);
      else if (dbFks.get(k) !== del) problems.push(`${k}: ON DELETE ${dbFks.get(k)}, schema expects ${del}`);
    }
    expect(problems).toEqual([]);
  });
});
