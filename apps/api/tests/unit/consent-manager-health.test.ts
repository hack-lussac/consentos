import { describe, expect, it } from "vitest";
import { cmHealth, type HealthInput } from "../../src/modules/dpdp/consent-manager-health.js";

const now = new Date("2026-12-25T10:00:00Z");
const base: HealthInput = { status: "ACTIVE", receivedCount: 5, createdAt: new Date("2026-11-01T00:00:00Z"), lastEventAt: new Date("2026-12-24T00:00:00Z"), purposeMapSize: 2, hasCallback: true,
  rejected7: 0, lastRejectedError: null, failedOut: 0, lastFailedError: null, pendingOut: 0 };

describe("cmHealth", () => {
  it("is OK when events flow and nothing failed", () => { expect(cmHealth(base, now)).toEqual({ state: "OK", problems: [], notes: [] }); });
  it("is PAUSED and says why events are refused", () => {
    const h = cmHealth({ ...base, status: "PAUSED" }, now); expect(h.state).toBe("PAUSED"); expect(h.problems[0]).toMatch(/refused/);
  });
  it("needs attention for rejected events and shows the latest reason", () => {
    const h = cmHealth({ ...base, rejected7: 3, lastRejectedError: "Unknown purpose x." }, now);
    expect(h.state).toBe("ATTENTION"); expect(h.problems[0]).toContain("3 events were rejected"); expect(h.problems[0]).toContain("Unknown purpose x.");
  });
  it("needs attention for callbacks that failed for good; retries are only a note", () => {
    expect(cmHealth({ ...base, failedOut: 1, lastFailedError: "The Consent Manager answered 500." }, now).state).toBe("ATTENTION");
    const h = cmHealth({ ...base, pendingOut: 2 }, now); expect(h.state).toBe("OK"); expect(h.notes[0]).toContain("2 messages are waiting");
  });
  it("is NEW until the first event, and nudges after a day", () => {
    const fresh = cmHealth({ ...base, receivedCount: 0, lastEventAt: null, createdAt: new Date("2026-12-25T09:00:00Z") }, now);
    expect(fresh.state).toBe("NEW"); expect(fresh.notes.join(" ")).not.toMatch(/guide/);
    expect(cmHealth({ ...base, receivedCount: 0, lastEventAt: null }, now).notes.join(" ")).toMatch(/guide/);
  });
  it("notes a missing mapping, a missing callback and a long silence", () => {
    const h = cmHealth({ ...base, purposeMapSize: 0, hasCallback: false, lastEventAt: new Date("2026-10-01T00:00:00Z") }, now);
    expect(h.state).toBe("OK"); expect(h.notes).toHaveLength(3);
  });
});
