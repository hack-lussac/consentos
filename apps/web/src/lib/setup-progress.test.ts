import { describe, expect, it } from "vitest";
import { fromCheck } from "./setup-progress";

describe("setup step state from an automatic check", () => {
  it("only counts a passing check as done", () => {
    expect(fromCheck({ code: "X", status: "PASS", summary: "" })).toBe("done");
    expect(fromCheck({ code: "X", status: "FAIL", summary: "" })).toBe("todo");
    expect(fromCheck({ code: "X", status: "WARN", summary: "" })).toBe("check");
  });
  it("treats a missing check as still loading, and not applicable as skipped", () => {
    expect(fromCheck(undefined)).toBe("unknown");
    expect(fromCheck({ code: "X", status: "NOT_APPLICABLE", summary: "" })).toBe("skip");
  });
});
