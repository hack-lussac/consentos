import { describe, expect, it } from "vitest";
import { canonicalJson, computeAuditHash, verifyChain, type StoredAuditRow } from "../../src/modules/audit/chain.js";
import { csvCell, sanitizeMetadata } from "../../src/modules/audit/redact.js";

const ORG = "0190f5b4-0000-7000-8000-00000000000a";
function chain(n: number): StoredAuditRow[] {
  const rows: StoredAuditRow[] = [];
  let prev: Buffer | null = null;
  for (let i = 1; i <= n; i++) {
    const base = {
      organizationId: ORG,
      seq: BigInt(i),
      actorUserId: "u1",
      actorType: "user",
      action: `a.${i}`,
      resourceType: "member",
      resourceId: `r${i}`,
      result: "success",
      requestId: `req${i}`,
      sourceIp: "203.0.113.0",
      metadata: { n: i, z: "last", a: "first" },
      createdAt: new Date(1_800_000_000_000 + i),
    };
    const hash = computeAuditHash(prev, base);
    rows.push({ ...base, prevHash: prev, hash });
    prev = hash;
  }
  return rows;
}

describe("canonicalJson", () => {
  it("sorts keys recursively and is insensitive to insertion order", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[3,{"x":2,"y":1}]},"b":1}',
    );
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
  });
  it("drops undefined, stringifies bigint, rejects non-finite numbers", () => {
    expect(canonicalJson({ a: undefined, b: 10n })).toBe('{"b":"10"}');
    expect(() => canonicalJson({ a: Infinity })).toThrow();
  });
});

describe("verifyChain", () => {
  it("accepts an intact chain", () => {
    expect(verifyChain(chain(10))).toEqual({ valid: true, checked: 10, headSeq: "10" });
    expect(verifyChain([])).toEqual({ valid: true, checked: 0, headSeq: null });
  });
  it("detects an edited field (and points at the edited row)", () => {
    const rows = chain(10);
    rows[4] = { ...rows[4]!, action: "member.removed" };
    expect(verifyChain(rows)).toMatchObject({ valid: false, brokenAtSeq: "5", reason: "hash_mismatch" });
  });
  it("detects an edited metadata value", () => {
    const rows = chain(5);
    rows[2] = { ...rows[2]!, metadata: { n: 999, z: "last", a: "first" } };
    expect(verifyChain(rows)).toMatchObject({ valid: false, brokenAtSeq: "3" });
  });
  it("detects a deleted row (sequence gap)", () => {
    const rows = chain(6);
    rows.splice(3, 1);
    expect(verifyChain(rows)).toMatchObject({ valid: false, brokenAtSeq: "5", reason: "sequence_gap" });
  });
  it("detects truncation of the beginning and a forged replacement row", () => {
    expect(verifyChain(chain(4).slice(1))).toMatchObject({ valid: false, reason: "sequence_gap" });
    const rows = chain(4);
    const forged = { ...rows[1]!, action: "forged" };
    forged.hash = computeAuditHash(rows[0]!.hash, forged); // attacker recomputes this row's hash...
    rows[1] = forged;
    expect(verifyChain(rows)).toMatchObject({ valid: false, brokenAtSeq: "3", reason: "prev_hash_mismatch" }); // ...but the next row exposes it
  });
  it("detects reordering", () => {
    const rows = chain(4);
    [rows[1], rows[2]] = [rows[2]!, rows[1]!];
    expect(verifyChain(rows).valid).toBe(false);
  });
});

describe("sanitizeMetadata", () => {
  it("drops secret-looking keys at any depth, keeps the rest", () => {
    const out = sanitizeMetadata({
      role: "dpo",
      password: "x",
      nested: { apiKey: "k", refreshToken: "t", keep: 1, totpCode: "123456" },
      Authorization: "Bearer x",
    });
    expect(out).toEqual({ role: "dpo", nested: { keep: 1 } });
  });
  it("caps strings, arrays and depth; drops non-JSON values", () => {
    const out = sanitizeMetadata({
      s: "x".repeat(500),
      arr: Array.from({ length: 100 }, (_, i) => i),
      deep: { a: { b: { c: { d: 1 } } } },
      f: () => 1,
    }) as Record<string, unknown>;
    expect((out.s as string).length).toBe(201);
    expect((out.arr as unknown[]).length).toBe(50);
    expect(out.deep).toEqual({ a: { b: { c: "[truncated]" } } });
    expect(out.f).toBeNull();
  });
});

describe("csvCell (formula injection)", () => {
  it.each([
    ['=HYPERLINK("x")', '"\'=HYPERLINK(""x"")"'],
    ["+1", "'+1"],
    ["-2", "'-2"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["plain", "plain"],
    ["a,b", '"a,b"'],
    [null, ""],
  ])("%s -> %s", (input, expected) => expect(csvCell(input)).toBe(expected));
});
