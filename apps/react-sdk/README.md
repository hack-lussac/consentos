# @consentos/react

React bindings for the ConsentOS browser SDK.

```tsx
import { ConsentProvider, useConsent, useConsentStatus } from "@consentos/react";

function Analytics() {
  const analytics = useConsentStatus("ANALYTICS");
  return <span>{analytics.granted ? "Analytics consent granted" : "Analytics not granted"}</span>;
}

export function App({ children }) {
  return <ConsentProvider options={{
    websiteKey: import.meta.env.VITE_CONSENTOS_WEBSITE_KEY,
    apiBase: import.meta.env.VITE_CONSENTOS_PUBLIC_API,
    categoryPurposeMap: { ANALYTICS: "analytics", ADVERTISING: "marketing", FUNCTIONAL: "preferences" }
  }}>{children}</ConsentProvider>;
}
```

Use only the public website key in browser builds. Never put a machine API key or webhook signing secret in React/browser code. The provider is initialized on mount; consent decisions remain recorded server-side by the browser SDK.


## 0.2.0
- `useConsent()` also returns `allowCategory(category)`.
- `<CookiePolicyTable />` renders the website's cookie list (from the ConsentOS cookie scanner) for a cookie policy page.
- All browser SDK 0.4.0 options (`googleConsentMode`, `cleanupCookies`, `cookiePatterns`, `blockElements`) can be passed in `options`.
