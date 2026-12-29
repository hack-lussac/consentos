import { describe, expect, it } from "vitest";
import { setupChecksOf } from "../../src/modules/automation/setup-checks.js";

const by = (env: Record<string, string>, key: string) => setupChecksOf(env).find((c) => c.key === key)!;

describe("setup checks", () => {
  it("everything missing: needs setup, never a problem, and no key appears", () => {
    const all = setupChecksOf({});
    expect(all.every((c) => c.level === "WARN")).toBe(true);
    expect(all.map((c) => c.key)).toEqual(["payments", "sso-microsoft", "sso-google", "antivirus", "alerts"]);
  });
  it("payments: missing webhook secret, test keys and live keys are told apart", () => {
    expect(by({ RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "x".repeat(12) }, "payments").text).toContain("WEBHOOK");
    expect(by({ RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "x".repeat(12), RAZORPAY_WEBHOOK_SECRET: "y".repeat(12) }, "payments").text).toContain("test keys");
    expect(by({ RAZORPAY_KEY_ID: "rzp_live_abc", RAZORPAY_KEY_SECRET: "x".repeat(12), RAZORPAY_WEBHOOK_SECRET: "y".repeat(12) }, "payments").level).toBe("OK");
  });
  it("sign-in: half set up and the Microsoft directory are noticed", () => {
    expect(by({ OIDC_GOOGLE_CLIENT_ID: "a" }, "sso-google").text).toContain("Half set up");
    expect(by({ OIDC_MICROSOFT_CLIENT_ID: "a", OIDC_MICROSOFT_CLIENT_SECRET: "b" }, "sso-microsoft").text).toContain("OIDC_MICROSOFT_TENANT");
    expect(by({ OIDC_MICROSOFT_CLIENT_ID: "a", OIDC_MICROSOFT_CLIENT_SECRET: "b", OIDC_MICROSOFT_TENANT: "t" }, "sso-microsoft").level).toBe("OK");
  });
  it("never repeats a secret value back", () => {
    const secret = "very-secret-value-12345";
    const text = JSON.stringify(setupChecksOf({ RAZORPAY_KEY_ID: "rzp_live_abc", RAZORPAY_KEY_SECRET: secret, RAZORPAY_WEBHOOK_SECRET: secret, OIDC_GOOGLE_CLIENT_ID: secret, OIDC_GOOGLE_CLIENT_SECRET: secret, CLAMAV_HOST: secret, ALERT_EMAIL: secret }));
    expect(text).not.toContain(secret);
  });
});
