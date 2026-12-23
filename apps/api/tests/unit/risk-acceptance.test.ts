import { describe, expect, it } from "vitest";
import { acceptanceProblem, nextAcceptance } from "../../src/modules/records/risk-acceptance.js";

const t0 = new Date("2026-12-23T10:00:00Z");
const t1 = new Date("2026-12-24T10:00:00Z");
const accepted = { status: "ACCEPTED" as const, acceptedBy: "user-a", acceptedAt: t0, note: "Low impact; reviewed with the DPO." };

describe("risk acceptance", () => {
  it("needs a real reason only when the risk is accepted", () => {
    expect(acceptanceProblem("OPEN", "")).toBeNull();
    expect(acceptanceProblem("ACCEPTED", "   short ")).not.toBeNull();
    expect(acceptanceProblem("ACCEPTED", null)).not.toBeNull();
    expect(acceptanceProblem("ACCEPTED", "Low impact and reviewed.")).toBeNull();
  });

  it("signs off a new acceptance by the person saving", () => {
    expect(nextAcceptance(null, { status: "ACCEPTED", note: " Low impact and reviewed. " }, "user-b", t1))
      .toEqual({ acceptedBy: "user-b", acceptedAt: t1, note: "Low impact and reviewed." });
    expect(nextAcceptance({ ...accepted, status: "OPEN", acceptedBy: null, acceptedAt: null, note: null }, { status: "ACCEPTED", note: "Now accepted, with reasons." }, "user-b", t1).acceptedBy).toBe("user-b");
  });

  it("keeps the original sign-off when an accepted risk is saved again unchanged", () => {
    expect(nextAcceptance(accepted, { status: "ACCEPTED", note: accepted.note }, "user-b", t1))
      .toEqual({ acceptedBy: "user-a", acceptedAt: t0, note: accepted.note });
  });

  it("signs off again when the reason changes", () => {
    const r = nextAcceptance(accepted, { status: "ACCEPTED", note: "A different reason, reviewed again." }, "user-b", t1);
    expect(r.acceptedBy).toBe("user-b");
    expect(r.acceptedAt).toEqual(t1);
  });

  it("clears the acceptance when the risk is no longer accepted", () => {
    expect(nextAcceptance(accepted, { status: "IN_TREATMENT", note: "ignored" }, "user-b", t1)).toEqual({ acceptedBy: null, acceptedAt: null, note: null });
  });
});
