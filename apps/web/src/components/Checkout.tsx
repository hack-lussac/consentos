import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Notice, TextField } from "./ui";
import { api, ApiError } from "../lib/api";
import { loadRazorpay } from "../lib/razorpay";
import { fmtDate } from "../lib/format";

export type Billing = { enabled: boolean; mode: "test" | "live" | null; keyId: string | null };
type Order = { orderId: string; keyId: string; amountPaise: number; basePaise: number; gstPaise: number; currency: string; planName: string; period: "monthly" | "yearly" };
type Done = { invoiceId: string; invoiceNumber: string; planKey: string; paidUntil: string; already: boolean };

const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Pay for a plan: confirm the invoice details, then Razorpay's window. The plan switches on only after the server checks the payment. */
export function Checkout({ orgId, plan, period, orgName, mode, onClose }: {
  orgId: string; plan: { key: string; name: string; monthlyInr: number | null; yearlyInr: number | null }; period: "monthly" | "yearly"; orgName: string; mode: "test" | "live" | null; onClose: () => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(orgName);
  const [gstin, setGstin] = useState("");
  const [address, setAddress] = useState("");
  const [msg, setMsg] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [paying, setPaying] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !paying) onClose(); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [onClose, paying]);

  const base = (period === "yearly" ? plan.yearlyInr : plan.monthlyInr) ?? 0;
  const gstinUp = gstin.trim().toUpperCase();
  const gstinBad = gstinUp !== "" && !GSTIN.test(gstinUp);

  const verify = useMutation({
    mutationFn: (r: { orderId: string; paymentId: string; signature: string }) => api.post<Done>(`/organizations/${orgId}/billing/verify`, r),
    onSuccess: (d) => { setDone(d); setPaying(false); for (const k of ["plan", "invoices", "orgs", "notifications"]) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => { setPaying(false); setMsg({ tone: "error", text: e instanceof ApiError ? e.message : "We couldn’t confirm the payment. If money was taken, your plan switches on within a few minutes." }); },
  });
  const start = useMutation({
    mutationFn: () => api.post<Order>(`/organizations/${orgId}/billing/checkout`, { planKey: plan.key, period, buyer: { name: name.trim(), gstin: gstinUp, address: address.trim() } }),
    onSuccess: async (o) => {
      try {
        const Rz = await loadRazorpay();
        setPaying(true);
        const rz = new Rz({
          key: o.keyId, order_id: o.orderId, amount: o.amountPaise, currency: o.currency, name: "ANTIMORA", description: `${o.planName} plan, ${o.period}`,
          theme: { color: "#1b2a4a" },
          handler: (r) => verify.mutate({ orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }),
          modal: { ondismiss: () => { setPaying(false); setMsg({ tone: "info", text: "Payment cancelled. You haven’t been charged." }); } },
        });
        rz.on("payment.failed", (e) => { setPaying(false); setMsg({ tone: "error", text: e.error?.description ?? "The payment didn’t go through. You haven’t been charged. Please try again." }); });
        rz.open();
      } catch {
        setMsg({ tone: "error", text: "The payment window couldn’t open. If you use an ad blocker, allow checkout.razorpay.com for this page and try again." });
      }
    },
    onError: (e) => setMsg({ tone: "error", text: e instanceof ApiError ? e.message : "The payment couldn’t be started. Please try again." }),
  });

  const can = name.trim().length > 0 && !gstinBad && !start.isPending && !paying && !verify.isPending;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/50 p-4 sm:items-center" onMouseDown={(e) => { if (e.target === e.currentTarget && !paying) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="co-title" className="w-full max-w-md rounded-2xl border border-rule bg-surface p-6 shadow-xl">
        {done ? (
          <div className="flex flex-col gap-4">
            <h2 id="co-title" className="text-lg font-bold">Payment received</h2>
            <p className="text-sm">Your {plan.name} plan is active until <b>{fmtDate(done.paidUntil)}</b>. Invoice <b>{done.invoiceNumber}</b> is on the Plan page, and we’ve emailed you.</p>
            <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
          </div>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (can) { setMsg(null); start.mutate(); } }}>
            <div>
              <h2 id="co-title" className="text-lg font-bold">Pay for {plan.name}</h2>
              <p className="text-sm text-muted">{period === "yearly" ? "Billed once a year" : "Billed once a month"}. These details go on your GST invoice.</p>
            </div>
            {mode === "test" && <Notice tone="info">Test mode: no real money moves. Use the test card Razorpay shows in the window.</Notice>}
            <TextField ref={first} label="Name on the invoice" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />
            <TextField label="GSTIN (optional)" value={gstin} maxLength={15} onChange={(e) => setGstin(e.target.value)} error={gstinBad ? "That GSTIN doesn’t look right. It has 15 letters and numbers." : undefined} hint="Add it if you want to claim GST input credit." />
            <TextField label="Billing address (optional)" value={address} maxLength={400} onChange={(e) => setAddress(e.target.value)} />
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-lg bg-paper p-3 text-sm tabular-nums">
              <dt className="text-muted">{plan.name}, {period}</dt><dd className="text-right">{inr(base * 100)}</dd>
              <dt className="text-muted">GST 18%</dt><dd className="text-right">{inr(Math.round(base * 100 * 0.18))}</dd>
              <dt className="font-semibold">Total</dt><dd className="text-right font-semibold">{inr(base * 100 + Math.round(base * 100 * 0.18))}</dd>
            </dl>
            {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={onClose} disabled={paying}>Cancel</Button>
              <Button type="submit" disabled={!can}>{start.isPending ? "Starting…" : verify.isPending ? "Confirming…" : paying ? "Waiting for payment…" : `Pay ${inr(base * 100 + Math.round(base * 100 * 0.18))}`}</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
