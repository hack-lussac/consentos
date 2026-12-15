import { describe, expect, it } from "vitest";
import { scoreQuiz } from "../../src/modules/training/training.service.js";
import { STARTERS } from "../../src/modules/training/training.starter.js";

const quiz = [{ q: "a", options: ["x", "y"], correct: 1, why: "because" }, { q: "b", options: ["x", "y", "z"], correct: 2 }];

describe("training quiz", () => {
  it("scores by percentage and says which were right", () => {
    expect(scoreQuiz(quiz, [1, 2]).score).toBe(100);
    const r = scoreQuiz(quiz, [0, 2]);
    expect(r.score).toBe(50);
    expect(r.results.map((x) => x.correct)).toEqual([false, true]);
    expect(r.results[0]!.why).toBe("because");
  });
  it("counts missing answers as wrong and passes when there is no quiz", () => {
    expect(scoreQuiz(quiz, []).score).toBe(0);
    expect(scoreQuiz([], []).score).toBe(100);
  });
  it("starter content is complete and its quiz answers point at real options", () => {
    expect(STARTERS.length).toBeGreaterThanOrEqual(3);
    for (const s of STARTERS) {
      expect(s.title.length).toBeGreaterThan(5); expect(s.body.length).toBeGreaterThan(200);
      for (const q of s.quiz) { expect(q.options.length).toBeGreaterThanOrEqual(2); expect(q.correct).toBeLessThan(q.options.length); }
    }
  });
});
