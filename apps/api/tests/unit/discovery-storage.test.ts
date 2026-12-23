import { describe, expect, it } from "vitest";
import { BadRequestError } from "../../src/common/errors.js";
import { normalizeSource } from "../../src/modules/discovery/discovery.service.js";
import { isNameOnly, isReadable, normalizeEndpoint, storageFriendly, wholeRecordsOnly } from "../../src/modules/discovery/storage-scanner.js";
import { scanFile } from "../../src/modules/discovery/scanners.js";

describe("which files are read", () => {
  it("reads data files and judges the rest by name", () => {
    for (const k of ["a/x.csv", "x.TSV", "x.json", "x.ndjson", "x.jsonl"]) expect(isReadable(k)).toBe(true);
    for (const k of ["kyc/aadhaar.pdf", "x.jpg", "x.XLSX", "backup.sql", "x.parquet"]) { expect(isReadable(k)).toBe(false); expect(isNameOnly(k)).toBe(true); }
    expect(isNameOnly("notes")).toBe(false);
    expect(isNameOnly("data.csv")).toBe(false);
  });
});

describe("wholeRecordsOnly", () => {
  it("leaves a complete file alone", () => expect(wholeRecordsOnly("a,b\n1,2\n", "x.csv", false)).toBe("a,b\n1,2\n"));
  it("drops the cut last row of a CSV so it parses", () => {
    const cut = wholeRecordsOnly("name,email\nA,a@example.com\nB,b@exam", "x.csv", true);
    expect(cut).toBe("name,email\nA,a@example.com");
    expect(scanFile("x.csv", cut, 10).columns.map((c) => c.column)).toEqual(["name", "email"]);
  });
  it("closes a cut JSON list at the last whole record", () => {
    const cut = wholeRecordsOnly('[{"email":"a@example.com"},{"email":"b@example.com"},{"email":"c@exa', "x.json", true);
    expect(JSON.parse(cut)).toHaveLength(2);
  });
  it("copes with nested objects in a cut JSON list", () => {
    const cut = wholeRecordsOnly('[{"b":{"email":"a@example.com"}},{"b":{"email":"b@exa', "x.json", true);
    expect(JSON.parse(cut)).toHaveLength(1);
  });
  it("cuts line-per-record JSON at the last new line", () => expect(wholeRecordsOnly('{"a":1}\n{"a":2}\n{"a"', "x.ndjson", true)).toBe('{"a":1}\n{"a":2}'));
});

describe("endpoint", () => {
  it("accepts https and drops paths", () => expect(normalizeEndpoint("acct.r2.cloudflarestorage.com/x?y")).toBe("https://acct.r2.cloudflarestorage.com"));
  it("treats empty as the AWS default", () => expect(normalizeEndpoint("  ")).toBe(""));
  it("refuses plain http and embedded passwords", () => {
    expect(() => normalizeEndpoint("http://storage.example.com")).toThrow(BadRequestError);
    expect(() => normalizeEndpoint("https://user:pw@storage.example.com")).toThrow(BadRequestError);
  });
});

describe("normalizeSource for a bucket", () => {
  const ok = { type: "STORAGE" as const, bucket: "my-exports", accessKeyId: "AKIAEXAMPLE123", secretKey: "not-a-real-secret-value" };
  it("keeps settings apart from the credentials", () => {
    const n = normalizeSource({ ...ok, prefix: "/exports/2026", region: "ap-south-1" });
    expect(n.config).toEqual({ endpoint: "", region: "ap-south-1", bucket: "my-exports", prefix: "exports/2026", sample: 100, maxObjects: 500 });
    expect(n.secret).toEqual({ password: "not-a-real-secret-value", accessKeyId: "AKIAEXAMPLE123" });
    expect(JSON.stringify(n.config)).not.toContain("AKIA");
    expect(n.defaultName).toBe("my-exports/exports/2026");
  });
  it("uses region auto for a custom endpoint", () => expect(normalizeSource({ ...ok, endpoint: "https://s3.example.com" }).config.region).toBe("auto"));
  it("needs keys on create, both or neither on update", () => {
    expect(() => normalizeSource({ type: "STORAGE", bucket: "my-exports" })).toThrow(/access key/i);
    expect(() => normalizeSource({ type: "STORAGE", bucket: "my-exports", accessKeyId: "AKIAEXAMPLE123" })).toThrow(/both/i);
    const prev = { config: { endpoint: "", region: "us-east-1", bucket: "my-exports", prefix: "", sample: 100, maxObjects: 500 } };
    const upd = normalizeSource({ type: "STORAGE", prefix: "new" }, prev);
    expect(upd.secret).toBeNull();
    expect(upd.config).toMatchObject({ bucket: "my-exports", prefix: "new" });
  });
  it("rejects a bad bucket name and bad limits are clamped", () => {
    expect(() => normalizeSource({ ...ok, bucket: "a" })).toThrow(/bucket/i);
    expect(() => normalizeSource({ ...ok, bucket: "bad bucket!" })).toThrow(/bucket/i);
    expect(normalizeSource({ ...ok, maxObjects: 999999, sample: 9999 }).config).toMatchObject({ maxObjects: 2000, sample: 500 });
  });
});

describe("storageFriendly", () => {
  it("explains common failures without leaking details", () => {
    expect(storageFriendly({ name: "NoSuchBucket" })).toContain("bucket");
    expect(storageFriendly({ name: "InvalidAccessKeyId" })).toContain("access key");
    expect(storageFriendly({ name: "SignatureDoesNotMatch" })).toContain("secret key");
    expect(storageFriendly({ $metadata: { httpStatusCode: 403 } })).toContain("read-only");
    expect(storageFriendly(new Error("boom with AKIAEXAMPLE123"))).not.toContain("AKIA");
  });
});
