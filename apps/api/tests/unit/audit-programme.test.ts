import { describe, expect, it } from "vitest";
import { awaitsCheck, canMove, isOverdue, moveProblem, summarise, type FindingLike } from "../../src/modules/auditpack/audit-programme.js";

const now = new Date("2026-12-23T00:00:00Z");
const day = (n: number) => new Date(now.getTime() + n * 86_400_000);
const f = (o: Partial<FindingLike>): FindingLike => ({ status: "OPEN", dueAt: null, fixedAt: null, severity: "MEDIUM", ...o });

describe("audit finding rules", () => {
  it("follows open, in progress, fixed, verified", () => {
    expect(canMove("OPEN", "IN_PROGRESS")).toBe(true);
    expect(canMove("FIXED", "VERIFIED")).toBe(true);
    expect(canMove("OPEN", "VERIFIED")).toBe(false);
    expect(canMove("VERIFIED", "OPEN")).toBe(false);
    expect(canMove("WAIVED", "OPEN")).toBe(true);
  });
  it("needs a corrective action to fix, a check to verify and a reason to waive", () => {
    expect(moveProblem("OPEN", "FIXED", { correctiveAction: "short" })).toMatch(/corrective action/);
    expect(moveProblem("OPEN", "FIXED", { correctiveAction: "Rotated the keys and removed access." })).toBeNull();
    expect(moveProblem("FIXED", "VERIFIED", { verificationNote: " " })).toMatch(/checked/);
    expect(moveProblem("FIXED", "VERIFIED", { verificationNote: "Re-ran the scan, no hits." })).toBeNull();
    expect(moveProblem("OPEN", "WAIVED", {})).toMatch(/waived/);
  });
  it("explains why a verified finding cannot be reopened", () => {
    expect(moveProblem("VERIFIED", "OPEN", {})).toMatch(/closed/);
    expect(moveProblem("OPEN", "VERIFIED", { verificationNote: "Checked it carefully." })).toMatch(/cannot go/);
  });
  it("flags overdue findings and fixes nobody checked", () => {
    expect(isOverdue(f({ dueAt: day(-1) }), now)).toBe(true);
    expect(isOverdue(f({ dueAt: day(1) }), now)).toBe(false);
    expect(isOverdue(f({ status: "FIXED", dueAt: day(-5) }), now)).toBe(false);
    expect(awaitsCheck(f({ status: "FIXED", fixedAt: day(-15) }), now)).toBe(true);
    expect(awaitsCheck(f({ status: "FIXED", fixedAt: day(-3) }), now)).toBe(false);
  });
  it("summarises the programme", () => {
    const s = summarise([f({ severity: "HIGH", dueAt: day(-2) }), f({ status: "IN_PROGRESS" }), f({ status: "FIXED", fixedAt: day(-20) }), f({ status: "VERIFIED" }), f({ status: "WAIVED" })], now);
    expect(s).toEqual({ total: 5, open: 1, inProgress: 1, fixed: 1, verified: 1, waived: 1, overdue: 1, awaitingCheck: 1, highOpen: 1 });
  });
});
