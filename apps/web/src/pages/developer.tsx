import { Link } from "react-router-dom";
import { PageHeader, Section } from "../components/ui";

const code = "import { ConsentOSServerClient } from '@consentos/sdk';\n\nconst consentos = new ConsentOSServerClient({\n  baseUrl: process.env.CONSENTOS_API_URL!,\n  apiKey: process.env.CONSENTOS_API_KEY!\n});\n\nconst state = await consentos.lookupConsent({\n  subjectRef: 'customer-123',\n  subjectKind: 'user'\n});";

export function DeveloperPortalPage() {
  return (
    <div className="space-y-8">
      <PageHeader title="Developer portal">Connect your websites and business systems to ConsentOS using scoped API keys, the browser SDK and signed webhooks.</PageHeader>
      <Section title="Quick start">
        <ol className="list-decimal space-y-2 pl-5 text-sm text-muted">
          <li>Create a scoped API key in your organization’s Integrations & automation page.</li>
          <li>Store the key in a backend secret manager. Never embed it in a browser bundle.</li>
          <li>Install <code>@consentos/sdk</code> for server applications or use the public website key with the browser SDK.</li>
          <li>Register an HTTPS webhook endpoint and verify its HMAC signature using the exact raw request body.</li>
        </ol>
        <pre className="mt-4 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-100"><code>{code}</code></pre>
      </Section>
      <Section title="Machine API">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-rule"><th className="py-2 pr-3">Method</th><th className="py-2 pr-3">Endpoint</th><th className="py-2">Scope</th></tr></thead>
            <tbody className="divide-y divide-rule">
              <tr><td className="py-2 pr-3">GET</td><td className="py-2 pr-3"><code>/api/v1/integrations/machine/whoami</code></td><td>Any valid key</td></tr>
              <tr><td className="py-2 pr-3">POST</td><td className="py-2 pr-3"><code>/api/v1/integrations/machine/consents/lookup</code></td><td>consent:read</td></tr>
              <tr><td className="py-2 pr-3">POST</td><td className="py-2 pr-3"><code>/api/v1/integrations/machine/consents/receipt</code></td><td>consent:read</td></tr>
              <tr><td className="py-2 pr-3">POST</td><td className="py-2 pr-3"><code>/api/v1/integrations/machine/consents</code></td><td>consent:write</td></tr>
              <tr><td className="py-2 pr-3">POST</td><td className="py-2 pr-3"><code>/api/v1/integrations/machine/consents/withdraw</code></td><td>consent:write</td></tr>
              <tr><td className="py-2 pr-3">GET</td><td className="py-2 pr-3"><code>/api/v1/integrations/machine/privacy/requests</code></td><td>privacy:read</td></tr>
            </tbody>
          </table>
        </div>
      </Section>
      <Section title="SDKs and platform integrations">
        <ul className="list-disc space-y-2 pl-5 text-sm text-muted">
          <li><code>@consentos/sdk</code> – browser consent banner, preference center, server API client and webhook signature verification.</li>
          <li><code>@consentos/react</code> – ConsentProvider and consent hooks.</li>
          <li>WordPress plugin – source and installation guide in <code>integrations/wordpress</code>.</li>
          <li>Shopify theme extension and privacy webhook verifier in <code>integrations/shopify</code>.</li>
          <li>Google Tag Manager template in <code>integrations/gtm</code>.</li>
          <li>Salesforce and HubSpot REST adapters in the API integration module.</li>
        </ul>
      </Section>
      <Section title="Webhook security">
        <p className="text-sm text-muted">ConsentOS signs the timestamp and exact raw JSON body using HMAC-SHA256. Validate <code>X-ConsentOS-Timestamp</code> and <code>X-ConsentOS-Signature</code>, compare signatures in constant time and reject stale timestamps. See <code>WEBHOOK_DOCUMENTATION.md</code> for receiver code.</p>
      </Section>
      <p className="text-sm text-muted">Manage API keys, endpoints and delivery logs in <Link className="font-semibold text-notary underline" to="/">your organization dashboard</Link>. Full endpoint details are in <code>API_DOCUMENTATION.md</code>.</p>
    </div>
  );
}
