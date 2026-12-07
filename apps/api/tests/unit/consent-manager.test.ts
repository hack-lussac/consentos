import { describe, expect, it } from "vitest";
import { cmDecisions, cmEventSchema, cmRetryAt, cmSign, cmVerify } from "../../src/modules/dpdp/consent-manager.service.js";

const secret = "cm_test_secret";
const now = Date.parse("2026-12-07T10:00:00Z");
const ts = String(Math.floor(now / 1000));

describe("Consent Manager signatures", () => {
  const body = '{"id":"e1"}';
  it("accepts a correct signature inside the clock window", () => {
    expect(cmVerify(secret, ts, cmSign(secret, ts, body), body, now)).toBe(true);
    expect(cmVerify(secret, ts, cmSign(secret, ts, body), body, now + 299_000)).toBe(true);
  });
  it("refuses a changed body, a wrong secret, an old timestamp or a malformed header", () => {
    expect(cmVerify(secret, ts, cmSign(secret, ts, body), '{"id":"e2"}', now)).toBe(false);
    expect(cmVerify(secret, ts, cmSign("other", ts, body), body, now)).toBe(false);
    expect(cmVerify(secret, ts, cmSign(secret, ts, body), body, now + 301_000)).toBe(false);
    expect(cmVerify(secret, ts, "v1=zz", body, now)).toBe(false);
    expect(cmVerify(secret, undefined, cmSign(secret, ts, body), body, now)).toBe(false);
  });
  it("accepts one good signature among several", () => {
    expect(cmVerify(secret, ts, `v1=${"0".repeat(64)}, ${cmSign(secret, ts, body)}`, body, now)).toBe(true);
  });
});

describe("Consent Manager events", () => {
  const ev = (o: object) => cmEventSchema.parse({ id: "e1", type: "consent.updated", principal: { ref: "u1" }, ...o });
  it("maps the Consent Manager's purpose ids to your purpose keys", () => {
    const e = ev({ purposes: [{ id: "MKT-01", status: "granted" }, { id: "analytics", status: "denied" }] });
    expect(cmDecisions(e, { "MKT-01": "marketing" })).toEqual([{ purpose: "marketing", action: "grant" }, { purpose: "analytics", action: "deny" }]);
  });
  it("treats every purpose of a withdrawal as withdrawn", () => {
    const e = ev({ type: "consent.withdrawn", purposes: [{ id: "marketing", status: "granted" }] });
    expect(cmDecisions(e, {})).toEqual([{ purpose: "marketing", action: "withdraw" }]);
  });
  it("refuses a purpose that appears twice after mapping", () => {
    const e = ev({ purposes: [{ id: "A", status: "granted" }, { id: "marketing", status: "denied" }] });
    expect(() => cmDecisions(e, { A: "marketing" })).toThrow(/twice/);
  });
  it("defaults the principal kind to user and rejects unknown fields", () => {
    expect(ev({}).principal.kind).toBe("user");
    expect(cmEventSchema.safeParse({ id: "e", type: "consent.updated", principal: { ref: "u" }, extra: 1 }).success).toBe(false);
  });
});

describe("Consent Manager retries", () => {
  it("backs off exponentially up to six hours", () => {
    const t = new Date(now);
    expect(cmRetryAt(1, t).getTime() - now).toBe(60_000);
    expect(cmRetryAt(4, t).getTime() - now).toBe(8 * 60_000);
    expect(cmRetryAt(20, t).getTime() - now).toBe(360 * 60_000);
  });
});
