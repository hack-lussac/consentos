# @consentos/sdk

A small TypeScript browser SDK for ConsentOS Phase 3. It fetches the website's public consent configuration, submits choices to the existing Phase 2 consent endpoint and defers scripts explicitly registered by the integrating site.

## Build

```bash
pnpm --filter @consentos/sdk build
```

## Initialize

```ts
import { ConsentOS } from "@consentos/sdk";

await ConsentOS.init({
  websiteKey: "PUBLIC_WEBSITE_KEY",
  apiBase: "https://api.your-domain.tld/public/v1",
  categoryPurposeMap: {
    ANALYTICS: "analytics",
    ADVERTISING: "marketing",
    FUNCTIONAL: "preferences"
  }
});

ConsentOS.registerScript({ category: "ANALYTICS", src: "https://analytics.example/script.js" });
```

The mapped purpose keys must exist, be active and be non-essential in the website's ConsentOS configuration. `apiBase` must point to your deployed public API. The default API host is a documentation placeholder and must be overridden.

Only scripts registered with `registerScript` are gated. This SDK is not a browser-wide network interception layer.


## Server-side API client (Phase 6)

The same package also exports `ConsentOSServerClient` for trusted server applications. API keys must never be included in browser bundles.

```ts
import { ConsentOSServerClient } from "@consentos/sdk";
const client = new ConsentOSServerClient({
  baseUrl: process.env.CONSENTOS_API_URL!,
  apiKey: process.env.CONSENTOS_API_KEY!
});
const identity = await client.whoAmI();
```

The initial machine API endpoint verifies the credential and returns its organization and scopes. Additional consent and privacy machine endpoints are not yet exposed by this increment.


## Machine-to-machine consent API

```ts
const client = new ConsentOSServerClient({
  baseUrl: process.env.CONSENTOS_API_URL!,
  apiKey: process.env.CONSENTOS_API_KEY!
});

const state = await client.lookupConsent({ subjectRef: "customer-123", subjectKind: "user" });
const receipt = await client.getConsentReceipt({ subjectRef: "customer-123" });
const requests = await client.listPrivacyRequests({ limit: 50 });
```

Required scopes: `consent:read` for lookup/receipt, `consent:write` for record/withdraw, and `privacy:read` for the privacy request list. The privacy request list omits email addresses and free-text descriptions by design. Consent record/withdraw require a website ID belonging to the API key's organization.


## Version 0.4.0: blocking, cookie cleanup, Google Consent Mode, cookie policy

### Block scripts and iframes without code

```html
<!-- Runs only after the visitor allows Analytics -->
<script type="text/plain" data-consentos-category="ANALYTICS" src="https://www.googletagmanager.com/gtag/js?id=G-XXXX"></script>
<script type="text/plain" data-consentos-category="ANALYTICS">
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date()); gtag('config', 'G-XXXX');
</script>

<!-- Shows an "Allow advertising cookies and load" placeholder until allowed -->
<iframe data-consentos-src="https://www.youtube-nocookie.com/embed/VIDEO_ID"
        data-consentos-category="ADVERTISING" width="560" height="315"></iframe>
```
Categories: `FUNCTIONAL`, `ANALYTICS`, `ADVERTISING`. Elements added later (single-page apps) are picked up automatically. Use `data-consentos-type="module"` to run a blocked script as a module.

### Cookie cleanup (on by default)

When a category is refused or withdrawn, the SDK deletes that category's cookies on the current domain and its parent domains. It uses the website's cookie inventory from the ConsentOS cookie scanner (`GET /public/v1/w/{key}/cookies`). Add your own patterns if needed:

```ts
await ConsentOS.init({ /* ... */ cookiePatterns: { ANALYTICS: [/^_ga/, /^_hj/] } });
```
Scripts cannot delete `HttpOnly` cookies. Those must be removed by the server that set them.

### Google Consent Mode v2

```ts
await ConsentOS.init({ /* ... */ googleConsentMode: true });
```
Load the ConsentOS SDK **before** Google tags. It sends `gtag('consent', 'default', ...)` with everything optional denied, then `update` after each choice:

| ConsentOS | Google signals |
|---|---|
| ANALYTICS | `analytics_storage` |
| ADVERTISING | `ad_storage`, `ad_user_data`, `ad_personalization` |
| FUNCTIONAL | `functionality_storage`, `personalization_storage` |

### Cookie policy table

```ts
await ConsentOS.renderCookieTable("#cookie-policy");
```

### Other changes
- Turning off a category that was allowed is recorded as a **withdrawal** (previously a "deny").
- When the text of a mapped purpose is republished in ConsentOS, returning visitors are asked again.
- New: `hasConsent(category)`, `allowCategory(category)`, `getCookies()`.
