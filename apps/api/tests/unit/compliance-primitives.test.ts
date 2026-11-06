import { describe, expect, it } from "vitest";
import { calculatePrivacyRiskScore } from "../../src/modules/compliance/compliance.primitives.js";

describe("calculatePrivacyRiskScore", () => {
  it("multiplies likelihood by impact", () => {
    expect(calculatePrivacyRiskScore(3, 4)).toBe(12);
    expect(calculatePrivacyRiskScore(5, 5)).toBe(25);
  });
  it("rejects values outside the 1–5 scale", () => {
    expect(() => calculatePrivacyRiskScore(0, 2)).toThrow(RangeError);
    expect(() => calculatePrivacyRiskScore(2, 6)).toThrow(RangeError);
    expect(() => calculatePrivacyRiskScore(2.5, 3)).toThrow(RangeError);
  });
});
