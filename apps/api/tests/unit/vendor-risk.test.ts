import { describe, expect, it } from "vitest";
import { riskOf } from "../../src/modules/vendors/vendor.service.js";

const base = { status: "ACTIVE", role: "PROCESSOR", country: "IN", dataTypes: ["Email"], agreementStatus: "SIGNED", agreementExpiresAt: null, securityReview: "PASSED", nextReviewAt: null };
const now = new Date("2026-12-15T00:00:00Z");

describe("vendor risk", () => {
  it("is low when everything is in place", () => expect(riskOf(base, now).level).toBe("LOW"));
  it("is high with no agreement, no security review, sensitive data abroad", () => {
    const r = riskOf({ ...base, agreementStatus: "NONE", securityReview: "NOT_DONE", country: "US", dataTypes: ["Health records"] }, now);
    expect(r.level).toBe("HIGH");
    expect(r.issues.join(" ")).toMatch(/No data processing agreement/);
  });
  it("flags an agreement that ended or ends soon", () => {
    expect(riskOf({ ...base, agreementExpiresAt: "2026-12-01" }, now).issues).toContain("Agreement has expired");
    expect(riskOf({ ...base, agreementExpiresAt: "2026-12-30" }, now).issues[0]).toMatch(/ends in 15 days/);
  });
  it("does not require an agreement from a recipient, and ignores stopped vendors", () => {
    expect(riskOf({ ...base, role: "RECIPIENT", agreementStatus: "NONE" }, now).issues).toEqual([]);
    expect(riskOf({ ...base, status: "OFFBOARDED", agreementStatus: "NONE" }, now).level).toBe("LOW");
  });
  it("flags a late yearly review", () => expect(riskOf({ ...base, nextReviewAt: "2026-11-01" }, now).issues).toContain("Yearly review is overdue"));
});
