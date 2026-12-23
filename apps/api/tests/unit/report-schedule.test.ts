import { describe, expect, it } from "vitest";
import { describe as say, fileNameFor, isEmail, nextRunAt, parseEmails, runStatus, scheduleProblem, type ScheduleInput } from "../../src/modules/auditpack/report-schedule.js";

const ok: ScheduleInput = { name: "Board", frequency: "MONTHLY", runDay: 1, period: "3m", recipientUsers: ["u1"], extraEmails: [], enabled: true };

describe("scheduleProblem", () => {
  it("accepts a good schedule", () => expect(scheduleProblem(ok)).toBeNull());
  it("needs a name and a recipient", () => {
    expect(scheduleProblem({ ...ok, name: " a " })).toMatch(/name/);
    expect(scheduleProblem({ ...ok, recipientUsers: [] })).toMatch(/at least one/);
  });
  it("checks the day for each frequency", () => {
    expect(scheduleProblem({ ...ok, frequency: "WEEKLY", runDay: 7 })).toMatch(/week/);
    expect(scheduleProblem({ ...ok, frequency: "WEEKLY", runDay: 0 })).toBeNull();
    expect(scheduleProblem({ ...ok, runDay: 29 })).toMatch(/1 and 28/);
    expect(scheduleProblem({ ...ok, runDay: 0 })).toMatch(/1 and 28/);
  });
  it("limits and checks outside emails", () => {
    expect(scheduleProblem({ ...ok, extraEmails: ["a@b.co", "bad"] })).toMatch(/not a valid/);
    expect(scheduleProblem({ ...ok, extraEmails: Array.from({ length: 6 }, (_, i) => `p${i}@example.org`) })).toMatch(/at most 5/);
  });
});

describe("nextRunAt", () => {
  it("weekly goes to the next matching weekday at 04:00 UTC", () => {
    const n = nextRunAt("WEEKLY", 1, new Date("2026-12-23T10:00:00Z")); // Wednesday, want Monday
    expect(n.toISOString()).toBe("2026-12-28T04:00:00.000Z");
  });
  it("weekly on the same day waits for the next week once the hour has passed", () => {
    expect(nextRunAt("WEEKLY", 3, new Date("2026-12-23T10:00:00Z")).toISOString()).toBe("2026-12-30T04:00:00.000Z");
    expect(nextRunAt("WEEKLY", 3, new Date("2026-12-23T02:00:00Z")).toISOString()).toBe("2026-12-23T04:00:00.000Z");
  });
  it("monthly rolls over the year", () => expect(nextRunAt("MONTHLY", 5, new Date("2026-12-23T10:00:00Z")).toISOString()).toBe("2027-01-05T04:00:00.000Z"));
  it("monthly stays in the month when the day is ahead", () => expect(nextRunAt("MONTHLY", 28, new Date("2026-02-10T00:00:00Z")).toISOString()).toBe("2026-02-28T04:00:00.000Z"));
  it("quarterly only uses Jan, Apr, Jul and Oct", () => {
    expect(nextRunAt("QUARTERLY", 1, new Date("2026-12-23T00:00:00Z")).toISOString()).toBe("2027-01-01T04:00:00.000Z");
    expect(nextRunAt("QUARTERLY", 10, new Date("2026-05-01T00:00:00Z")).toISOString()).toBe("2026-07-10T04:00:00.000Z");
  });
  it("is always in the future", () => {
    for (const f of ["WEEKLY", "MONTHLY", "QUARTERLY"] as const) for (let d = f === "WEEKLY" ? 0 : 1; d <= (f === "WEEKLY" ? 6 : 28); d++) {
      const after = new Date("2026-03-31T23:59:00Z");
      expect(nextRunAt(f, d, after).getTime()).toBeGreaterThan(after.getTime());
    }
  });
});

describe("helpers", () => {
  it("run status", () => { expect(runStatus(2, 0)).toBe("OK"); expect(runStatus(1, 1)).toBe("PARTIAL"); expect(runStatus(0, 2)).toBe("FAILED"); expect(runStatus(0, 0)).toBe("FAILED"); });
  it("parses pasted emails without repeats", () => expect(parseEmails("A@x.com, b@y.org\nA@X.com; ")).toEqual(["a@x.com", "b@y.org"]));
  it("validates email shape", () => { expect(isEmail("a@b.co")).toBe(true); expect(isEmail("a@b")).toBe(false); expect(isEmail("a b@c.com")).toBe(false); });
  it("builds a safe file name", () => expect(fileNameFor("Acme / Corp!", new Date("2026-12-23T00:00:00Z"))).toBe("board-pack-Acme-Corp-2026-12-23.pdf"));
  it("describes the day", () => { expect(say("WEEKLY", 1)).toBe("Every Monday"); expect(say("MONTHLY", 5)).toMatch(/day 5/); });
});
