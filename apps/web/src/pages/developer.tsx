import { Link, useParams } from "react-router-dom";
import { PageHeader, Section } from "../components/ui";

// Plain HTTPS calls: works from any language, no package to install.
const code = `// On your server only: the API key must never reach a browser.
const res = await fetch(\`\${process.env.ANTIMORA_API_URL}/api/v1/integrations/machine/consents/lookup\`, {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.ANTIMORA_API_KEY}\`,   // cos_live_…
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ subjectRef: "customer-123", subjectKind: "user" }),
});
const consent = await res.json();`;

const verify = `import { createHmac, timingSafeEqual } from "node:crypto";

// rawBody: the request body exactly as received (not re-serialised JSON)
function isFromAntimora(rawBody, headers, secret) {
  const ts = headers["x-antimora-timestamp"];
  const sig = String(headers["x-antimora-signature"] ?? "").replace(/^v1=/, "");
  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;   // older than 5 minutes
  const want = createHmac("sha256", secret).update(\`\${ts}.\${rawBody}\`).digest("hex");
  return sig.length === want.length && timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}`;

export function DeveloperPortalPage() {
  const { orgId = "" } = useParams();
  const integrations = orgId ? `/o/${orgId}/integrations` : "/";
  return (
    <div className="space-y-8">
      <PageHeader title="Developer portal">
        Connect your own systems to ANTIMORA: look up and record consent from your servers with an API key, and receive signed webhooks when
        something changes. Your website itself needs no code beyond the one-line snippet from Websites.
      </PageHeader>
      <Section title="Quick start">
        <ol className="list-decimal space-y-2 pl-5 text-sm text-muted">
          <li>Create an API key under <Link className="font-semibold text-notary underline" to={integrations}>Integrations</Link>, with only the permissions your server needs.</li>
          <li>Keep the key on your server (in its secret settings). Never put it in website code or a mobile app.</li>
          <li>Call the API over HTTPS with the key in the <code>Authorization: Bearer</code> header, as below. Any language works.</li>
          <li>To hear about changes, add a webhook address under Integrations and check each delivery's signature.</li>
        </ol>
        <pre className="mt-4 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-100"><code>{code}</code></pre>
      </Section>
      <Section title="API for your servers">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-rule"><th className="py-2 pr-3">Method</th><th className="py-2 pr-3">Address</th><th className="py-2 pr-3">What it does</th><th className="py-2">Key permission</th></tr></thead>
            <tbody className="divide-y divide-rule">
              {[
                ["GET", "/api/v1/integrations/machine/whoami", "Checks the key works", "Any"],
                ["POST", "/api/v1/integrations/machine/consents/lookup", "A person's current consent", "consent:read"],
                ["POST", "/api/v1/integrations/machine/consents/receipt", "Proof of a person's consent", "consent:read"],
                ["POST", "/api/v1/integrations/machine/consents", "Record consent given in your own app", "consent:write"],
                ["POST", "/api/v1/integrations/machine/consents/withdraw", "Record a withdrawal", "consent:write"],
                ["GET", "/api/v1/integrations/machine/privacy/requests", "List privacy requests", "privacy:read"],
              ].map(([m, p, w, s]) => (
                <tr key={p}><td className="py-2 pr-3">{m}</td><td className="py-2 pr-3"><code>{p}</code></td><td className="py-2 pr-3">{w}</td><td className="py-2">{s}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Section title="Platforms">
        <ul className="list-disc space-y-2 pl-5 text-sm text-muted">
          <li>Any website: the one-line snippet from Websites shows the banner and holds back trackers. On the page, <code>window.Antimora</code> lets your code read consent or open the preferences.</li>
          <li>Shopify, HubSpot and Salesforce: connect them under Customer systems to find and delete a person's data for privacy requests.</li>
          <li>WordPress, Shopify theme and Google Tag Manager: ask the ANTIMORA team for the add-on and its setup guide.</li>
        </ul>
      </Section>
      <Section title="Checking webhooks come from ANTIMORA">
        <p className="text-sm text-muted">
          Every delivery carries <code>X-Antimora-Timestamp</code> and <code>X-Antimora-Signature</code>: an HMAC-SHA256 of the timestamp and the exact
          body, made with your endpoint's secret. Reject old timestamps and compare in constant time.
        </p>
        <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-100"><code>{verify}</code></pre>
      </Section>
    </div>
  );
}
