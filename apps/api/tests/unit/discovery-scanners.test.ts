import { describe, expect, it } from "vitest";
import { classifyAll } from "../../src/modules/discovery/classifier.js";
import { parseConnectionString, normalizeSource } from "../../src/modules/discovery/discovery.service.js";
import { parseDelimited, parseSchemaText, readForms, scanFile, scanPlatform } from "../../src/modules/discovery/scanners.js";

const codes = (cols: Parameters<typeof classifyAll>[0]) => classifyAll(cols).map((f) => `${f.column}:${f.code}`).sort();

describe("files", () => {
  it("reads CSV with quotes, semicolons and a byte-order mark", () => {
    const r = parseDelimited('﻿name;note\n"Asha; K";"said ""hi"""\nRavi;x\n');
    expect(r.header).toEqual(["name", "note"]);
    expect(r.rows).toEqual([["Asha; K", 'said "hi"'], ["Ravi", "x"]]);
  });
  it("scans a CSV and nested JSON", () => {
    const csv = scanFile("leads.csv", "Email ID,Contact No,total\na@b.in,9876543210,5\n", 100);
    expect(codes(csv.columns)).toEqual(["Contact No:PHONE", "Email ID:EMAIL"]);
    const json = scanFile("x.json", JSON.stringify({ users: [{ profile: { email: "a@b.in" }, phones: ["9876500000"] }] }), 100);
    expect(codes(json.columns)).toEqual(["phones[]:PHONE", "profile.email:EMAIL"]);
    expect(() => scanFile("bad.json", "{oops", 10)).toThrow();
  });
  it("reads names only when sampling is off", () => {
    const r = scanFile("a.csv", "email\na@b.in\n", 0);
    expect(r.columns[0]!.values).toBeNull();
  });
});

describe("pasted column lists", () => {
  it("reads CREATE TABLE from MySQL and Postgres", () => {
    const r = parseSchemaText("CREATE TABLE `students` (\n `id` int,\n `dob` date,\n `phone` varchar(15),\n PRIMARY KEY (`id`)\n) ENGINE=InnoDB;\nCREATE TABLE IF NOT EXISTS public.fees (amount numeric(10,2), receipt varchar(5));");
    expect(r.stats.tables).toBe(2);
    expect(r.columns.map((c) => `${c.table}.${c.column}`)).toEqual(["students.id", "students.dob", "students.phone", "public.fees.amount", "public.fees.receipt"]);
    expect(codes(r.columns)).toEqual(["dob:DOB", "phone:PHONE"]);
  });
  it("reads information_schema exports and dotted lines", () => {
    expect(parseSchemaText("table_name,column_name,data_type\nusers,email,text\nusers,created_at,timestamp").columns.length).toBe(2);
    expect(parseSchemaText("users.email\nusers.mobile varchar").columns.map((c) => c.column)).toEqual(["email", "mobile"]);
    expect(parseSchemaText("email, mobile, city").columns.length).toBe(3);
  });
});

describe("website forms", () => {
  const html = `<a href="/privacy">Privacy</a><a href="/contact-us">Contact</a><a href="https://other.com/contact">x</a>
    <form action="/send"><label for="n">Your name</label><input id="n" name="fullname"><input type="email" name="u1"><input type="tel" name="u2" autocomplete="tel">
    <input type="password" name="pw"><input type="hidden" name="csrf"><input type="checkbox" name="agree"> I agree to the privacy terms<textarea name="msg"></textarea></form>
    <form><input name="aadhaar_number"></form>`;
  it("finds fields, consent and same-site links", () => {
    const p = readForms(html, "https://shop.example.in/");
    expect(p.hasPrivacyLink).toBe(true);
    expect(p.links).toEqual(["https://shop.example.in/contact-us"]);
    expect(p.forms.length).toBe(2);
    expect(p.forms[0]!.hasConsent).toBe(true);
    expect(p.forms[1]!.hasConsent).toBe(false);
    const f1 = classifyAll(p.forms[0]!.fields.map((x) => ({ ...x.input, table: "f" }))).map((f) => f.code).sort();
    expect(f1).toEqual(["EMAIL", "NAME", "PASSWORD", "PHONE"]);
    expect(classifyAll(p.forms[1]!.fields.map((x) => ({ ...x.input, table: "g" })))[0]!.code).toBe("AADHAAR");
  });
});

describe("connected systems and connection strings", () => {
  it("lists standard fields", () => {
    expect(codes(scanPlatform("hubspot").columns)).toContain("email:EMAIL");
    expect(() => scanPlatform("nope")).toThrow();
  });
  it("parses connection strings and checks details", () => {
    expect(parseConnectionString("postgres://u:p%40ss@db.example.com:6543/shop?sslmode=disable")).toMatchObject({ host: "db.example.com", port: 6543, database: "shop", user: "u", password: "p@ss", ssl: "off" });
    expect(() => parseConnectionString("mysql://a@b/c")).toThrow(/PostgreSQL/);
    expect(() => normalizeSource({ type: "POSTGRES", connectionString: "postgres://u@h/d" })).toThrow(/password/);
    expect(() => normalizeSource({ type: "WEBSITE", urls: [] })).toThrow();
    expect(normalizeSource({ type: "WEBSITE", urls: ["example.com/contact/"] }).config.urls).toEqual(["https://example.com/contact"]);
  });
});
