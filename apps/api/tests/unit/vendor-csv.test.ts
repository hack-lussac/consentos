import { describe, expect, it } from "vitest";
import { parseCsv, parseVendorCsv, VENDOR_CSV_TEMPLATE } from "../../src/modules/vendors/vendor-csv.js";

describe("parseCsv", () => {
  it("handles quotes, commas inside quotes, doubled quotes, CRLF, a BOM and blank lines", () => {
    const t = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n1,2');
    expect(t).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["1", "2"]]);
  });
  it("keeps a newline inside a quoted cell", () => {
    expect(parseCsv('a\n"l1\nl2"')).toEqual([["a"], ["l1\nl2"]]);
  });
});

describe("parseVendorCsv", () => {
  it("reads the template that ships with the app", () => {
    const p = parseVendorCsv(VENDOR_CSV_TEMPLATE);
    expect(p.problems).toEqual([]);
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]!.input).toMatchObject({ name: "Example Payments Ltd", role: "PROCESSOR", agreementStatus: "SIGNED", securityReview: "PASSED", dataTypes: ["Name", "Email", "Payment details"] });
  });
  it("reads the app's own export headings", () => {
    const p = parseVendorCsv("Vendor,Role,Service,Country,Personal data,Agreement,Signed,Ends,Security review\r\nAcme,Recipient,Mail,India,Email,Signed,2026-01-31,2027-01-30,Problems found");
    expect(p.rows[0]!.input).toMatchObject({ role: "RECIPIENT", agreementSignedAt: "2026-01-31", agreementExpiresAt: "2027-01-30", securityReview: "ISSUES" });
  });
  it("needs a Vendor column", () => {
    expect(parseVendorCsv("Foo,Bar\n1,2").problems[0]!.message).toMatch(/Vendor/);
  });
  it("reports bad rows with their line number and keeps good ones", () => {
    const p = parseVendorCsv("Vendor,Role,Ends\nA,Wizard,31/12/2026\n,Processor,\nB,,");
    expect(p.rows.map((r) => r.input.name)).toEqual(["A", "B"]);
    expect(p.problems.map((x) => x.line).sort()).toEqual([2, 2, 3]);
  });
  it("lists columns it does not know", () => {
    expect(parseVendorCsv("Vendor,Favourite colour\nA,red").unknownColumns).toEqual(["Favourite colour"]);
  });
  it("stops at the row limit and says so", () => {
    const body = Array.from({ length: 205 }, (_, i) => `V${i}`).join("\n");
    const p = parseVendorCsv(`Vendor\n${body}`);
    expect(p.rows).toHaveLength(200);
    expect(p.problems.some((x) => /first 200/.test(x.message))).toBe(true);
  });
  it("does not run spreadsheet formulas into other fields", () => {
    expect(parseVendorCsv("Vendor\n=HYPERLINK(1)").rows[0]!.input.name).toBe("=HYPERLINK(1)");
  });
});
