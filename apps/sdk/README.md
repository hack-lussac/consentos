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
