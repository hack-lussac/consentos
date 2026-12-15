import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import type { EmailSender } from "../notifications/index.js";
import { priceOf, verifyCheckoutSignature, verifyWebhookSignature, type Gateway } from "./razorpay.js";

export interface Actor { userId: string | null; requestId?: string | null; ip?: string | null }
export interface BillingOptions { gateway: Gateway | null; keyId: string | null; keySecret: string | null; webhookSecret: string | null; email?: EmailSender; publicWebUrl?: string; warn?: (msg: string, err?: unknown) => void }
export interface Buyer { name: string; gstin: string; address: string }
type Done = { organization_id: string; invoice_id: string; invoice_number: string; plan_key: string; period_end: Date; already: boolean };

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const cleanGstin = (s: string) => s.trim().toUpperCase();
export const validGstin = (s: string) => s === "" || GSTIN.test(s);

export class BillingService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly o: BillingOptions) {}
  private tx<T>(orgId: string, a: Actor, fn: Parameters<typeof withTenant<T>>[2]) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }

  /** Is online payment switched on, and in test or live mode (from the key). The key secret is never returned. */
  config() {
    const enabled = !!(this.o.gateway && this.o.keyId && this.o.keySecret);
    return { enabled, mode: enabled ? (this.o.keyId!.startsWith("rzp_live_") ? "live" : "test") : null, keyId: enabled ? this.o.keyId : null };
  }

  /** Creates a Razorpay order for a plan and returns what the checkout window needs. */
  async checkout(orgId: string, a: Actor, input: { planKey: string; period: "monthly" | "yearly"; buyer: Buyer }) {
    if (!this.config().enabled) throw new BadRequestError("Online payment is not switched on yet. Please contact us to change your plan.");
    const gstin = cleanGstin(input.buyer.gstin);
    if (!validGstin(gstin)) throw new BadRequestError("That GSTIN doesn't look right. It has 15 letters and numbers, for example 27AAPFU0939F1ZV. Leave it empty if you don't have one.");
    const [plan] = await this.db.$queryRaw<{ plan_key: string; name: string; monthly_inr: number | null; yearly_inr: number | null }[]>`
      SELECT plan_key, name, monthly_inr, yearly_inr FROM plan_limits WHERE plan_key = ${input.planKey} AND listed`;
    const price = plan ? priceOf(plan.monthly_inr, plan.yearly_inr, input.period) : null;
    if (!plan || !price) throw new BadRequestError("That plan can't be bought online. Contact us for it.");
    const id = uuidv7();
    const order = await this.o.gateway!.createOrder({ amountPaise: price.total, receipt: id, notes: { organization: orgId, plan: plan.plan_key, period: input.period } }).catch((e: unknown) => {
      this.o.warn?.("razorpay order failed", e);
      throw new BadRequestError("The payment service didn't answer. You haven't been charged. Please try again in a minute.");
    });
    await this.tx(orgId, a, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO billing_payments (id, organization_id, plan_key, period, base_paise, gst_paise, total_paise, provider_order_id, buyer_name, buyer_gstin, buyer_address, created_by)
        VALUES (${id}::uuid, ${orgId}::uuid, ${plan.plan_key}, ${input.period}, ${price.base}, ${price.gst}, ${price.total}, ${order.id},
                ${input.buyer.name.slice(0, 160)}, ${gstin}, ${input.buyer.address.slice(0, 400)}, ${a.userId}::uuid)`;
      await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: "user", requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action: "billing.checkout_started", resourceType: "billing_payment", resourceId: id, metadata: { plan: plan.plan_key, period: input.period, totalPaise: price.total } } as never);
    });
    return { orderId: order.id, keyId: this.o.keyId, amountPaise: price.total, basePaise: price.base, gstPaise: price.gst, currency: "INR", planName: plan.name, period: input.period };
  }

  /** The browser reports a finished payment: check Razorpay's signature, then switch the plan on. */
  async verify(orgId: string, a: Actor, input: { orderId: string; paymentId: string; signature: string }) {
    if (!this.config().enabled) throw new BadRequestError("Online payment is not switched on.");
    if (!verifyCheckoutSignature(input.orderId, input.paymentId, input.signature, this.o.keySecret!)) throw new BadRequestError("The payment could not be verified. If money was taken, it will be matched automatically within a few minutes; otherwise contact us.");
    const [p] = await this.tx(orgId, a, (tx) => tx.$queryRaw<{ total: bigint }[]>`SELECT total_paise AS total FROM billing_payments WHERE provider_order_id = ${input.orderId} AND organization_id = ${orgId}::uuid`);
    if (!p) throw new NotFoundError("Order not found.");
    return this.complete(input.orderId, input.paymentId, Number(p.total), a);
  }

  /** Razorpay calls us when a payment succeeds (also if the customer closed the browser). Returns false for events we ignore. */
  async webhook(rawBody: string, signature: string): Promise<{ handled: boolean }> {
    if (!this.o.webhookSecret) throw new BadRequestError("The payment webhook is not set up.");
    if (!signature || !verifyWebhookSignature(rawBody, signature, this.o.webhookSecret)) throw new BadRequestError("Bad signature.");
    let ev: { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number; status?: string } } } };
    try { ev = JSON.parse(rawBody); } catch { throw new BadRequestError("Bad body."); }
    const pay = ev.payload?.payment?.entity;
    if (!["payment.captured", "order.paid"].includes(ev.event ?? "") || !pay?.id || !pay.order_id || typeof pay.amount !== "number" || (pay.status && pay.status !== "captured")) return { handled: false };
    await this.complete(pay.order_id, pay.id, pay.amount, { userId: null });
    return { handled: true };
  }

  private async complete(orderId: string, paymentId: string, amountPaise: number, a: Actor) {
    let done: Done | undefined;
    try {
      [done] = await this.db.$queryRaw<Done[]>`SELECT * FROM billing_complete_payment(${orderId}, ${paymentId}, ${amountPaise}::bigint)`;
    } catch (e) {
      if (/Amount does not match/.test(String((e as Error).message))) throw new BadRequestError("The amount paid does not match the order. Please contact us.");
      if (/Unknown (order|plan)/.test(String((e as Error).message))) throw new NotFoundError("Order not found.");
      throw e;
    }
    if (!done) throw new Error("Payment could not be completed.");
    if (!done.already) {
      try {
        await this.tx(done.organization_id, a, (tx) => this.audit.record(tx, { organizationId: done!.organization_id, actorUserId: a.userId, actorType: a.userId ? "user" : "system", requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action: "billing.payment_completed", resourceType: "billing_invoice", resourceId: done!.invoice_id, metadata: { plan: done!.plan_key, invoice: done!.invoice_number } } as never));
        await this.notify(done);
      } catch (e) { this.o.warn?.("billing follow-up failed", e); }
    }
    return { organizationId: done.organization_id, invoiceId: done.invoice_id, invoiceNumber: done.invoice_number, planKey: done.plan_key, paidUntil: done.period_end.toISOString(), already: done.already };
  }

  /** Emails the person who paid. Best effort: a failed email never undoes a payment. */
  private async notify(d: Done) {
    if (!this.o.email) return;
    const [r] = await this.tx(d.organization_id, { userId: null }, (tx) => tx.$queryRaw<{ email: string; name: string; org: string }[]>`
      SELECT u.email::text AS email, coalesce(u.display_name, u.email::text) AS name, o.name AS org
      FROM billing_payments p JOIN users u ON u.id = p.created_by JOIN organizations o ON o.id = p.organization_id
      WHERE p.organization_id = ${d.organization_id}::uuid AND p.id = (SELECT payment_id FROM billing_invoices WHERE id = ${d.invoice_id}::uuid)`);
    if (!r) return;
    const link = this.o.publicWebUrl ? `\n\nSee your invoice: ${this.o.publicWebUrl.replace(/\/+$/, "")}/o/${d.organization_id}/plan` : "";
    await this.o.email.send({ template: "breach_notice", to: r.email, data: { name: r.name, orgName: r.org, subject: `Payment received: invoice ${d.invoice_number}`,
      body: `Thank you. Your payment was received and your ${d.plan_key} plan is active until ${d.period_end.toISOString().slice(0, 10)}.\n\nInvoice number: ${d.invoice_number}.${link}` } });
  }

  async invoices(orgId: string, a: Actor) {
    return this.tx(orgId, a, (tx) => tx.$queryRaw<{ id: string; number: string; planName: string; period: string; periodEnd: Date; totalPaise: bigint; issuedAt: Date }[]>`
      SELECT id, number, plan_name AS "planName", period, period_end AS "periodEnd", total_paise AS "totalPaise", issued_at AS "issuedAt"
      FROM billing_invoices WHERE organization_id = ${orgId}::uuid ORDER BY issued_at DESC LIMIT 100`).then((rows) => rows.map((r) => ({ ...r, totalPaise: Number(r.totalPaise) })));
  }

  async invoice(orgId: string, a: Actor, id: string) {
    const [r] = await this.tx(orgId, a, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT i.id, i.number, i.plan_name AS "planName", i.period, i.period_start AS "periodStart", i.period_end AS "periodEnd", i.base_paise AS "basePaise", i.gst_paise AS "gstPaise",
             i.total_paise AS "totalPaise", i.buyer_name AS "buyerName", i.buyer_gstin AS "buyerGstin", i.buyer_address AS "buyerAddress", i.issued_at AS "issuedAt", p.provider_payment_id AS "paymentId"
      FROM billing_invoices i JOIN billing_payments p ON p.id = i.payment_id WHERE i.organization_id = ${orgId}::uuid AND i.id = ${id}::uuid`);
    if (!r) throw new NotFoundError("Invoice not found.");
    return { ...r, basePaise: Number(r.basePaise), gstPaise: Number(r.gstPaise), totalPaise: Number(r.totalPaise) };
  }
}
