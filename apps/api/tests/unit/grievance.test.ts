import { describe, expect, it } from "vitest";
import { bandOf, byUrgency, detailProblem, summarise, type DetailInput } from "../../src/modules/privacy/grievance.js";

const now = new Date("2026-12-23T12:00:00Z");
const d = (days: number) => new Date(now.getTime() + days * 86_400_000);
describe("bandOf", () => {
  it("marks overdue, due soon and on track", () => {
    expect(bandOf({ status: "IN_PROGRESS", dueAt: d(-1), now })).toEqual({ band: "OVERDUE", daysLeft: -1 });
    expect(bandOf({ status: "SUBMITTED", dueAt: d(7), now }).band).toBe("DUE_SOON");
    expect(bandOf({ status: "SUBMITTED", dueAt: d(30), now }).band).toBe("ON_TRACK");
    expect(bandOf({ status: "SUBMITTED", dueAt: null, now }).band).toBe("NO_DEADLINE");
  });
  it("is closed once completed, rejected or cancelled, even when late", () => {
    for (const s of ["COMPLETED", "REJECTED", "CANCELLED"]) expect(bandOf({ status: s, dueAt: d(-40), now })).toEqual({ band: "CLOSED", daysLeft: null });
  });
});
describe("byUrgency", () => {
  const row = (band: "OVERDUE" | "DUE_SOON" | "ON_TRACK" | "CLOSED", daysLeft: number | null, createdAt = "2026-12-01") => ({ band, daysLeft, createdAt });
  it("puts the most overdue first and closed last", () => {
    const sorted = [row("CLOSED", null, "2026-12-10"), row("ON_TRACK", 20), row("OVERDUE", -2), row("OVERDUE", -9), row("DUE_SOON", 3)].sort(byUrgency);
    expect(sorted.map((r) => r.daysLeft)).toEqual([-9, -2, 3, 20, null]);
  });
});
describe("detailProblem", () => {
  const ok: DetailInput = { category: "Consent", outcome: "NONE", outcomeNote: "", boardEscalatedAt: null, boardReference: "" };
  it("accepts a plain update", () => expect(detailProblem(ok, "IN_PROGRESS", now)).toBeNull());
  it("rejects an unknown category", () => expect(detailProblem({ ...ok, category: "Whatever" }, "IN_PROGRESS", now)).toContain("categories"));
  it("needs the request closed before an outcome", () => expect(detailProblem({ ...ok, outcome: "UPHELD" }, "IN_PROGRESS", now)).toContain("Close the request"));
  it("needs a reason when not fully upheld", () => {
    expect(detailProblem({ ...ok, outcome: "NOT_UPHELD", outcomeNote: "no" }, "REJECTED", now)).toContain("why");
    expect(detailProblem({ ...ok, outcome: "NOT_UPHELD", outcomeNote: "The data was lawfully held for billing." }, "REJECTED", now)).toBeNull();
    expect(detailProblem({ ...ok, outcome: "UPHELD" }, "COMPLETED", now)).toBeNull();
  });
  it("checks the Board referral", () => {
    expect(detailProblem({ ...ok, boardEscalatedAt: "2027-02-01" }, "COMPLETED", now)).toContain("future");
    expect(detailProblem({ ...ok, boardReference: "DPB-1" }, "COMPLETED", now)).toContain("date");
    expect(detailProblem({ ...ok, boardEscalatedAt: "2026-12-20", boardReference: "DPB-1" }, "COMPLETED", now)).toBeNull();
  });
});
describe("summarise", () => {
  const base = { status: "IN_PROGRESS", createdAt: "2026-12-01T00:00:00Z", completedAt: null, acknowledgedAt: null, outcome: "NONE" as const, boardEscalatedAt: null };
  it("counts open, overdue and unacknowledged", () => {
    const s = summarise([{ ...base, band: "OVERDUE" }, { ...base, band: "DUE_SOON", acknowledgedAt: "2026-12-02" }, { ...base, band: "ON_TRACK" }]);
    expect(s).toMatchObject({ open: 3, overdue: 1, dueSoon: 1, notAcknowledged: 2, closed: 0, avgDaysToClose: null, upheldPercent: null });
  });
  it("works out time to close and the upheld share, ignoring cancelled ones", () => {
    const s = summarise([
      { ...base, band: "CLOSED", status: "COMPLETED", completedAt: "2026-12-11T00:00:00Z", outcome: "UPHELD" },
      { ...base, band: "CLOSED", status: "REJECTED", completedAt: "2026-12-21T00:00:00Z", outcome: "NOT_UPHELD", boardEscalatedAt: "2026-12-22" },
      { ...base, band: "CLOSED", status: "CANCELLED", completedAt: "2026-12-30T00:00:00Z" },
    ]);
    expect(s).toMatchObject({ closed: 3, avgDaysToClose: 15, upheldPercent: 50, escalated: 1 });
  });
  it("handles an empty queue", () => expect(summarise([])).toMatchObject({ open: 0, avgDaysToClose: null, upheldPercent: null }));
});
