import { describe, expect, it } from "vitest";
import { QUESTIONS, assess, cleanAnswers, type Answers } from "../../src/modules/vendors/vendor-questionnaire.js";

const all = (a: "yes" | "no" | "partly" | "na", over: Record<string, "yes" | "no" | "partly" | "na"> = {}): Answers =>
  Object.fromEntries(QUESTIONS.map((q) => [q.key, { a: over[q.key] ?? (q.inverse ? (a === "yes" ? "no" : a) : a) }]));

describe("vendor checklist", () => {
  it("scores a clean vendor as low risk", () => {
    const r = assess(all("yes"));
    expect(r.score).toBe(100); expect(r.level).toBe("LOW"); expect(r.gaps).toHaveLength(0);
  });
  it("treats a past breach as a gap, not a plus", () => {
    const r = assess(all("yes", { incidents: "yes" }));
    expect(r.gaps.map((g) => g.key)).toEqual(["incidents"]);
  });
  it("one missing critical answer makes it medium, two make it high", () => {
    expect(assess(all("yes", { encryption: "no" })).level).toBe("MEDIUM");
    expect(assess(all("yes", { encryption: "no", deletion: "no" })).level).toBe("HIGH");
  });
  it("counts partly as half and flags it", () => {
    const r = assess(all("yes", { access: "partly" }));
    expect(r.gaps.map((g) => g.key)).toEqual(["access"]);
    expect(r.score).toBeLessThan(100);
  });
  it("ignores not-applicable answers", () => {
    expect(assess(all("na")).score).toBeNull();
  });
  it("requires every question and drops unknown keys", () => {
    expect(() => cleanAnswers({ encryption: { a: "yes" } })).toThrow();
    const full = { ...all("yes"), bogus: { a: "yes" } };
    expect(Object.keys(cleanAnswers(full))).toHaveLength(QUESTIONS.length);
  });
  it("trims notes and rejects odd answer values", () => {
    const a = all("yes") as Record<string, unknown>; a.access = { a: "maybe" };
    expect(() => cleanAnswers(a)).toThrow();
    const b = all("yes"); b.access = { a: "no", note: "  we log it  " };
    expect(cleanAnswers(b).access?.note).toBe("we log it");
  });
});
