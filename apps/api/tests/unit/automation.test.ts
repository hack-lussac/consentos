import { describe, expect, it } from "vitest";
import { healthOf, reportText, summaryText } from "../../src/modules/automation/automation.service.js";
import type { Pack } from "../../src/modules/auditpack/auditpack.service.js";

const now = new Date("2026-12-15T10:00:00Z");
const base = { now, dbOk: true, emailTransport: "resend", publicWebUrl: "https://app.example.com", publicApiUrl: "https://api.example.com", scan: { stuck: 0, failing: 0 } };
const level = (checks: ReturnType<typeof healthOf>, key: string) => checks.find((c) => c.key === key)!.level;

describe("healthOf", () => {
  it("is all good when everything runs and is set up", () => {
    const c = healthOf({ ...base, workerAt: new Date(now.getTime() - 3 * 60_000) });
    expect(c.every((x) => x.level === "OK")).toBe(true);
  });
  it("flags a stopped worker as a problem and a missing one as setup", () => {
    expect(level(healthOf({ ...base, workerAt: new Date(now.getTime() - 3 * 3_600_000) }), "worker")).toBe("PROBLEM");
    expect(level(healthOf({ ...base, workerAt: null }), "worker")).toBe("WARN");
  });
  it("warns about email, localhost addresses and failing scans", () => {
    const c = healthOf({ ...base, workerAt: now, emailTransport: "console", publicApiUrl: "http://localhost:4000", publicWebUrl: "http://localhost:5173", scan: { stuck: 0, failing: 2 } });
    expect(level(c, "email")).toBe("WARN");
    expect(level(c, "address")).toBe("WARN");
    expect(level(c, "links")).toBe("WARN");
    expect(level(c, "scans")).toBe("WARN");
    expect(level(healthOf({ ...base, workerAt: now, scan: { stuck: 1, failing: 0 } }), "scans")).toBe("PROBLEM");
    expect(level(healthOf({ ...base, workerAt: now, dbOk: false }), "database")).toBe("PROBLEM");
  });
});

const pack = (over: Partial<Pack> = {}): Pack => ({
  organization: "Acme", generatedAt: now.toISOString(), generatedBy: null, period: { key: "3m", from: "", to: "", months: 3 },
  readiness: { score: 62, passing: 10, warnings: 2, failing: 3, asOf: "2026-12-14", trend: [] }, consent: null,
  requests: { total: 5, completed: 2, open: 3, overdue: 1, avgDays: null, onTimePercent: null, byType: [] },
  breaches: null, dataList: null, guardians: null, vendors: null, discovery: null, training: { items: 3, assigned: 10, done: 9, overdue: 0, percent: 90 },
  auditTrail: { entries: 1, firstAt: null, lastAt: null, intact: true, checked: 1, brokenAtSeq: null },
  gaps: [{ area: "Privacy requests", level: "HIGH", text: "1 privacy request is past the due date." }, { area: "Vendors", level: "MEDIUM", text: "2 vendors have no signed agreement." }],
  ...over,
});

describe("summaryText", () => {
  it("shows the score, how it moved and the urgent gaps first", () => {
    const m = summaryText(pack(), { choices: 120, newRequests: 1 }, 58, "https://app.example.com/o/1", "a@b.c");
    expect(m.subject).toContain("readiness 62/100");
    expect(m.body).toContain("up 4 since last week");
    expect(m.body).toContain("Urgent: 1 privacy request is past the due date.");
    expect(m.body).toContain("120 visitor consent choices");
    expect(m.body).toContain("1 new privacy request, 3 open in total (1 overdue)");
    expect(m.body).toContain("https://app.example.com/o/1");
  });
  it("says so when there is nothing urgent and no score yet", () => {
    const m = summaryText(pack({ gaps: [], readiness: null }), { choices: 0, newRequests: 0 }, null, "", "a@b.c");
    expect(m.subject).not.toContain("readiness");
    expect(m.body).toContain("Nothing urgent");
    expect(m.body).toContain("not worked out yet");
  });
});

describe("reportText", () => {
  it("covers each area and ends with the full-report link", () => {
    const m = reportText(pack(), "https://app.example.com/o/1/audit-pack");
    expect(m.subject).toBe("Acme: monthly privacy report");
    expect(m.body).toContain("Readiness score: 62 out of 100");
    expect(m.body).toContain("Privacy requests: 5 received, 2 completed, 3 open, 1 overdue.");
    expect(m.body).toContain("Urgent: 1 privacy request is past the due date.");
    expect(m.body).toContain("https://app.example.com/o/1/audit-pack");
  });
  it("says so when there are no gaps", () => {
    expect(reportText(pack({ gaps: [] }), "").body).toContain("no major gaps");
  });
});
describe("worker timing", () => {
  it("allows for the free plan running the worker in rounds about 10 minutes apart", () => {
    const at = (min: number) => healthOf({ ...base, workerAt: new Date(now.getTime() - min * 60_000) }).find((c) => c.key === "worker")!.level;
    expect(at(14)).toBe("OK");
    expect(at(28)).toBe("OK");
    expect(at(45)).toBe("PROBLEM");
  });
});
