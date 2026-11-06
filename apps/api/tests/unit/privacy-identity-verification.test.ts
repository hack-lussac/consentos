import { describe, expect, it } from "vitest";
import {
  canProceedAfterIdentityVerification,
  isLatestIdentityVerificationValid,
} from "../../src/modules/privacy/privacy.workflow.js";

describe("latest privacy identity verification", () => {
  const now = new Date("2026-11-05T12:00:00.000Z");

  it("allows latest verified attempt without expiry", () => {
    expect(isLatestIdentityVerificationValid(
      { decision: "VERIFIED", expiresAt: null }, now,
    )).toBe(true);
  });

  it("allows latest verified attempt before expiry", () => {
    expect(isLatestIdentityVerificationValid(
      { decision: "VERIFIED", expiresAt: "2026-11-05T12:01:00.000Z" }, now,
    )).toBe(true);
  });

  it("rejects expired verification", () => {
    expect(isLatestIdentityVerificationValid(
      { decision: "VERIFIED", expiresAt: "2026-11-05T11:59:59.000Z" }, now,
    )).toBe(false);
  });

  it("rejects expiry equal to current time", () => {
    expect(isLatestIdentityVerificationValid(
      { decision: "VERIFIED", expiresAt: now }, now,
    )).toBe(false);
  });

  it("rejects a newer rejected attempt", () => {
    expect(isLatestIdentityVerificationValid(
      { decision: "REJECTED", expiresAt: null }, now,
    )).toBe(false);
  });

  it("rejects a newer pending attempt", () => {
    expect(isLatestIdentityVerificationValid(
      { decision: null, expiresAt: null }, now,
    )).toBe(false);
  });

  it("rejects when there is no attempt", () => {
    expect(isLatestIdentityVerificationValid(null, now)).toBe(false);
  });

  it("fails closed for an invalid expiry", () => {
    expect(isLatestIdentityVerificationValid(
      { decision: "VERIFIED", expiresAt: "not-a-date" }, now,
    )).toBe(false);
  });

  it("allows requests that do not require verification", () => {
    expect(canProceedAfterIdentityVerification(false, false)).toBe(true);
  });

  it("blocks required verification when latest attempt is invalid", () => {
    expect(canProceedAfterIdentityVerification(true, false)).toBe(false);
  });
});
