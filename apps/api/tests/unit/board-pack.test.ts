import { describe, expect, it } from "vitest";
import type { Pack } from "../../src/modules/auditpack/auditpack.service.js";
import { boardPackPdf, type BoardData } from "../../src/modules/auditpack/board-pack.js";

const pack = (o: Partial<Pack> = {}): Pack => ({
  organization: "Acme भारत Pvt Ltd", generatedAt: "2026-12-23T10:00:00.000Z", generatedBy: "Alice", period: { key: "12m", from: "2025-12-23T00:00:00.000Z", to: "2026-12-23T00:00:00.000Z", months: 12 },
  readiness: { score: 82, passing: 30, warnings: 4, failing: 2, asOf: "2026-12-22", trend: [{ day: "2026-10", score: 70 }, { day: "2026-11", score: 78 }, { day: "2026-12", score: 82 }] },
  consent: { websites: 2, granted: 100, denied: 20, withdrawn: 5, people: 80 },
  requests: { total: 12, completed: 10, open: 2, overdue: 1, avgDays: 6, onTimePercent: 90, byType: [] },
  breaches: { total: 1, reportable: 1, open: 1, closed: 0, withoutReview: 0 },
  dataList: { activities: 14, reviewOverdue: 2, withoutRetention: 1, dpias: 3, dpiasApproved: 2, dpiasOpen: 1 },
  guardians: null, vendors: { total: 9, noAgreement: 2, expiring: 1, notReviewed: 3, overseas: 2 },
  discovery: { sources: 3, openFindings: 20, serious: 4, tasksOpen: 5, tasksOverdue: 1, tasksDone: 9, lastScanAt: null },
  training: { items: 4, assigned: 20, done: 15, overdue: 2, percent: 75 },
  auditTrail: { entries: 5000, firstAt: null, lastAt: null, intact: true, checked: 5000, brokenAtSeq: null },
  gaps: [{ area: "Breaches", level: "HIGH", text: "1 breach is still open." }, { area: "Vendors", level: "MEDIUM", text: "3 vendors have not had a security check." }],
  ...o,
});
const full = (): BoardData => ({
  pack: pack(),
  risks: { open: 6, high: 2, medium: 3, low: 1, accepted: 1, reviewsOverdue: 1, top: [{ title: "Vendor laptop theft", score: 20, status: "OPEN", owner: "Ravi", dueAt: "2027-01-10T00:00:00.000Z" }] },
  findings: { total: 5, stillToFix: 3, overdue: 1, fixedNotChecked: 1, verified: 1, highOpen: 1, plans: 2, late: [{ title: "Vendor DPA missing", severity: "HIGH", owner: null, dueAt: "2026-12-01T00:00:00.000Z" }] },
});

describe("board pack PDF", () => {
  it("builds a valid PDF from full data, including Hindi text in the organization name", () => {
    const buf = boardPackPdf(full());
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(5000);
  });
  it("still builds when every optional part is missing", () => {
    const empty = pack({ readiness: null, consent: null, requests: null, breaches: null, dataList: null, vendors: null, discovery: null, training: null, gaps: [] });
    const buf = boardPackPdf({ pack: empty, risks: null, findings: null });
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
  });
  it("handles a failed tamper check and many gaps without throwing", () => {
    const d = full();
    d.pack.auditTrail = { ...d.pack.auditTrail, intact: false, brokenAtSeq: "42" };
    d.pack.gaps = Array.from({ length: 15 }, (_, i) => ({ area: "Area", level: i % 2 ? "HIGH" : "MEDIUM", text: `Gap number ${i}` }));
    expect(() => boardPackPdf(d)).not.toThrow();
  });
});
