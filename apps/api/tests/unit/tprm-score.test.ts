import { describe, expect, it } from "vitest";
import { approvalStepsFor, levelOf, tprmScore, type ScoreInput } from "../../src/modules/vendors/tprm.score.js";

const base: ScoreInput = { status: "ACTIVE", criticality: "MEDIUM", country: "India", dataTypes: [], role: "PROCESSOR", agreementStatus: "SIGNED", securityReview: "PASSED", findings: [], contracts: [], subprocessors: [], reviewOverdue: false };
const dpa = { kind: "DPA", status: "ACTIVE", expired: false, hasDataClause: true, hasAuditRight: true, breachNoticeHours: 24 };

describe("vendor risk score", () => {
  it("explains every point and the points add up", () => {
    const r = tprmScore({ ...base, criticality: "CRITICAL", country: "United States", dataTypes: ["health records"], agreementStatus: "NONE", securityReview: "ISSUES",
      findings: [{ severity: "HIGH", status: "OPEN", overdue: true }, { severity: "LOW", status: "CLOSED", overdue: false }], subprocessors: [{ status: "PENDING", country: "Ireland" }] });
    expect(r.factors.reduce((s, f) => s + f.points, 0)).toBe(r.score);
    expect(r.inherent + r.gaps).toBe(r.score);
    expect(r.factors.map((f) => f.label).join("|")).toMatch(/sensitive personal data.*No signed data processing agreement.*open high finding.*past the target date.*waiting for your approval/s);
    expect(r.level).toBe("CRITICAL");
  });
  it("same facts always give the same score, and closed findings add nothing", () => {
    const a = tprmScore({ ...base, contracts: [dpa], findings: [{ severity: "CRITICAL", status: "CLOSED", overdue: false }] });
    expect(a).toEqual(tprmScore({ ...base, contracts: [dpa], findings: [{ severity: "CRITICAL", status: "CLOSED", overdue: false }] }));
    expect(a.gaps).toBe(0);
    expect(a.level).toBe("LOW");
  });
  it("rewards a proper DPA and penalises a weak one", () => {
    const good = tprmScore({ ...base, contracts: [dpa] });
    const weak = tprmScore({ ...base, contracts: [{ ...dpa, hasDataClause: false, hasAuditRight: false, breachNoticeHours: 96 }] });
    expect(weak.gaps).toBeGreaterThan(good.gaps);
    expect(weak.factors.some((f) => /72-hour/.test(f.label))).toBe(true);
    expect(tprmScore({ ...base, contracts: [{ ...dpa, breachNoticeHours: null }] }).factors.some((f) => /no breach notice time/.test(f.label))).toBe(true);
  });
  it("an expired contract and a missing DPA both count; a recipient needs no DPA", () => {
    expect(tprmScore({ ...base, agreementStatus: "NONE" }).factors.some((f) => /No signed data processing/.test(f.label))).toBe(true);
    expect(tprmScore({ ...base, role: "RECIPIENT", agreementStatus: "NONE" }).factors.some((f) => /No signed data processing/.test(f.label))).toBe(false);
    expect(tprmScore({ ...base, contracts: [{ ...dpa, expired: true }] }).factors.some((f) => /has expired/.test(f.label))).toBe(true);
  });
  it("caps repeated findings so one noisy vendor does not hide the rest, and offboarded vendors score zero", () => {
    const many = tprmScore({ ...base, findings: Array.from({ length: 10 }, () => ({ severity: "HIGH", status: "OPEN", overdue: false })) });
    expect(many.factors.find((f) => /open high/.test(f.label))!.points).toBe(15);
    expect(tprmScore({ ...base, status: "OFFBOARDED", criticality: "CRITICAL" }).score).toBe(0);
  });
  it("bands the score", () => { expect([levelOf(0), levelOf(8), levelOf(16), levelOf(26)]).toEqual(["LOW", "MEDIUM", "HIGH", "CRITICAL"]); });
});

describe("approval steps", () => {
  it("asks for more sign-offs the more critical the vendor is", () => {
    expect(approvalStepsFor("LOW", false)).toEqual(["BUSINESS"]);
    expect(approvalStepsFor("MEDIUM", true)).toEqual(["BUSINESS", "PRIVACY", "SECURITY"]);
    expect(approvalStepsFor("HIGH", false)).toEqual(["BUSINESS", "SECURITY", "PROCUREMENT"]);
    expect(approvalStepsFor("CRITICAL", true)).toEqual(["BUSINESS", "PRIVACY", "SECURITY", "COMPLIANCE", "PROCUREMENT"]);
  });
});
