import { describe, expect, it } from "vitest";
import { consentCheckBody } from "../../src/modules/integrations/consent-check.routes.js";

describe("consent check request", () => {
  it("accepts 1 to 50 people and 1 to 20 purposes, and defaults the kind of ID to user", () => {
    const ok = consentCheckBody.parse({ subjects: [{ subjectRef: "cust-1" }], purposes: ["analytics"] });
    expect(ok.subjects[0]!.subjectKind).toBe("user");
    expect(consentCheckBody.safeParse({ subjects: Array.from({ length: 50 }, (_, i) => ({ subjectRef: `c${i}` })), purposes: ["a"] }).success).toBe(true);
  });
  it("refuses empty lists, too many people, too many purposes and unknown fields", () => {
    const one = [{ subjectRef: "x" }];
    expect(consentCheckBody.safeParse({ subjects: [], purposes: ["a"] }).success).toBe(false);
    expect(consentCheckBody.safeParse({ subjects: one, purposes: [] }).success).toBe(false);
    expect(consentCheckBody.safeParse({ subjects: Array.from({ length: 51 }, (_, i) => ({ subjectRef: `c${i}` })), purposes: ["a"] }).success).toBe(false);
    expect(consentCheckBody.safeParse({ subjects: one, purposes: Array.from({ length: 21 }, (_, i) => `p${i}`) }).success).toBe(false);
    expect(consentCheckBody.safeParse({ subjects: one, purposes: ["a"], extra: 1 }).success).toBe(false);
  });
});
