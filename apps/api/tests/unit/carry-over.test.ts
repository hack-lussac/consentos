import { describe, expect, it } from "vitest";
import type { Question } from "../../src/modules/vendors/assessment.js";
import { carryOver, stillCarried, type PriorAssessment } from "../../src/modules/vendors/carry-over.js";

const q = (id: string, extra: Partial<Question> = {}): Question => ({ id, section: "S", text: `Question ${id}`, type: "yes_no", required: true, weight: 2, allowNa: true, ...extra });
const prior = (qs: Question[], answers: PriorAssessment["answers"], id = "p1"): PriorAssessment => ({ id, at: "2026-11-01", questions: qs, answers });

describe("carryOver", () => {
  it("carries unchanged questions and reports where they came from", () => {
    const r = carryOver([q("a"), q("b")], [prior([q("a"), q("b")], { a: { v: "yes", note: "ok" }, b: { v: "no" } })], new Set());
    expect(r.answers).toEqual({ a: { v: "yes", note: "ok" }, b: { v: "no" } });
    expect(r.count).toBe(2);
    expect(r.carried.a).toMatchObject({ from: "p1", at: "2026-11-01" });
  });
  it("asks again when the wording, type or options changed", () => {
    const r = carryOver([q("a", { text: "Reworded" }), q("b", { type: "single", options: ["x"] }), q("c", { type: "single", options: ["x", "y"] })],
      [prior([q("a"), q("b"), q("c", { type: "single", options: ["x"] })], { a: { v: "yes" }, b: { v: "yes" }, c: { v: "x" } })], new Set());
    expect(r.count).toBe(0);
  });
  it("uses the newest answer and falls back to an older one", () => {
    const r = carryOver([q("a"), q("b")], [prior([q("a")], { a: { v: "no" } }, "new"), prior([q("a"), q("b")], { a: { v: "yes" }, b: { v: "yes" } }, "old")], new Set());
    expect(r.answers.a?.v).toBe("no"); expect(r.carried.b?.from).toBe("old");
  });
  it("drops 'na' where the new question does not allow it, and empty answers", () => {
    const r = carryOver([q("a", { allowNa: false }), q("b")], [prior([q("a"), q("b")], { a: { v: "na" }, b: { v: "" } })], new Set());
    expect(r.count).toBe(0);
  });
  it("keeps only evidence that is still usable", () => {
    const e = q("e", { type: "evidence", required: false, weight: 0 });
    const r = carryOver([e, q("a")], [prior([e, q("a")], { e: { evidenceIds: ["x", "y"] }, a: { v: "yes", evidenceIds: ["y"] } })], new Set(["x"]));
    expect(r.answers.e?.evidenceIds).toEqual(["x"]); expect(r.answers.a?.evidenceIds).toBeUndefined();
    expect(carryOver([e], [prior([e], { e: { evidenceIds: ["y"] } })], new Set(["x"])).count).toBe(0);
  });
});
describe("stillCarried", () => {
  it("clears the mark once the vendor changes the answer", () => {
    const c = { a: { at: "2026-11-01", v: "yes" }, b: { at: "2026-11-01", v: ["p"] } };
    expect(stillCarried(c, { a: { v: "yes" }, b: { v: ["p", "q"] } })).toEqual({ a: "2026-11-01" });
    expect(stillCarried(undefined, {})).toEqual({});
  });
});
