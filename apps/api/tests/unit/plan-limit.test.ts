import { describe, expect, it } from "vitest";
import { fromPlanLimit } from "../../src/common/plan-limit.js";

describe("plan limit errors", () => {
  it("finds the database's PLAN_LIMIT message however deeply it is wrapped", () => {
    const db = new Error("error: PLAN_LIMIT: The Free plan includes 1 website. Upgrade your plan to add more.");
    const prisma = Object.assign(new Error("Invalid `tx.website.create()` invocation: ... `"), { meta: { driverAdapterError: { cause: db } } });
    const e = fromPlanLimit(prisma)!;
    expect(e.status).toBe(402);
    expect(e.code).toBe("plan_limit");
    expect(e.publicMessage).toBe("The Free plan includes 1 website. Upgrade your plan to add more.");
  });
  it("stops at a closing quote or backtick", () => {
    expect(fromPlanLimit(new Error('raw query failed: "PLAN_LIMIT: The Starter plan includes 3 team members. Upgrade your plan to add more." (P0001)'))!.publicMessage)
      .toBe("The Starter plan includes 3 team members. Upgrade your plan to add more.");
    expect(fromPlanLimit(new Error("PLAN_LIMIT: The Free plan doesn't include API keys. Upgrade your plan to use them.`"))!.publicMessage)
      .toBe("The Free plan doesn't include API keys. Upgrade your plan to use them.");
  });
  it("leaves other errors alone", () => {
    expect(fromPlanLimit(new Error("duplicate key value violates unique constraint"))).toBeNull();
    expect(fromPlanLimit("PLAN_LIMIT: not an error object")).toBeNull();
  });
});
