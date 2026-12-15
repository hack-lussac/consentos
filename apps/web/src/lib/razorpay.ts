/** Loads Razorpay's checkout script once, only when someone is about to pay. */
type Opts = {
  key: string; order_id: string; amount: number; currency: string; name: string; description: string;
  prefill?: { email?: string; name?: string }; theme?: { color?: string };
  handler: (r: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => void;
  modal?: { ondismiss?: () => void };
};
type Ctor = new (o: Opts) => { open(): void; on(ev: string, fn: (e: { error?: { description?: string } }) => void): void };
declare global { interface Window { Razorpay?: Ctor } }

let loading: Promise<Ctor> | null = null;
export function loadRazorpay(): Promise<Ctor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  loading ??= new Promise<Ctor>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error("blocked")));
    s.onerror = () => { loading = null; reject(new Error("blocked")); };
    document.head.appendChild(s);
  });
  return loading;
}
export type { Opts as RazorpayOptions };
