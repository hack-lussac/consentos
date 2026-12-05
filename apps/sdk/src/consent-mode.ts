/** Google Consent Mode v2 signals derived from ConsentOS cookie categories. */
import type { CookieCategory } from "./consentos.js";

export type GoogleConsentValue = "granted" | "denied";
export type GoogleConsentState = {
  ad_storage: GoogleConsentValue;
  ad_user_data: GoogleConsentValue;
  ad_personalization: GoogleConsentValue;
  analytics_storage: GoogleConsentValue;
  functionality_storage: GoogleConsentValue;
  personalization_storage: GoogleConsentValue;
  security_storage: GoogleConsentValue;
};

const v = (granted: boolean): GoogleConsentValue => (granted ? "granted" : "denied");

/** Everything optional is denied until the visitor decides; security storage is always allowed. */
export function consentModeDefaults(waitForUpdateMs = 500): GoogleConsentState & { wait_for_update: number } {
  return { ...consentModeUpdate({ FUNCTIONAL: false, ANALYTICS: false, ADVERTISING: false }), wait_for_update: waitForUpdateMs };
}

export function consentModeUpdate(categories: Record<CookieCategory, boolean>): GoogleConsentState {
  return {
    ad_storage: v(categories.ADVERTISING),
    ad_user_data: v(categories.ADVERTISING),
    ad_personalization: v(categories.ADVERTISING),
    analytics_storage: v(categories.ANALYTICS),
    functionality_storage: v(categories.FUNCTIONAL),
    personalization_storage: v(categories.FUNCTIONAL),
    security_storage: "granted",
  };
}

type GtagWindow = { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };

/** Sends a consent command through gtag, creating the standard dataLayer shim when gtag is not loaded yet. */
export function sendConsentMode(win: GtagWindow, command: "default" | "update", state: Record<string, unknown>): void {
  win.dataLayer = win.dataLayer ?? [];
  if (typeof win.gtag !== "function") {
    const layer = win.dataLayer;
    // gtag must push the `arguments` object itself, not an array copy.
    win.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      layer.push(arguments);
    };
  }
  win.gtag("consent", command, state);
}
