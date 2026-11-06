import { describe, expect, it } from "vitest";
import {
  canTransitionPrivacyRequest,
  canProceedAfterIdentityVerification,
} from "../../src/modules/privacy/privacy.workflow.js";

describe("privacy request workflow", () => {
  it("allows the expected review and processing path", () => {
    expect(canTransitionPrivacyRequest("SUBMITTED", "IDENTITY_VERIFICATION")).toBe(true);
    expect(canTransitionPrivacyRequest("IDENTITY_VERIFICATION", "UNDER_REVIEW")).toBe(true);
    expect(canTransitionPrivacyRequest("UNDER_REVIEW", "IN_PROGRESS")).toBe(true);
    expect(canTransitionPrivacyRequest("IN_PROGRESS", "COMPLETED")).toBe(true);
  });
  it("rejects invalid transitions and changes from terminal states", () => {
    expect(canTransitionPrivacyRequest("SUBMITTED", "COMPLETED")).toBe(false);
    expect(canTransitionPrivacyRequest("COMPLETED", "IN_PROGRESS")).toBe(false);
    expect(canTransitionPrivacyRequest("REJECTED", "UNDER_REVIEW")).toBe(false);
  });
  it("allows an idempotent status update", () => {
    expect(canTransitionPrivacyRequest("UNDER_REVIEW", "UNDER_REVIEW")).toBe(true);
  });
});


describe("identity verification gate", () => {
  it("allows requests that do not require identity verification", () => {
    expect(canProceedAfterIdentityVerification(false, false)).toBe(true);
  });

  it("blocks required verification without an approved decision", () => {
    expect(canProceedAfterIdentityVerification(true, false)).toBe(false);
  });

  it("allows required verification after an approved decision", () => {
    expect(canProceedAfterIdentityVerification(true, true)).toBe(true);
  });
});
