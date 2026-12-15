import { describe, expect, it } from "vitest";
import { gapsOf, periodOf } from "../../src/modules/auditpack/auditpack.service.js";

const empty = {
  organization: "Acme", generatedAt: "", generatedBy: null, period: { key: "12m", from: "", to: "", months: 12 }, readiness: null, consent: null, requests: null, breaches: null, dataList: null, guardians: null,
  vendors: null, discovery: null, training: null, auditTrail: { entries: 0, firstAt: null, lastAt: null, intact: true, checked: 0, brokenAtSeq: null },
};

describe("audit pack", () => {
  it("covers the chosen number of months", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    expect(periodOf("3m", now).from.toISOString().slice(0, 10)).toBe("2026-09-15");
    expect(periodOf("12m", now).from.toISOString().slice(0, 10)).toBe("2025-12-15");
  });
  it("raises nothing when sections are missing or clean", () => {
    expect(gapsOf(empty)).toEqual([]);
  });
  it("puts the serious problems first", () => {
    const g = gapsOf({ ...empty, auditTrail: { ...empty.auditTrail, intact: false, brokenAtSeq: "12" },
      requests: { total: 5, completed: 2, open: 3, overdue: 2, avgDays: 4, onTimePercent: 50, byType: [] },
      vendors: { total: 3, noAgreement: 1, expiring: 0, notReviewed: 2, overseas: 0 },
      training: { items: 2, assigned: 10, done: 5, overdue: 1, percent: 50 } });
    expect(g[0]!.area).toBe("Activity log");
    expect(g.filter((x) => x.level === "HIGH").length).toBe(3);
    expect(g.at(-1)!.level).toBe("MEDIUM");
    expect(g.some((x) => x.area === "Training")).toBe(true);
  });
  it("does not flag an unchecked trail as broken", () => {
    expect(gapsOf({ ...empty, auditTrail: { ...empty.auditTrail, intact: null } })).toEqual([]);
  });
});
