import { describe, expect, it } from "vitest";
import { ageOf, classifyAll, classifyColumn, isAadhaar, isCard, isPan, luhn, maskValue, nameType, normalizeName, verhoeff } from "../../src/modules/discovery/classifier.js";

const NOW = new Date("2026-12-13T00:00:00Z");
const cls = (column: string, values?: string[], table = "customers", dataType?: string) => classifyColumn({ table, column, values, dataType }, new Map(), NOW);

describe("checksums and formats", () => {
  it("validates Aadhaar with the Verhoeff checksum", () => {
    expect(verhoeff("2363")).toBe(true);
    expect(verhoeff("2364")).toBe(false);
    expect(isAadhaar("2345 6789 0124")).toBe(true);
    expect(isAadhaar("234567890123")).toBe(false);
    expect(isAadhaar("0123 4567 8901")).toBe(false);
  });
  it("validates cards with Luhn and issuer prefixes", () => {
    expect(luhn("4111111111111111")).toBe(true);
    expect(isCard("4111 1111 1111 1111")).toBe(true);
    expect(isCard("4111 1111 1111 1112")).toBe(false);
    expect(isCard("5555555555554444")).toBe(true);
  });
  it("validates PAN and reads ages", () => {
    expect(isPan("ABCPE1234F")).toBe(true);
    expect(isPan("ABCZE1234F")).toBe(false);
    expect(ageOf("2010-12-14", NOW)).toBe(15);
    expect(ageOf("14/12/2008", NOW)).toBe(17);
    expect(ageOf("1990-01-01", NOW)).toBe(36);
    expect(ageOf("not a date")).toBeNull();
  });
});

describe("column names", () => {
  it("splits camel case and separators", () => {
    expect(normalizeName("customerEmailAddr")).toBe("customer email addr");
    expect(normalizeName("Customer-Email_Addr")).toBe("customer email addr");
    expect(normalizeName("HTTPStatus")).toBe("http status");
  });
  it("recognises common personal data names", () => {
    for (const [c, code] of [["email", "EMAIL"], ["EmailAddress", "EMAIL"], ["mobile_no", "PHONE"], ["aadhaar_number", "AADHAAR"], ["pan_card", "PAN"], ["date_of_birth", "DOB"],
      ["card_number", "CARD"], ["ip_address", "IP_ADDRESS"], ["billing_address", "ADDRESS"], ["first_name", "NAME"], ["diagnosis", "HEALTH"], ["religion", "RELIGION"], ["password_hash", "PASSWORD"]] as const) {
      expect(nameType(c, "x")?.type.code, c).toBe(code);
    }
  });
  it("is not fooled by flags, ids and other words", () => {
    for (const c of ["email_verified", "is_phone_set", "email_template", "id", "created_at", "product_name", "ip_allowlist_count", "mail_queue", "consent_status"]) expect(nameType(c, "orders")?.type.code ?? null, c).toBeNull();
    expect(nameType("name", "orders")).toBeNull();
    expect(nameType("name", "customers")?.type.code).toBe("NAME");
    expect(nameType("email_address", "x")?.type.code).toBe("EMAIL");
  });
  it("uses the organization's own words", () => {
    expect(nameType("guardian_phone", "x", new Map([["guardian phone", "PHONE"]]))?.keyword).toBe(true);
    expect(nameType("scan_copy", "x", new Map([["scan copy", "AADHAAR"]]))?.type.code).toBe("AADHAAR");
  });
});

describe("columns", () => {
  it("is certain when the name and the values agree", () => {
    const d = cls("email", ["asha@example.com", "ravi.k@mail.co.in", "x@y.in"])!;
    expect(d.code).toBe("EMAIL");
    expect(d.basis).toBe("BOTH");
    expect(d.confidence).toBeGreaterThanOrEqual(95);
    expect(d.samples.every((s) => !s.includes("asha@example"))).toBe(true);
  });
  it("finds Aadhaar and card numbers from values alone, whatever the column is called", () => {
    const a = cls("ref_no", ["2345 6789 0124", "2345 6789 0124"])!;
    expect(a.code).toBe("AADHAAR");
    expect(a.sensitivity).toBe("CRITICAL");
    expect(a.notes.join(" ")).toMatch(/full 12-digit Aadhaar/);
    expect(a.samples[0]).toBe("XXXX XXXX 0124");
    const c = cls("data1", ["4111111111111111", "5555555555554444"])!;
    expect(c.code).toBe("CARD");
    expect(c.samples[0]).toBe("**** **** **** 1111");
  });
  it("does not call ordinary numbers personal data", () => {
    expect(cls("order_total", ["1200", "450", "99"])).toBeNull();
    expect(cls("transaction_ref", ["384726195038", "129384756201", "998877665544"])).toBeNull();
    expect(cls("created_at", ["2026-01-01"])).toBeNull();
  });
  it("lowers confidence when the name says email but the values do not", () => {
    const d = cls("email", ["n/a", "none", "-", "unknown"])!;
    expect(d.code).toBe("EMAIL");
    expect(d.confidence).toBe(40);
    expect(d.notes.join(" ")).toMatch(/none of the 4 sampled values/);
  });
  it("finds names-only columns when no values were read", () => {
    const d = cls("mobile_number")!;
    expect(d.code).toBe("PHONE");
    expect(d.basis).toBe("NAME");
    expect(d.sampled).toBe(0);
  });
  it("flags passwords stored in plain text and accepts hashes", () => {
    const plain = cls("password", ["hunter2", "Summer2024!"])!;
    expect(plain.sensitivity).toBe("CRITICAL");
    expect(plain.notes.join(" ")).toMatch(/plain text/);
    const hashed = cls("password", ["$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ0123", "$argon2id$v=19$m=65536,t=3,p=4$abc$def"])!;
    expect(hashed.sensitivity).toBe("LOW");
  });
  it("detects children from birth dates", () => {
    const d = cls("dob", ["2012-05-01", "1990-02-02", "2015-07-07"])!;
    expect(d.code).toBe("DOB");
    expect(d.sensitivity).toBe("HIGH");
    expect(d.notes.join(" ")).toMatch(/2 of 3 sampled people are under 18/);
  });
  it("finds personal data hidden in free text", () => {
    const d = cls("notes", ["call back on 98765 43210 tomorrow", "pan is ABCPE1234F", "nothing here", "mail me asha@example.com"], "tickets", "text")!;
    expect(d.embedded).toBe(true);
    expect(["PAN", "EMAIL", "PHONE"]).toContain(d.code);
    expect(d.notes.join(" ")).toMatch(/free text/);
    expect(cls("notes", ["all good", "thanks"], "tickets", "text")).toBeNull();
  });
  it("warns about logs and backups", () => {
    const d = cls("email", ["a@b.in"], "users_backup_2024")!;
    expect(d.notes.join(" ")).toMatch(/log, backup or temporary/);
  });
  it("masks values", () => {
    expect(maskValue("EMAIL", "asha.k@example.com")).toBe("a***@e***.com");
    expect(maskValue("NAME", "Asha Kumar")).toBe("A*** K****");
    expect(maskValue("PHONE", "9876543210")).toBe("9*******10");
    expect(maskValue("PASSWORD", "x")).toBe("••••••");
  });
  it("classifies many columns at once and drops weak guesses", () => {
    const found = classifyAll([
      { table: "users", column: "email", values: ["a@b.in"] }, { table: "users", column: "id" }, { table: "users", column: "phone" }, { table: "orders", column: "total", values: ["10"] },
    ], new Map(), NOW);
    expect(found.map((f) => f.column).sort()).toEqual(["email", "phone"]);
  });
});
