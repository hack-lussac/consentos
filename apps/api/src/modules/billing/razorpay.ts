import { createHmac, timingSafeEqual } from "node:crypto";

/** The part of Razorpay this product uses: create an order, and check signatures. */
export interface Gateway {
  createOrder(i: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<{ id: string }>;
}

export function razorpayGateway(keyId: string, keySecret: string, fetchFn: typeof fetch = fetch): Gateway {
  const auth = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  return {
    async createOrder(i) {
      const res = await fetchFn("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: i.amountPaise, currency: "INR", receipt: i.receipt.slice(0, 40), notes: i.notes }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: { description?: string } };
      if (!res.ok || !body.id) throw new Error(`Razorpay could not create the order${body.error?.description ? `: ${body.error.description}` : ""}`);
      return { id: body.id };
    },
  };
}

const hmac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex");
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** What Razorpay's checkout returns after a payment: signature = HMAC-SHA256(order_id | payment_id) with your key secret. */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string, keySecret: string): boolean {
  return same(hmac(keySecret, `${orderId}|${paymentId}`), signature);
}
/** Razorpay's webhook: signature = HMAC-SHA256(raw body) with the webhook secret. */
export function verifyWebhookSignature(rawBody: string, signature: string, webhookSecret: string): boolean {
  return same(hmac(webhookSecret, rawBody), signature);
}

export const GST_RATE = 0.18;
/** Price of a plan for a period, in paise, with 18% GST on top. */
export function priceOf(monthlyInr: number | null, yearlyInr: number | null, period: "monthly" | "yearly"): { base: number; gst: number; total: number } | null {
  const inr = period === "yearly" ? yearlyInr : monthlyInr;
  if (inr === null || inr === undefined || inr <= 0) return null;
  const base = Math.round(inr * 100);
  const gst = Math.round(base * GST_RATE);
  return { base, gst, total: base + gst };
}
