import { describe, expect, it } from "vitest";
import { MfaRequiredForOrgError } from "../../src/modules/permissions/index.js";

describe("organization two-step sign-in requirement", () => {
  it("answers 403 with a code the web app can recognise", () => {
    const e = new MfaRequiredForOrgError();
    expect(e.status).toBe(403);
    expect(e.code).toBe("org_mfa_required");
    expect(e.message).toMatch(/Settings > Security/);
  });
});
