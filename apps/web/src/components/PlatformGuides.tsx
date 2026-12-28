import { useState } from "react";

type Install = { loaderUrl: string; snippet: string };
const PLATFORMS = ["WordPress", "Shopify", "Zoho Sites", "Wix", "Squarespace", "Webflow", "Google Tag Manager", "Other"] as const;
type P = (typeof PLATFORMS)[number];

/** Step by step for the common website builders. Menus differ a little between versions, so each guide says what to look for. */
export function PlatformGuides({ install }: { install: Install }) {
  const [p, setP] = useState<P>("WordPress");
  const steps: Record<P, React.ReactNode[]> = {
    WordPress: [
      <>Download the plugin: <a className="underline" href="/downloads/antimora-consent-1.1.zip" download>antimora-consent-1.1.zip</a>.</>,
      <>In WordPress, open <b>Plugins &gt; Add New &gt; Upload Plugin</b>, choose the file, then <b>Activate</b>.</>,
      <>Open <b>Settings &gt; ANTIMORA Consent</b> and paste this loader address, then save: <code className="break-all">{install.loaderUrl}</code></>,
      <>If you also use the WP Consent API plugin, the visitor's choice is passed to plugins that read it (for example Google Site Kit and WooCommerce).</>,
      <>If you use a caching plugin, clear its cache. Optional: put <code>[antimora_cookie_policy]</code> on your cookie policy page and <code>[antimora_cookie_settings]</code> in the footer.</>,
    ],
    Shopify: [
      <>In Shopify, open <b>Online Store &gt; Themes</b>, then <b>⋯ &gt; Edit code</b> on your live theme.</>,
      <>Open <code>layout/theme.liquid</code>. Find the line <code>&lt;head&gt;</code>.</>,
      <>Paste this on the line right after it, so it comes before everything else, then save: <code className="break-all">{install.snippet}</code></>,
      <>Open your store in a private window to check the banner. Do this again after switching themes: the snippet belongs to the theme.</>,
      <>The visitor's choice is also passed to Shopify's own Customer Privacy API, so Shopify's pixels and apps follow it. Nothing else to set up.</>,
    ],
    "Zoho Sites": [
      <>Open your site in Zoho Sites, then go to <b>Configurations &gt; Code</b> (older editor: <b>Customization &gt; Code</b>).</>,
      <>Choose the <b>Header Code</b> tab and paste this, then <b>Save</b>: <code className="break-all">{install.snippet}</code></>,
      <>Publish the site and open it in a private window to check the banner.</>,
    ],
    Wix: [
      <>Open <b>Settings &gt; Custom code</b> (you need a premium plan connected to your own domain).</>,
      <>Choose <b>Add custom code</b>, paste this, and name it ANTIMORA: <code className="break-all">{install.snippet}</code></>,
      <>Set <b>Add code to</b> to <b>All pages</b> and <b>Place code in</b> to <b>Head</b>. Apply.</>,
    ],
    Squarespace: [
      <>Open <b>Settings &gt; Advanced &gt; Code injection</b> (a Business plan or higher).</>,
      <>Paste this in the <b>Header</b> box and save: <code className="break-all">{install.snippet}</code></>,
    ],
    Webflow: [
      <>Open <b>Site settings &gt; Custom code</b>.</>,
      <>Paste this in <b>Head code</b>, save, then <b>publish</b> the site: <code className="break-all">{install.snippet}</code></>,
    ],
    "Google Tag Manager": [
      <>This is the least reliable way, because trackers that load before the banner cannot be held back. Use it only if you cannot edit the site's code.</>,
      <>Create a <b>Custom HTML</b> tag containing: <code className="break-all">{install.snippet}</code></>,
      <>Fire it on <b>Consent Initialization – All Pages</b> so it runs before your other tags. Publish the container.</>,
    ],
    Other: [
      <>Paste this as the first line inside <code>&lt;head&gt;</code> on every page: <code className="break-all">{install.snippet}</code></>,
      <>If your site is a single-page app (React, Vue, Next.js), put it in the main HTML file, not in a component.</>,
    ],
  };
  return (
    <div className="mt-4 rounded-lg border border-rule p-3">
      <p className="text-sm font-semibold">Step by step for your website builder</p>
      <div className="mt-2 flex flex-wrap gap-1.5" role="tablist" aria-label="Website builder">
        {PLATFORMS.map((x) => <button key={x} type="button" role="tab" aria-selected={p === x} onClick={() => setP(x)} className={`rounded-md border px-2.5 py-1 text-sm ${p === x ? "border-notary bg-notary/10 font-semibold" : "border-rule"}`}>{x}</button>)}
      </div>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm" role="tabpanel">{steps[p].map((s, i) => <li key={i}>{s}</li>)}</ol>
      <p className="mt-3 text-xs text-muted">Menus change between versions. If you cannot find a step, tell us which builder you use and we will update this guide.</p>
    </div>
  );
}
