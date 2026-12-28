/**
 * Tells the shop platform what the visitor chose, so the platform's own scripts respect it:
 * Shopify (Customer Privacy API) and WordPress (WP Consent API). Each is used only when the page has it.
 */
import type { CookieCategory } from "./consentos.js";

type Cats = Record<CookieCategory, boolean>;
type Anyfn = (...args: unknown[]) => unknown;
export interface PlatformWindow {
  Shopify?: { customerPrivacy?: { setTrackingConsent?: Anyfn }; loadFeatures?: Anyfn };
  wp_set_consent?: Anyfn;
  wp_consent_type?: string;
  dispatchEvent?: (e: unknown) => boolean;
  CustomEvent?: new (name: string, init?: unknown) => unknown;
}

/** Shopify's three purposes. Our "functional" covers its "preferences". */
export function shopifySignals(c: Cats) { return { analytics: !!c.ANALYTICS, marketing: !!c.ADVERTISING, preferences: !!c.FUNCTIONAL }; }

/** WP Consent API categories. "functional" is always allowed there, so it is not sent. */
export function wordpressSignals(c: Cats): Record<string, "allow" | "deny"> {
  const v = (b: boolean) => (b ? "allow" : "deny") as "allow" | "deny";
  return { preferences: v(c.FUNCTIONAL), statistics: v(c.ANALYTICS), "statistics-anonymous": v(c.ANALYTICS), marketing: v(c.ADVERTISING) };
}

export function applyPlatformConsent(win: PlatformWindow, categories: Cats): void {
  try {
    const s = win.Shopify;
    if (s) {
      const send = () => { try { s.customerPrivacy?.setTrackingConsent?.(shopifySignals(categories), () => undefined); } catch { /* the shop keeps its own state */ } };
      if (s.customerPrivacy?.setTrackingConsent) send();
      else if (typeof s.loadFeatures === "function") s.loadFeatures([{ name: "consent-tracking-api", version: "0.1" }], (err: unknown) => { if (!err) send(); });
    }
  } catch { /* never break the page */ }
  try {
    if (typeof win.wp_set_consent === "function") {
      // Visitors choose, so this is an opt-in site for the plugins that read the API.
      if (win.wp_consent_type === undefined) {
        win.wp_consent_type = "optin";
        if (win.CustomEvent && win.dispatchEvent) win.dispatchEvent(new win.CustomEvent("wp_consent_type_defined"));
      }
      for (const [cat, value] of Object.entries(wordpressSignals(categories))) win.wp_set_consent(cat, value);
    }
  } catch { /* never break the page */ }
}
