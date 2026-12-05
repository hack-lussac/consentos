import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConsentOSClient, type ConsentOSOptions, type CookieCategory } from "@consentos/sdk";

type ConsentState = ReturnType<ConsentOSClient["getConsent"]>;
type ContextValue = { client: ConsentOSClient; ready: boolean; consent: ConsentState; error: Error | null; refresh: () => void };
const ConsentContext = createContext<ContextValue | null>(null);
export type ConsentProviderProps = { options: ConsentOSOptions; children: ReactNode; client?: ConsentOSClient };

/** Initializes the browser SDK once per provider and exposes a typed React context. */
export function ConsentProvider({ options, children, client: supplied }: ConsentProviderProps) {
  const client = useMemo(() => supplied ?? new ConsentOSClient(), [supplied]);
  const [ready, setReady] = useState(false);
  const [consent, setConsent] = useState<ConsentState>(client.getConsent());
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let active = true;
    const unsubscribe = client.on("consentChanged", value => { if (active) setConsent(value); });
    void client.init(options).then(() => { if (active) { setConsent(client.getConsent()); setReady(true); } }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason : new Error("ConsentOS initialization failed")); });
    return () => { active = false; unsubscribe(); };
  }, [client, options]);
  const value = useMemo(() => ({ client, ready, consent, error, refresh: () => setConsent(client.getConsent()) }), [client, ready, consent, error]);
  return <ConsentContext.Provider value={value}>{children}</ConsentContext.Provider>;
}
export function useConsent() {
  const value = useContext(ConsentContext);
  if (!value) throw new Error("useConsent must be used inside ConsentProvider.");
  return { ...value, acceptAll: () => value.client.acceptAll(), rejectAll: () => value.client.rejectAll(), withdraw: () => value.client.withdrawConsent(), openPreferences: () => value.client.openPreferences(), allowCategory: (category: CookieCategory) => value.client.allowCategory(category) };
}
export function useConsentPreferences() {
  const { consent, client } = useConsent();
  return { preferences: consent?.categories ?? null, update: (preferences: Record<CookieCategory, boolean>) => client.updatePreferences(preferences) };
}
export function useConsentStatus(category: CookieCategory) {
  const { consent, ready } = useConsent();
  return { ready, granted: consent?.categories[category] === true, denied: consent?.categories[category] === false };
}

/** Renders the website's cookie list (from the ConsentOS cookie scanner), grouped by category, for a cookie policy page. */
export function CookiePolicyTable({ className }: { className?: string }) {
  const { client, ready } = useConsent();
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!ready || !ref.current) return;
    void client.renderCookieTable(ref.current).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Cookie list unavailable"));
  }, [client, ready]);
  return <div className={className}>{error ? <p role="alert">{error}</p> : <div ref={ref} />}</div>;
}
