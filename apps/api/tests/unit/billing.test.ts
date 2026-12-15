import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { priceOf, razorpayGateway, verifyCheckoutSignature, verifyWebhookSignature } from "../../src/modules/billing/razorpay.js";
import { validGstin } from "../../src/modules/billing/billing.service.js";

const h = (k: string, d: string) => createHmac("sha256", k).update(d).digest("hex");

describe("payment signatures", () => {
  it("accepts the checkout signature Razorpay would make and nothing else", () => {
    expect(verifyCheckoutSignature("order_1", "pay_1", h("sec", "order_1|pay_1"), "sec")).toBe(true);
    expect(verifyCheckoutSignature("order_1", "pay_2", h("sec", "order_1|pay_1"), "sec")).toBe(false);
    expect(verifyCheckoutSignature("order_1", "pay_1", h("other", "order_1|pay_1"), "sec")).toBe(false);
    expect(verifyCheckoutSignature("order_1", "pay_1", "short", "sec")).toBe(false);
  });
  it("checks the webhook body", () => {
    const body = '{"event":"payment.captured"}';
    expect(verifyWebhookSignature(body, h("wh", body), "wh")).toBe(true);
    expect(verifyWebhookSignature(body + " ", h("wh", body), "wh")).toBe(false);
  });
});
describe("price", () => {
  it("adds 18% GST in paise", () => {
    expect(priceOf(1499, 14990, "monthly")).toEqual({ base: 149900, gst: 26982, total: 176882 });
    expect(priceOf(1499, 14990, "yearly")?.total).toBe(Math.round(1499000 * 1.18));
  });
  it("has no price for free or on-request plans", () => {
    expect(priceOf(0, 0, "monthly")).toBeNull();
    expect(priceOf(null, null, "yearly")).toBeNull();
  });
});
describe("GSTIN", () => {
  it("accepts a valid one or none", () => { expect(validGstin("27AAPFU0939F1ZV")).toBe(true); expect(validGstin("")).toBe(true); });
  it("rejects a malformed one", () => { expect(validGstin("27AAPFU0939F1")).toBe(false); expect(validGstin("hello")).toBe(false); });
});
describe("gateway", () => {
  it("sends the order with basic auth and returns the id", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const g = razorpayGateway("rzp_test_abc", "secretsecret", (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(JSON.stringify({ id: "order_X" }), { status: 200 }); }) as never);
    expect((await g.createOrder({ amountPaise: 100, receipt: "r", notes: {} })).id).toBe("order_X");
    expect(seen?.url).toBe("https://api.razorpay.com/v1/orders");
    expect((seen?.init.headers as Record<string, string>).Authorization).toMatch(/^Basic /);
  });
  it("turns a Razorpay error into a clear one", async () => {
    const g = razorpayGateway("k", "s", (async () => new Response(JSON.stringify({ error: { description: "Bad" } }), { status: 400 })) as never);
    await expect(g.createOrder({ amountPaise: 1, receipt: "r", notes: {} })).rejects.toThrow(/Bad/);
  });
});
